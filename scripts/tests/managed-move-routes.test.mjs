import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, request } from "node:http";
import { randomUUID } from "node:crypto";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { documentRoutes } from "../../server/managed/routes/documents.mjs";
import { folderRoutes } from "../../server/managed/routes/folders.mjs";
import { historyRoutes } from "../../server/managed/routes/history.mjs";
import { deletionRoutes } from "../../server/managed/routes/deleted.mjs";
import { copyRoutes } from "../../server/managed/routes/copies.mjs";
import {
  MOVE_BODY_BYTES,
  moveAdapter,
  moveRoutes,
} from "../../server/managed/routes/moves.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const OTHER_SESSION = "O".repeat(43);
const CSRF = "C".repeat(43);
const OTHER_CSRF = "D".repeat(43);
const SOURCE_ETAG = `"${"s".repeat(43)}"`;
const DEST_ETAG = `"${"d".repeat(43)}"`;
const NEXT_ETAG = `"${"n".repeat(43)}"`;
const id = randomUUID();
const destinationFolderId = randomUUID();
const previewId = randomUUID();
const actor = Object.freeze({
  id: randomUUID(),
  tenantId: randomUUID(),
  sessionId: randomUUID(),
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 600000,
  writableUntil: Date.now() + 600000,
});
const cookie = (session = SESSION) => `__Host-atlas_session=${session}`;

function newState() {
  return {
    calls: [],
    authenticated: 0,
    csrfChecks: 0,
    fail: null,
    exposure: {
      broadensAccess: false,
      blockedRestrictedHistory: false,
      locksOutDiagramUsers: false,
    },
  };
}

// Mirrors identity.assertUnsafe: exact Origin first, then the header token
// must match the CSRF hash bound to the presented session.
function fakeIdentity(state) {
  const csrfBySession = new Map([
    [SESSION, CSRF],
    [OTHER_SESSION, OTHER_CSRF],
  ]);
  return {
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

// Fake createMoveServices: records the exact arguments, then answers with a
// strict MovePreview carrying whatever exposure flags the test sets.
function fakeMoveServices(state) {
  return {
    preview: async (input) => {
      state.calls.push({ name: "preview", ...input });
      if (state.fail) throw state.fail;
      return {
        id: previewId,
        sourceId: input.resourceId,
        destinationFolderId: input.destinationFolderId,
        sourceEtag: SOURCE_ETAG,
        destinationEtag: DEST_ETAG,
        expiresAt: new Date(Date.now() + 120000).toISOString(),
        ...state.exposure,
      };
    },
    commit: async (input) => {
      state.calls.push({ name: "commit", ...input });
      if (state.fail) throw state.fail;
      return {
        value: { id: input.resourceId, moved: input.kind },
        etag: NEXT_ETAG,
      };
    },
  };
}

/**
 * The move fragment is mounted in routes/index.mjs; the PostgreSQL suite
 * runs it through createManagedServer. This stub harness
 * serves it together with every mounted /api/v1 fragment (so the table
 * compiles without ambiguity) using the dispatch rules of app.mjs: request
 * ID and security headers, the declared Content-Length limit, the no-body
 * refusal, the 401 fallback and publicError mapping.
 */
async function running(t, { state, adapter = true, identity = true } = {}) {
  const match = compileRoutes([
    folderRoutes,
    documentRoutes,
    historyRoutes,
    deletionRoutes,
    moveRoutes,
  ]);
  const logs = [];
  const dependencies = {
    ...(identity ? { identity: fakeIdentity(state) } : {}),
    ...(adapter === true
      ? { moves: moveAdapter({ moveServices: fakeMoveServices(state) }) }
      : adapter
        ? { moves: adapter }
        : {}),
  };
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    if (path === null) return fail(400, "invalid-request", "Invalid target.");
    const route = match(path, req.method);
    if (!route) return fail(401, "authentication-required", "Auth.");
    const length = req.headers["content-length"];
    const hasBody =
      req.headers["transfer-encoding"] ||
      (length !== undefined && Number(length) > 0);
    if (hasBody) res.setHeader("Connection", "close");
    if (hasBody && !route.maxBodyBytes)
      return fail(400, "body-not-supported", "No body.");
    if (length !== undefined && Number(length) > route.maxBodyBytes)
      return fail(413, "request-too-large", "Request body is too large.");
    try {
      await route.handler({
        req,
        res,
        requestId,
        dependencies,
        logger: (entry) => logs.push(entry),
      });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: server.address().port, logs };
}

function call(port, path, { method = "POST", headers = {}, body } = {}) {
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

const unsafe = (extra = {}) => ({
  Cookie: cookie(),
  Origin: ORIGIN,
  "X-CSRF-Token": CSRF,
  ...extra,
});

function send(port, path, body, extra = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return call(port, path, {
    headers: unsafe({
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(text),
      ...extra,
    }),
    body: text,
  });
}

const base = (kind) => `/api/v1/${kind}s`;
const preview = (port, kind = "document", body, extra = {}, resource = id) =>
  send(
    port,
    `${base(kind)}/${resource}/move-preview`,
    body ?? { destinationFolderId },
    extra,
  );
const moveBody = (overrides = {}) => ({
  previewId,
  destinationFolderId,
  expectedDestinationEtag: DEST_ETAG,
  acknowledgeExposure: false,
  ...overrides,
});
const commit = (port, kind = "document", body, extra = {}, resource = id) =>
  send(port, `${base(kind)}/${resource}/move`, body ?? moveBody(), {
    "If-Match": SOURCE_ETAG,
    ...extra,
  });

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers.etag, undefined);
}

test("move fragment compiles with every mounted and pending /api/v1 fragment", () => {
  const match = compileRoutes([
    folderRoutes,
    documentRoutes,
    historyRoutes,
    deletionRoutes,
    copyRoutes,
    moveRoutes,
  ]);
  for (const [path, name] of [
    [`/api/v1/folders/${id}/move-preview`, "folders-move-preview"],
    [`/api/v1/folders/${id}/move`, "folders-move"],
    [`/api/v1/documents/${id}/move-preview`, "documents-move-preview"],
    [`/api/v1/documents/${id}/move`, "documents-move"],
  ]) {
    const route = match(path, "POST");
    assert.equal(route.name, name);
    assert.equal(route.maxBodyBytes, MOVE_BODY_BYTES);
    for (const method of ["GET", "HEAD", "PUT", "PATCH", "DELETE"])
      assert.equal(match(path, method), undefined, `${method} ${path}`);
  }
  // No other move spelling exists.
  assert.equal(match(`/api/v1/documents/${id}/moves`, "POST"), undefined);
  assert.equal(match("/api/v1/move-previews", "POST"), undefined);
  assert.ok(Object.isFrozen(moveRoutes));
  assert.throws(
    () => compileRoutes([moveRoutes, moveRoutes]),
    /Duplicate managed route name|Ambiguous/,
  );
});

test("move adapter refuses incomplete services and validates the preview body", async () => {
  for (const moveServices of [
    undefined,
    {},
    { preview() {} },
    { commit() {} },
    { preview: 1, commit() {} },
  ])
    assert.throws(
      () => moveAdapter({ moveServices }),
      /Move routes require move services/,
    );
  assert.throws(() => moveAdapter(), /Move routes require move services/);
  const state = newState();
  const adapter = moveAdapter({ moveServices: fakeMoveServices(state) });
  assert.ok(Object.isFrozen(adapter));
  for (const input of [
    {},
    { destinationFolderId: "nope" },
    { destinationFolderId, extra: true },
    { destinationFolderId, acknowledgeExposure: true },
  ])
    await assert.rejects(
      adapter.previewMove({
        actor,
        kind: "document",
        resourceId: id,
        input,
        requestId: randomUUID(),
      }),
      (error) => error.name === "StoreError" && error.code === "invalid-input",
    );
  assert.equal(state.calls.length, 0);
});

test("preview: request order, strict body and no service call on refusal", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const path = `/api/v1/documents/${id}/move-preview`;

  const anonymous = await call(port, path, {
    headers: {
      Origin: ORIGIN,
      "X-CSRF-Token": CSRF,
      "Content-Type": "application/json",
      "Content-Length": 2,
    },
    body: "{}",
  });
  assertError(anonymous, 401, "authentication-required");
  assert.equal(state.csrfChecks + state.authenticated, 0);

  assertError(
    await preview(port, "document", undefined, {
      Origin: "https://evil.example",
    }),
    403,
    "csrf-invalid",
  );
  assertError(
    await preview(port, "document", undefined, { "X-CSRF-Token": OTHER_CSRF }),
    403,
    "csrf-invalid",
  );
  assert.equal(state.authenticated, 0, "CSRF refusal precedes identity");

  for (const response of [
    await preview(port, "document", undefined, {}, "not-a-uuid"),
    await preview(port, "document", undefined, {}, id.toUpperCase()),
    await send(port, `${path}?force=true`, { destinationFolderId }),
    await preview(port, "document", undefined, {
      "Idempotency-Key": randomUUID(),
    }),
    // A preview takes no precondition.
    await preview(port, "document", undefined, { "If-Match": SOURCE_ETAG }),
    await preview(port, "document", undefined, {
      "Content-Type": "text/plain",
    }),
    await preview(port, "document", "[]"),
    await preview(port, "document", "{"),
    // Strict MovePreviewRequest: only destinationFolderId, a UUID.
    await preview(port, "document", {}),
    await preview(port, "document", { destinationFolderId: "nope" }),
    await preview(port, "document", {
      destinationFolderId,
      acknowledgeExposure: true,
    }),
    await preview(port, "document", { destinationFolderId, previewId }),
  ])
    assertError(response, 400, "invalid-request");
  assertError(
    await preview(port, "document", " ".repeat(MOVE_BODY_BYTES + 1)),
    413,
    "request-too-large",
  );
  assert.equal(state.calls.length, 0, "no refusal reached the service");
});

test("preview: 200 MovePreview exactly as the service reports it, no ETag", async (t) => {
  const state = newState();
  const { port, logs } = await running(t, { state });
  for (const kind of ["document", "folder"]) {
    const before = state.calls.length;
    const response = await preview(port, kind);
    assert.equal(response.status, 200, response.body);
    validateManagedModel("MovePreview", response.json);
    assert.equal(response.headers.etag, undefined);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.ok(response.headers["x-request-id"]);
    const sent = state.calls[before];
    assert.equal(state.calls.length, before + 1);
    assert.deepEqual(Object.keys(sent).sort(), [
      "actor",
      "destinationFolderId",
      "kind",
      "name",
      "requestId",
      "resourceId",
    ]);
    assert.equal(sent.name, "preview");
    assert.equal(sent.kind, kind);
    assert.equal(sent.resourceId, id);
    assert.equal(sent.destinationFolderId, destinationFolderId);
    assert.equal(sent.actor, actor);
    assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
    assert.notEqual(sent.requestId, response.headers["x-request-id"]);
    assert.deepEqual(logs.at(-1), {
      event: "command-audited",
      requestId: response.headers["x-request-id"],
      auditRequestId: sent.requestId,
    });
  }
});

test("preview never hides or invents exposure: every flag passes through verbatim", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const broadensAccess of [false, true])
    for (const blockedRestrictedHistory of [false, true])
      for (const locksOutDiagramUsers of [false, true]) {
        state.exposure = {
          broadensAccess,
          blockedRestrictedHistory,
          locksOutDiagramUsers,
        };
        for (const kind of ["document", "folder"]) {
          const response = await preview(port, kind);
          assert.equal(response.status, 200, response.body);
          assert.equal(response.json.broadensAccess, broadensAccess);
          assert.equal(
            response.json.blockedRestrictedHistory,
            blockedRestrictedHistory,
          );
          // DG-132: the lockout is one boolean, passed through as is.
          assert.equal(
            response.json.locksOutDiagramUsers,
            locksOutDiagramUsers,
          );
          // Nothing is added or dropped.
          assert.deepEqual(Object.keys(response.json).sort(), [
            "blockedRestrictedHistory",
            "broadensAccess",
            "destinationEtag",
            "destinationFolderId",
            "expiresAt",
            "id",
            "locksOutDiagramUsers",
            "sourceEtag",
            "sourceId",
          ]);
        }
      }
  // The mover's own drafts: sent on as the service says it, absent above.
  state.exposure = { ...newState().exposure, broadensAccess: true };
  state.exposure.opensDrafts = true;
  for (const kind of ["document", "folder"])
    assert.equal((await preview(port, kind)).json.opensDrafts, true);
});

test("preview maps service refusals without leaking existence", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const [fail, status, code] of [
    // Missing, unreadable, unmanageable, widening or history-exposing: one 404.
    [new StoreError("not-found"), 404, "not-found"],
    [new StoreError("invalid-input"), 400, "invalid-request"],
    [new StoreError("conflict"), 409, "conflict"],
    [new StoreError("stale-base"), 409, "conflict"],
    [new StoreError("design-default-in-use"), 409, "design-default-in-use"],
    // The contract declares no 412/428 for a preview.
    [new StoreError("precondition-failed"), 409, "conflict"],
    [new StoreError("precondition-required"), 409, "conflict"],
    [new StoreError("capacity-exceeded"), 429, "capacity-exceeded"],
    [new StoreError("unavailable"), 503, "service-unavailable"],
    [new StoreError("transaction-retry-required"), 503, "service-unavailable"],
    [new IdentityError("identity-unavailable"), 503, "service-unavailable"],
    // G-REVOCATION grace refusal: its own retryable code, cookies kept.
    [new IdentityError("session-read-only"), 503, "session-read-only"],
    [new Error("database detail"), 503, "service-unavailable"],
  ]) {
    state.fail = fail;
    const response = await preview(port);
    assertError(response, status, code);
    assert.equal(response.headers["set-cookie"], undefined);
    assert.doesNotMatch(response.body, /database detail/);
  }
  state.fail = new StoreError("authentication-required");
  const denied = await preview(port, "folder");
  assertError(denied, 401, "authentication-required");
  assert.ok(denied.headers["set-cookie"], "a definitive denial clears it");
});

test("commit: If-Match required, body forwarded unchanged, 200 with new ETag", async (t) => {
  const state = newState();
  const { port, logs } = await running(t, { state });
  const path = `/api/v1/documents/${id}/move`;

  assertError(
    await commit(port, "document", undefined, { Cookie: "" }),
    401,
    "authentication-required",
  );
  assertError(
    await commit(port, "document", undefined, {
      Origin: "https://evil.example",
    }),
    403,
    "csrf-invalid",
  );
  assertError(
    await commit(port, "document", undefined, { "X-CSRF-Token": OTHER_CSRF }),
    403,
    "csrf-invalid",
  );
  assertError(
    await commit(port, "document", undefined, {}, "nope"),
    400,
    "invalid-request",
  );
  assertError(
    await send(port, `${path}?acknowledge=true`, moveBody(), {
      "If-Match": SOURCE_ETAG,
    }),
    400,
    "invalid-request",
  );
  assertError(
    await commit(port, "document", undefined, {
      "Idempotency-Key": randomUUID(),
    }),
    400,
    "invalid-request",
  );
  assertError(await send(port, path, moveBody()), 428, "precondition-required");
  assertError(await commit(port, "document", "[]"), 400, "invalid-request");
  assertError(
    await commit(port, "document", " ".repeat(MOVE_BODY_BYTES + 1)),
    413,
    "request-too-large",
  );
  assert.equal(state.calls.length, 0);

  for (const kind of ["document", "folder"]) {
    const body = moveBody({ acknowledgeExposure: kind === "folder" });
    const response = await commit(port, kind, body);
    assert.equal(response.status, 200, response.body);
    assert.deepEqual(response.json, { id, moved: kind });
    assert.equal(response.headers.etag, NEXT_ETAG);
    assert.equal(response.headers["cache-control"], "no-store");
    const sent = state.calls.at(-1);
    assert.deepEqual(Object.keys(sent).sort(), [
      "actor",
      "ifMatch",
      "input",
      "kind",
      "name",
      "requestId",
      "resourceId",
    ]);
    assert.equal(sent.name, "commit");
    assert.equal(sent.kind, kind);
    assert.equal(sent.resourceId, id);
    assert.equal(sent.ifMatch, SOURCE_ETAG);
    assert.deepEqual(sent.input, body);
    assert.equal(sent.actor, actor);
    assert.notEqual(sent.requestId, response.headers["x-request-id"]);
    assert.deepEqual(logs.at(-1), {
      event: "command-audited",
      requestId: response.headers["x-request-id"],
      auditRequestId: sent.requestId,
    });
  }

  // The strict MoveRequest model and ETag formats are the service's.
  for (const [fail, status, code] of [
    [new StoreError("invalid-input"), 400, "invalid-request"],
    [new StoreError("precondition-required"), 428, "precondition-required"],
    [new StoreError("precondition-failed"), 412, "precondition-failed"],
    // Consumed, expired, foreign-session or epoch-stale preview.
    [new StoreError("stale-base"), 409, "conflict"],
    [new StoreError("conflict"), 409, "conflict"],
    [new StoreError("design-default-in-use"), 409, "design-default-in-use"],
    [new StoreError("not-found"), 404, "not-found"],
    [new StoreError("capacity-exceeded"), 429, "capacity-exceeded"],
    [new IdentityError("session-read-only"), 503, "session-read-only"],
    [new IdentityError("identity-unavailable"), 503, "service-unavailable"],
    [new Error("database detail"), 503, "service-unavailable"],
  ]) {
    state.fail = fail;
    const response = await commit(port, "folder");
    assertError(response, status, code);
    assert.equal(response.headers["set-cookie"], undefined);
    assert.doesNotMatch(response.body, /database detail/);
  }
});

test("moving the current default design away is refused in plain words, preview and commit", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  state.fail = new StoreError("design-default-in-use");
  for (const response of [
    await preview(port),
    await commit(port, "document"),
  ]) {
    assertError(response, 409, "design-default-in-use");
    assert.equal(
      response.json.error,
      "This design is the default. Make another design the default first, then move it.",
    );
  }
});

test("missing or incomplete adapter or identity fails closed after the cookie check", async (t) => {
  const state = newState();
  for (const adapter of [false, { previewMove: async () => ({}) }]) {
    const { port } = await running(t, { state, adapter });
    assertError(
      await preview(port, "document", undefined, { Cookie: "" }),
      401,
      "authentication-required",
    );
    for (const response of [
      await preview(port, "document"),
      await preview(port, "folder"),
      await commit(port, "document"),
      await commit(port, "folder"),
    ])
      assertError(response, 503, "service-unavailable");
  }
  assert.equal(state.csrfChecks, 0);
  const bare = await running(t, { state, identity: false });
  assertError(await preview(bare.port), 503, "service-unavailable");
  assertError(await commit(bare.port), 503, "service-unavailable");
  assert.equal(state.calls.length, 0);
});
