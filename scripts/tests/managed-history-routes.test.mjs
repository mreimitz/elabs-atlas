import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createHash, randomUUID } from "node:crypto";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { documentRoutes } from "../../server/managed/routes/documents.mjs";
import { folderRoutes } from "../../server/managed/routes/folders.mjs";
import {
  RESTORE_BODY_BYTES,
  historyAdapter,
  historyRoutes,
} from "../../server/managed/routes/history.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { ManagedReadError } from "../../server/managed/read-services.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const OTHER_SESSION = "O".repeat(43);
const CSRF = "C".repeat(43);
const OTHER_CSRF = "D".repeat(43);
const ETAG = `"${"e".repeat(43)}"`;
const NEW_ETAG = `"${"n".repeat(43)}"`;
const documentId = randomUUID();
const revisionId = randomUUID();
const baseRevisionId = randomUUID();
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });
const cookie = (session = SESSION) => `__Host-atlas_session=${session}`;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const paths = {
  compare: `/api/v1/documents/${documentId}/compare?baseRevisionId=${baseRevisionId}&targetRevisionId=${revisionId}`,
  snapshot: `/api/v1/documents/${documentId}/revisions/${revisionId}/snapshot`,
  restore: `/api/v1/documents/${documentId}/restore`,
};
const restoreBody = () =>
  JSON.stringify({
    revisionId: baseRevisionId,
    expectedRevisionId: revisionId,
    summary: "Restore Ω",
  });

function newState() {
  return { calls: [], authenticated: 0, csrfChecks: 0, fail: null };
}

// Mirrors identity.assertUnsafe: exact Origin first, then the header token
// must match the CSRF hash bound to the presented session.
function fakeIdentity(state) {
  const csrfBySession = new Map([
    [SESSION, CSRF],
    [OTHER_SESSION, OTHER_CSRF],
  ]);
  return {
    origin: ORIGIN,
    authenticateUnsafe(input) {
      return unsafeThenAuthenticate(this, input);
    },
    assertUnsafe: async ({ origin, sessionToken, csrfToken }) => {
      state.csrfChecks++;
      if (origin !== ORIGIN) throw new IdentityError("csrf-invalid");
      if (!csrfBySession.has(sessionToken))
        throw new IdentityError("authentication-required");
      if (csrfBySession.get(sessionToken) !== csrfToken)
        throw new IdentityError("csrf-invalid");
      return true;
    },
    authenticate: async ({ sessionToken }) => {
      state.authenticated++;
      if (!csrfBySession.has(sessionToken))
        throw new IdentityError("authentication-required");
      return actor;
    },
  };
}

function fakeHistory(state) {
  const record = (name, input) => {
    state.calls.push({ name, ...input });
    if (state.fail) throw state.fail;
  };
  return {
    compareRevisions: async (input) => {
      record("compareRevisions", input);
      return {
        baseRevisionId: input.baseRevisionId,
        targetRevisionId: input.targetRevisionId,
        exactYamlDiff: "",
        changes: [],
        semanticStatus: "available",
      };
    },
    revisionSnapshot: async (input) => {
      record("revisionSnapshot", input);
      return { snapshot: input.revisionId };
    },
    restoreRevision: async (input) => {
      record("restoreRevision", input);
      return {
        value: {
          id: randomUUID(),
          restoredFromRevisionId: input.input.revisionId,
        },
        etag: NEW_ETAG,
      };
    },
  };
}

/**
 * Serves the real managed server (createManagedServer with the mounted route
 * table from routes/index.mjs) over fake dependencies, so path checks, body
 * limits, the no-body refusal, the 401 fallback and publicError mapping are
 * exactly the production dispatch.
 */
async function running(t, { state, history = true, dependencies } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-history-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const logs = [];
  const deps = dependencies ?? {
    identity: fakeIdentity(state),
    ...(history ? { history: fakeHistory(state) } : {}),
  };
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: deps,
    logger: (entry) => logs.push(entry),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return { port: server.address().port, logs };
}

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const read = (port, path, session = SESSION) =>
  call(port, path, session ? { headers: { Cookie: cookie(session) } } : {});

/** A fully valid restore; `headers` replaces or (undefined) drops headers. */
function restore(port, { headers = {}, body = restoreBody(), path } = {}) {
  const base = {
    Cookie: cookie(),
    Origin: ORIGIN,
    "X-CSRF-Token": CSRF,
    "Content-Type": "application/json",
    "If-Match": ETAG,
  };
  for (const [key, value] of Object.entries(headers))
    if (value === undefined) delete base[key];
    else base[key] = value;
  return call(port, path ?? paths.restore, {
    method: "POST",
    headers: { ...base, "Content-Length": Buffer.byteLength(body) },
    body,
  });
}

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers["cache-control"], "no-store");
}

test("the fragment declares exactly the three history operations", () => {
  assert.ok(Object.isFrozen(historyRoutes));
  assert.deepEqual(
    historyRoutes.map(({ name, method, path, maxBodyBytes }) => ({
      name,
      method,
      path,
      maxBodyBytes,
    })),
    [
      {
        name: "documents-compare",
        method: "GET",
        path: "/api/v1/documents/{documentId}/compare",
        maxBodyBytes: undefined,
      },
      {
        name: "documents-restore",
        method: "POST",
        path: "/api/v1/documents/{documentId}/restore",
        maxBodyBytes: RESTORE_BODY_BYTES,
      },
      {
        name: "revisions-snapshot",
        method: "GET",
        path: "/api/v1/documents/{documentId}/revisions/{revisionId}/snapshot",
        maxBodyBytes: undefined,
      },
    ],
  );
  // Registration alongside the mounted fragments is unambiguous.
  const match = compileRoutes([folderRoutes, documentRoutes, historyRoutes]);
  assert.equal(
    match(`/api/v1/documents/${documentId}/compare`, "GET").name,
    "documents-compare",
  );
  assert.equal(
    match(`/api/v1/documents/${documentId}/restore`, "POST").name,
    "documents-restore",
  );
  assert.equal(
    match(`/api/v1/documents/${documentId}/revisions/${revisionId}`, "GET")
      .name,
    "revisions-get",
  );
  assert.equal(
    match(
      `/api/v1/documents/${documentId}/revisions/${revisionId}/snapshot`,
      "GET",
    ).name,
    "revisions-snapshot",
  );
  for (const [path, method] of [
    [`/api/v1/documents/${documentId}/compare`, "POST"],
    [`/api/v1/documents/${documentId}/restore`, "GET"],
    [`/api/v1/documents/${documentId}/restore`, "PUT"],
    [`/api/v1/documents/${documentId}/Compare`, "GET"],
    [`/api/v1/documents/${documentId}/restore-deleted`, "POST"],
    [
      `/api/v1/documents/${documentId}/revisions/${revisionId}/snapshot`,
      "HEAD",
    ],
  ])
    assert.equal(match(path, method), undefined, `${method} ${path}`);
});

test("historyAdapter delegates exactly the service inputs and fails closed when incomplete", async () => {
  const calls = [];
  const services = {
    historyServices: {
      compare: async (input) => (calls.push(["compare", input]), "cmp"),
      restore: async () => assert.fail("restore goes to contentServices"),
    },
    contentServices: {
      restoreRevision: async (input) => (calls.push(["restore", input]), "rst"),
    },
    readServices: {
      revisionSnapshot: async (input) => (
        calls.push(["snapshot", input]),
        "snp"
      ),
    },
  };
  for (const missing of ["historyServices", "contentServices", "readServices"])
    assert.throws(
      () => historyAdapter({ ...services, [missing]: undefined }),
      /require history, content and read services/,
    );
  assert.throws(() => historyAdapter());
  const adapter = historyAdapter(services);
  assert.ok(Object.isFrozen(adapter));
  assert.deepEqual(Object.keys(adapter).sort(), [
    "compareRevisions",
    "restoreRevision",
    "revisionSnapshot",
  ]);
  const extra = { extra: "dropped" };
  assert.equal(
    await adapter.compareRevisions({
      actor,
      documentId,
      baseRevisionId,
      targetRevisionId: revisionId,
      ...extra,
    }),
    "cmp",
  );
  assert.equal(
    await adapter.revisionSnapshot({ actor, documentId, revisionId, ...extra }),
    "snp",
  );
  const input = { revisionId, expectedRevisionId: baseRevisionId, summary: "" };
  const requestId = randomUUID();
  assert.equal(
    await adapter.restoreRevision({
      actor,
      documentId,
      input,
      ifMatch: ETAG,
      requestId,
      ...extra,
    }),
    "rst",
  );
  assert.deepEqual(calls, [
    [
      "compare",
      { actor, documentId, baseRevisionId, targetRevisionId: revisionId },
    ],
    ["snapshot", { actor, documentId, revisionId }],
    ["restore", { actor, documentId, input, ifMatch: ETAG, requestId }],
  ]);
});

test("anonymous requests are 401 before any identity check or service", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const path of [paths.compare, paths.snapshot])
    assertError(await read(port, path, null), 401, "authentication-required");
  assertError(
    await restore(port, { headers: { Cookie: undefined } }),
    401,
    "authentication-required",
  );
  assert.equal(state.csrfChecks, 0);
  assert.equal(state.authenticated, 0);
  assert.deepEqual(state.calls, []);
});

test("a missing or incomplete history adapter fails closed with 503", async (t) => {
  const state = newState();
  const { port } = await running(t, { state, history: false });
  for (const path of [paths.compare, paths.snapshot])
    assertError(await read(port, path), 503, "service-unavailable");
  assertError(await restore(port), 503, "service-unavailable");
  // Anonymous still wins over a missing adapter.
  assertError(
    await read(port, paths.compare, null),
    401,
    "authentication-required",
  );
  const partial = newState();
  const { compareRevisions, revisionSnapshot } = fakeHistory(partial);
  const incomplete = await running(t, {
    dependencies: {
      identity: fakeIdentity(partial),
      history: { compareRevisions, revisionSnapshot },
    },
  });
  assertError(
    await read(incomplete.port, paths.compare),
    503,
    "service-unavailable",
  );
  assertError(await restore(incomplete.port), 503, "service-unavailable");
  assert.equal(state.authenticated + partial.authenticated, 0);
  assert.equal(state.csrfChecks + partial.csrfChecks, 0);
  assert.deepEqual([...state.calls, ...partial.calls], []);
});

test("compare reads pass validated IDs and return the Compare body without an ETag", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const response = await read(port, paths.compare);
  assert.equal(response.status, 200, response.body);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers.etag, undefined);
  assert.deepEqual(response.json, {
    baseRevisionId,
    targetRevisionId: revisionId,
    exactYamlDiff: "",
    changes: [],
    semanticStatus: "available",
  });
  assert.deepEqual(state.calls, [
    {
      name: "compareRevisions",
      actor,
      documentId,
      baseRevisionId,
      targetRevisionId: revisionId,
    },
  ]);
});

test("compare and snapshot query and path parameters are strict", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const compare = `/api/v1/documents/${documentId}/compare`;
  const upper = baseRevisionId.toUpperCase();
  for (const query of [
    "",
    `?baseRevisionId=${baseRevisionId}`,
    `?targetRevisionId=${revisionId}`,
    `?baseRevisionId=${upper}&targetRevisionId=${revisionId}`,
    `?baseRevisionId=${baseRevisionId}&targetRevisionId=not-a-uuid`,
    `?baseRevisionId=&targetRevisionId=${revisionId}`,
    `?baseRevisionId=${baseRevisionId}&targetRevisionId=${revisionId}&baseRevisionId=${baseRevisionId}`,
    `?baseRevisionId=${baseRevisionId}&targetRevisionId=${revisionId}&cursor=x`,
    `?baseRevisionId=${baseRevisionId}&targetRevisionId=${revisionId}&revisionId=${revisionId}`,
  ])
    assertError(await read(port, `${compare}${query}`), 400, "invalid-request");
  assertError(
    await read(
      port,
      `/api/v1/documents/${documentId.toUpperCase()}/compare?baseRevisionId=${baseRevisionId}&targetRevisionId=${revisionId}`,
    ),
    400,
    "invalid-request",
  );
  assertError(
    await read(port, `${paths.snapshot}?limit=1`),
    400,
    "invalid-request",
  );
  assertError(
    await read(
      port,
      `/api/v1/documents/${documentId}/revisions/not-a-uuid/snapshot`,
    ),
    400,
    "invalid-request",
  );
  // Percent-encoded targets never reach a handler.
  assertError(
    await read(port, `/api/v1/documents/${documentId}/%63ompare`),
    401,
    "authentication-required",
  );
  // GET routes accept no body.
  assertError(
    await call(port, paths.compare, {
      headers: { Cookie: cookie(), "Content-Length": 2 },
      body: "{}",
    }),
    400,
    "body-not-supported",
  );
  assert.deepEqual(state.calls, []);
});

test("snapshot reads pass both path IDs and return the service body", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const response = await read(port, paths.snapshot);
  assert.equal(response.status, 200, response.body);
  // DG-338: the strong tag of the exact body (conditional read).
  assert.equal(
    response.headers.etag,
    `"${createHash("sha256").update(response.body).digest("hex")}"`,
  );
  assert.deepEqual(response.json, { snapshot: revisionId });
  // DG-301: the route always asks for the partial read (unreadable parts
  // marked, not failing the read).
  assert.deepEqual(state.calls, [
    { name: "revisionSnapshot", actor, documentId, revisionId, partial: true },
  ]);
});

test("restore checks Origin and CSRF before identity recheck and any service", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const headers of [
    { Origin: undefined },
    { Origin: "https://evil.example" },
    { Origin: `${ORIGIN}/` },
    { "X-CSRF-Token": undefined },
    { "X-CSRF-Token": OTHER_CSRF },
    { "X-CSRF-Token": "Z".repeat(43) },
  ])
    assertError(await restore(port, { headers }), 403, "csrf-invalid");
  assert.equal(state.authenticated, 0);
  assert.deepEqual(state.calls, []);
});

test("restore requires If-Match, refuses Idempotency-Key and validates the request shape", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  // Missing If-Match is 428 before the body is read: even invalid JSON.
  assertError(
    await restore(port, { headers: { "If-Match": undefined }, body: "{" }),
    428,
    "precondition-required",
  );
  assertError(
    await restore(port, { headers: { "Idempotency-Key": randomUUID() } }),
    400,
    "invalid-request",
  );
  for (const type of [
    undefined,
    "text/plain",
    "application/json; charset=latin1",
    "application/x-www-form-urlencoded",
  ])
    assertError(
      await restore(port, { headers: { "Content-Type": type } }),
      400,
      "invalid-request",
    );
  for (const body of ["", "{", "[]", "null", '"x"', "﻿{}"])
    assertError(await restore(port, { body }), 400, "invalid-request");
  assertError(
    await restore(port, { path: `${paths.restore}?dryRun=1` }),
    400,
    "invalid-request",
  );
  assertError(
    await restore(port, {
      path: `/api/v1/documents/${documentId.toUpperCase()}/restore`,
    }),
    400,
    "invalid-request",
  );
  assertError(
    await call(port, paths.restore, {
      method: "POST",
      headers: {
        Cookie: cookie(),
        Origin: ORIGIN,
        "X-CSRF-Token": CSRF,
        "Content-Type": "application/json",
        "If-Match": ETAG,
        "Content-Length": String(RESTORE_BODY_BYTES + 1),
      },
    }),
    413,
    "request-too-large",
  );
  // A chunked body over the limit is counted while streaming.
  assertError(
    await call(port, paths.restore, {
      method: "POST",
      headers: {
        Cookie: cookie(),
        Origin: ORIGIN,
        "X-CSRF-Token": CSRF,
        "Content-Type": "application/json",
        "If-Match": ETAG,
        "Transfer-Encoding": "chunked",
      },
      body: JSON.stringify({ summary: "x".repeat(RESTORE_BODY_BYTES) }),
    }),
    413,
    "request-too-large",
  );
  assert.deepEqual(state.calls, []);
});

test("a successful restore passes actor, IDs, body, If-Match and a fresh audit request ID", async (t) => {
  const state = newState();
  const { port, logs } = await running(t, { state });
  const response = await restore(port, {
    headers: { "X-Request-Id": "client-chosen-id" },
  });
  assert.equal(response.status, 201, response.body);
  assert.equal(response.headers.etag, NEW_ETAG);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.json.restoredFromRevisionId, baseRevisionId);
  assert.equal(state.calls.length, 1);
  const [call0] = state.calls;
  assert.deepEqual(Object.keys(call0).sort(), [
    "actor",
    "documentId",
    "ifMatch",
    "input",
    "name",
    "requestId",
  ]);
  assert.equal(call0.name, "restoreRevision");
  assert.equal(call0.actor, actor);
  assert.equal(call0.documentId, documentId);
  assert.equal(call0.ifMatch, ETAG);
  assert.deepEqual(call0.input, JSON.parse(restoreBody()));
  assert.match(call0.requestId, UUID_V4);
  assert.notEqual(call0.requestId, "client-chosen-id");
  assert.deepEqual(
    logs.filter((entry) => entry.event === "command-audited"),
    [
      {
        event: "command-audited",
        requestId: "client-chosen-id",
        auditRequestId: call0.requestId,
      },
    ],
  );
});

test("service outcomes map to non-leaking public errors", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const cases = [
    [new StoreError("not-found"), 404, "not-found"],
    [new ManagedReadError("not-found"), 404, "not-found"],
    [new StoreError("invalid-input"), 400, "invalid-request"],
    [new StoreError("read-budget-exceeded"), 429, "capacity-exceeded"],
    [new StoreError("capacity-exceeded"), 429, "capacity-exceeded"],
    [new StoreError("store-unavailable"), 503, "service-unavailable"],
    [new StoreError("transaction-retry-required"), 503, "service-unavailable"],
    [new Error("database password leaked"), 503, "service-unavailable"],
  ];
  for (const [error, status, code] of cases) {
    state.fail = error;
    for (const path of [paths.compare, paths.snapshot]) {
      const response = await read(port, path);
      assertError(response, status, code);
      assert.doesNotMatch(response.body, /password/);
    }
    assertError(await restore(port), status, code);
  }
  // G-REVOCATION grace: the restore refusal has its own retryable code and
  // keeps the session cookies (reads never hit the grace gate).
  state.fail = new IdentityError("session-read-only");
  const readOnly = await restore(port);
  assertError(readOnly, 503, "session-read-only");
  assert.equal(readOnly.headers["set-cookie"], undefined);
  // Command-only codes on restore.
  for (const [code, status, publicCode] of [
    ["precondition-failed", 412, "precondition-failed"],
    ["precondition-required", 428, "precondition-required"],
    ["conflict", 409, "conflict"],
    ["stale-base", 409, "conflict"],
    ["document-in-use", 409, "conflict"],
    ["content-too-large", 413, "request-too-large"],
    ["invalid-content", 422, "validation-failed"],
  ]) {
    state.fail = new StoreError(code);
    assertError(await restore(port), status, publicCode);
  }
  // Read routes never surface command codes as anything but 503.
  state.fail = new StoreError("precondition-failed");
  assertError(await read(port, paths.compare), 503, "service-unavailable");
  // Missing and unauthorized are the same body apart from the request ID.
  state.fail = new StoreError("not-found");
  const a = await read(port, paths.compare);
  const b = await read(port, paths.compare, OTHER_SESSION);
  assert.deepEqual({ ...a.json, requestId: 0 }, { ...b.json, requestId: 0 });
});

test("an invalid session is 401 and clears cookies; outages keep them", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const denied = await read(port, paths.compare, "X".repeat(43));
  assertError(denied, 401, "authentication-required");
  assert.ok(
    denied.headers["set-cookie"].some((value) =>
      value.startsWith("__Host-atlas_session=;"),
    ),
  );
  state.fail = new StoreError("authentication-required");
  const revoked = await restore(port);
  assertError(revoked, 401, "authentication-required");
  assert.ok(revoked.headers["set-cookie"]);
  state.fail = new StoreError("store-unavailable");
  const outage = await read(port, paths.snapshot);
  assertError(outage, 503, "service-unavailable");
  assert.equal(outage.headers["set-cookie"], undefined);
});

// DG-212 timeline routes: GET /history, GET /history/compare and PATCH
// /history/{revisionId}, served by the real createManagedServer over a
// `historyTimeline` double with real cursor pagination.
const timelineActor = Object.freeze({
  id: randomUUID(),
  sessionId: randomUUID(),
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 600000,
  writableUntil: Date.now() + 600000,
});
const timelineTenant = randomUUID();
const history = `/api/v1/documents/${documentId}/history`;
const summaryPath = `${history}/${revisionId}`;
const revisions = Array.from({ length: 5 }, () => randomUUID());

function fakeTimeline(state) {
  const record = (name, input) => {
    state.calls.push({ name, ...input });
    if (state.fail) throw state.fail;
  };
  return {
    tenantId: timelineTenant,
    pagination: createCursorPagination(
      createCursorCodec({ keys: [{ id: "k1", key: Buffer.alloc(32, 9) }] }),
    ),
    // Revisions newest first; `position` is the index to resume at.
    listHistory: async (input) => {
      record("listHistory", input);
      const start = input.position === null ? 0 : input.position.index;
      const items = revisions
        .slice(start, start + input.limit)
        .map((id) => ({ id }));
      const exhausted = start + input.limit >= revisions.length;
      return {
        items,
        exhausted,
        nextPosition: exhausted ? null : { index: start + input.limit },
        policyVersion: "7",
      };
    },
    editSummary: async (input) => {
      record("editSummary", input);
      return { id: input.revisionId, summary: input.input.summary };
    },
    compareHistory: async (input) => {
      record("compareHistory", input);
      return {
        fromRevisionId: input.fromRevisionId,
        toRevisionId: input.toRevisionId,
      };
    },
  };
}

async function timelineServer(t, state, { timeline = true } = {}) {
  const identity = fakeIdentity(state);
  return running(t, {
    dependencies: {
      identity: {
        ...identity,
        authenticateUnsafe(input) {
          return unsafeThenAuthenticate(this, input);
        },
        authenticate: async (input) => {
          await identity.authenticate(input);
          return timelineActor;
        },
      },
      ...(timeline ? { historyTimeline: fakeTimeline(state) } : {}),
    },
  });
}

/** A fully valid summary edit; `headers` replaces or (undefined) drops headers. */
function editSummary(port, { headers = {}, body, path = summaryPath } = {}) {
  const text = body ?? JSON.stringify({ summary: "Added Gamma" });
  const base = {
    Cookie: cookie(),
    Origin: ORIGIN,
    "X-CSRF-Token": CSRF,
    "Content-Type": "application/json",
  };
  for (const [key, value] of Object.entries(headers))
    if (value === undefined) delete base[key];
    else base[key] = value;
  return call(port, path, {
    method: "PATCH",
    headers: { ...base, "Content-Length": Buffer.byteLength(text) },
    body: text,
  });
}

test("the history list pages with public cursors bound to the document, filter and q", async (t) => {
  const state = newState();
  const { port } = await timelineServer(t, state);
  const seen = [];
  let path = `${history}?limit=2&filter=mine&q=Gamma`;
  let pages = 0;
  for (;;) {
    const response = await read(port, path);
    assert.equal(response.status, 200, response.body);
    assert.equal(response.headers["cache-control"], "no-store");
    pages += 1;
    seen.push(...response.json.items.map((i) => i.id));
    if (response.json.nextCursor === null) break;
    // The cursor is opaque: no position leaks into it.
    assert.ok(!response.json.nextCursor.includes("index"));
    path = `${history}?limit=2&filter=mine&q=Gamma&cursor=${encodeURIComponent(response.json.nextCursor)}`;
  }
  assert.equal(pages, 3);
  assert.deepEqual(seen, revisions);
  assert.deepEqual(
    state.calls.map((call) => ({
      name: call.name,
      who: call.actor.id,
      id: call.documentId,
      position: call.position,
      limit: call.limit,
      filter: call.filter,
      q: call.q,
    })),
    [null, { index: 2 }, { index: 4 }].map((position) => ({
      name: "listHistory",
      who: timelineActor.id,
      id: documentId,
      position,
      limit: 2,
      filter: "mine",
      q: "Gamma",
    })),
  );
  // Defaults: filter all, no query (an empty q is no query).
  state.calls.length = 0;
  assert.equal((await read(port, `${history}?q=`)).status, 200);
  assert.equal(state.calls[0].filter, "all");
  assert.equal(state.calls[0].q, null);
});

test("a history cursor reused with another filter, q or document is refused", async (t) => {
  const state = newState();
  const { port } = await timelineServer(t, state);
  const first = await read(port, `${history}?limit=2&filter=mine&q=Gamma`);
  const cursor = encodeURIComponent(first.json.nextCursor);
  state.calls.length = 0;
  for (const path of [
    `${history}?limit=2&filter=all&q=Gamma&cursor=${cursor}`,
    `${history}?limit=2&filter=mine&q=Delta&cursor=${cursor}`,
    `${history}?limit=2&filter=mine&cursor=${cursor}`,
    `/api/v1/documents/${randomUUID()}/history?limit=2&filter=mine&q=Gamma&cursor=${cursor}`,
  ])
    assertError(await read(port, path), 400, "invalid-cursor");
  assert.deepEqual(state.calls, []);
});

test("history list and compare queries are strict", async (t) => {
  const state = newState();
  const { port } = await timelineServer(t, state);
  const from = revisions[0];
  const to = revisions[1];
  for (const path of [
    `${history}?filter=drafts`,
    `${history}?filter=`,
    `${history}?filter=all&filter=mine`,
    `${history}?q=${"x".repeat(201)}`,
    `${history}?q=a%0Ab`,
    `${history}?cursor=`,
    `${history}?limit=0`,
    `${history}?from=${from}`,
    `${history}/compare`,
    `${history}/compare?from=${from}`,
    `${history}/compare?to=${to}`,
    `${history}/compare?from=not-a-uuid&to=${to}`,
    `${history}/compare?from=${from}&to=${to.toUpperCase()}`,
    `${history}/compare?from=${from}&to=${to}&q=x`,
  ])
    assertError(await read(port, path), 400, "invalid-request");
  assert.deepEqual(state.calls, []);
  // At the bound, q is accepted.
  const bounded = await read(port, `${history}?q=${"x".repeat(200)}`);
  assert.equal(bounded.status, 200, bounded.body);
  const compared = await read(port, `${history}/compare?from=${from}&to=${to}`);
  assert.equal(compared.status, 200, compared.body);
  assert.deepEqual(compared.json, { fromRevisionId: from, toRevisionId: to });
  assert.deepEqual(
    state.calls.map(({ name }) => name),
    ["listHistory", "compareHistory"],
  );
  assert.equal(state.calls[1].fromRevisionId, from);
  assert.equal(state.calls[1].toRevisionId, to);
});

test("summary edits check Origin and CSRF first and refuse If-Match", async (t) => {
  const state = newState();
  const { port } = await timelineServer(t, state);
  for (const headers of [
    { Origin: "https://evil.example" },
    { Origin: undefined },
    { "X-CSRF-Token": undefined },
    { "X-CSRF-Token": OTHER_CSRF },
  ]) {
    const response = await editSummary(port, { headers });
    assert.equal(response.status, 403, response.body);
    assert.equal(response.json.code, "csrf-invalid");
  }
  assert.equal(state.authenticated, 0);
  assertError(
    await editSummary(port, { headers: { "If-Match": ETAG } }),
    400,
    "invalid-request",
  );
  // The body must be JSON; its shape is the service's strict check (the
  // PostgreSQL suite refuses an extra field).
  assert.equal((await editSummary(port, { body: "not json" })).status, 400);
  assertError(
    await editSummary(port, { path: `${history}/not-a-uuid` }),
    400,
    "invalid-request",
  );
  assert.deepEqual(state.calls, []);
  const ok = await editSummary(port);
  assert.equal(ok.status, 200, ok.body);
  assert.equal(ok.headers.etag, undefined);
  assert.deepEqual(ok.json, { id: revisionId, summary: "Added Gamma" });
  assert.equal(state.calls.length, 1);
  const [edit] = state.calls;
  assert.equal(edit.name, "editSummary");
  assert.equal(edit.actor.id, timelineActor.id);
  assert.equal(edit.documentId, documentId);
  assert.equal(edit.revisionId, revisionId);
  assert.deepEqual(edit.input, { summary: "Added Gamma" });
  assert.match(edit.requestId, UUID_V4);
});

test("history timeline routes are 503 without the timeline adapter and 401 anonymous", async (t) => {
  const state = newState();
  const { port } = await timelineServer(t, state, { timeline: false });
  const compare = `${history}/compare?from=${revisions[0]}&to=${revisions[1]}`;
  for (const path of [history, compare])
    assertError(await read(port, path), 503, "service-unavailable");
  assertError(await editSummary(port), 503, "service-unavailable");
  for (const path of [history, compare])
    assertError(await read(port, path, null), 401, "authentication-required");
  assertError(
    await editSummary(port, { headers: { Cookie: undefined } }),
    401,
    "authentication-required",
  );
  assert.deepEqual(state.calls, []);
});

test("a Reader's not-found and a contributor's forbidden come through the routes unchanged", async (t) => {
  const state = newState();
  const { port } = await timelineServer(t, state);
  state.fail = new StoreError("not-found");
  assertError(await read(port, history), 404, "not-found");
  assertError(
    await read(
      port,
      `${history}/compare?from=${revisions[0]}&to=${revisions[1]}`,
    ),
    404,
    "not-found",
  );
  assertError(await editSummary(port), 404, "not-found");
  state.fail = new StoreError("forbidden");
  assertError(await editSummary(port), 403, "forbidden");
});
