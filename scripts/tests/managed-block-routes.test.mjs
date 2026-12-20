import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, request } from "node:http";
import { randomUUID } from "node:crypto";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { managedRoute } from "../../server/managed/routes/index.mjs";
import {
  BLOCK_BODY_BYTES,
  BLOCK_DEFINITION_BODY_BYTES,
  BLOCK_MESSAGES,
  BLOCK_SERVICE_METHODS,
  BLOCK_SHOWN_PROBLEMS,
  BLOCK_SHOWN_WARNINGS,
  blockAdapter,
  blockError,
  blockProblems,
  blockRoutes,
} from "../../server/managed/routes/blocks.mjs";
import {
  BLOCK_LIMITS,
  NEW_CHART_BLOCK_MESSAGE,
} from "../../server/managed/block-kinds.mjs";
import {
  ETAG_KINDS,
  aggregateEtag,
} from "../../server/managed/preconditions.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const CSRF = "C".repeat(43);
const ETAG = `"${"e".repeat(43)}"`;
const STALE = `"${"s".repeat(43)}"`;
const documentId = randomUUID();
const blockId = randomUUID();
const revisionId = randomUUID();
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BASE = `/api/v1/documents/${documentId}/blocks`;
const CREATED = "2026-11-22T10:00:00.000Z";
const AUTHOR = Object.freeze({ id: actor.id, displayName: "Ana Example" });
const DEFINITION = "type: bar\ntitle: Revenue\n";

const SUMMARY = Object.freeze({
  id: blockId,
  ref: `blk/${blockId}`,
  kind: "chart",
  title: "Revenue 2026",
  deleted: false,
  createdAt: CREATED,
  createdBy: AUTHOR,
  revision: {
    id: randomUUID(),
    number: 2,
    contentHash: `sha256:${"a".repeat(64)}`,
    createdAt: CREATED,
    createdBy: AUTHOR,
  },
  pinnedInHead: false,
  etag: ETAG,
});
const DETAIL = Object.freeze({
  ...SUMMARY,
  definition: DEFINITION,
  markdown: '::chart{type="bar"}',
  revisionId,
});
const SAVED = Object.freeze({
  ...SUMMARY,
  definition: DEFINITION,
  markdown: null,
  warnings: [{ path: "series.0", message: "A series has no values." }],
});
const LISTING = Object.freeze({
  documentId,
  revisionId,
  canWrite: true,
  limits: JSON.parse(JSON.stringify(BLOCK_LIMITS)),
  blocks: [SUMMARY],
});

const newState = () => ({ calls: [], events: [], fail: {}, answer: {} });

function fakeIdentity(state) {
  return {
    authenticateUnsafe(input) {
      return unsafeThenAuthenticate(this, input);
    },
    assertUnsafe: async ({ origin, sessionToken, csrfToken }) => {
      state.events.push("csrf");
      if (origin !== ORIGIN) throw new IdentityError("csrf-invalid");
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
      if (csrfToken !== CSRF) throw new IdentityError("csrf-invalid");
      return true;
    },
    authenticate: async ({ sessionToken }) => {
      state.events.push("authenticate");
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
      return actor;
    },
  };
}

const ANSWERS = {
  list: () => ({ value: LISTING }),
  get: () => ({ value: DETAIL, etag: ETAG }),
  create: () => ({ value: SAVED, etag: ETAG }),
  update: () => ({ value: SAVED, etag: ETAG }),
  rename: () => ({ value: SUMMARY, etag: ETAG }),
  remove: () => undefined,
};

// The real adapter over a fake service; `state.fail[method]` makes it throw
// and `state.answer[method]` replaces its answer.
function fakeBlocks(state) {
  return blockAdapter(
    Object.fromEntries(
      BLOCK_SERVICE_METHODS.map((method) => [
        method,
        async (args) => {
          state.events.push(method);
          state.calls.push({ method, args });
          if (state.fail[method]) throw state.fail[method];
          return (state.answer[method] ?? ANSWERS[method])();
        },
      ]),
    ),
  );
}

/** The Blocks fragment with app.mjs's dispatch rules (problems included). */
async function running(t, dependencies) {
  const match = compileRoutes([blockRoutes]);
  const logs = [];
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message, problems) =>
      failure(req, res, status, code, message, requestId, problems);
    const path = requestPath(req.url);
    if (path === null) return fail(400, "invalid-request", "Invalid target.");
    const route = match(path, req.method);
    if (!route) return fail(418, "unmatched", "No route.");
    const length = req.headers["content-length"];
    if (length !== undefined && Number(length) > (route.maxBodyBytes ?? 0))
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
      fail(mapped.status, mapped.code, mapped.message, mapped.problems);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: server.address().port, logs };
}

async function app(t, state = newState(), dependencies) {
  const server = await running(
    t,
    dependencies ?? {
      identity: fakeIdentity(state),
      blocks: fakeBlocks(state),
    },
  );
  return { ...server, state };
}

function call(port, path, { method, headers = {}, body } = {}) {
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

/** Each route as the browser calls it; `headers` replaces or (undefined) drops. */
const ROUTES = {
  list: { method: "GET", path: BASE },
  get: { method: "GET", path: `${BASE}/${blockId}` },
  create: {
    method: "POST",
    path: BASE,
    body: () =>
      JSON.stringify({
        kind: "datatable",
        title: "Revenue 2026",
        definition: DEFINITION,
      }),
  },
  update: {
    method: "PUT",
    path: `${BASE}/${blockId}`,
    ifMatch: true,
    body: () => JSON.stringify({ definition: DEFINITION }),
  },
  rename: {
    method: "PATCH",
    path: `${BASE}/${blockId}`,
    ifMatch: true,
    body: () => JSON.stringify({ title: "Revenue" }),
  },
  remove: { method: "DELETE", path: `${BASE}/${blockId}`, ifMatch: true },
};
const UNSAFE = ["create", "update", "rename", "remove"];
const GUARDED = ["update", "rename", "remove"];

function send(port, name, { headers = {}, body, path } = {}) {
  const route = ROUTES[name];
  const payload = body ?? route.body?.();
  const base = { Cookie: `__Host-atlas_session=${SESSION}` };
  if (route.method !== "GET") {
    base.Origin = ORIGIN;
    base["X-CSRF-Token"] = CSRF;
  }
  if (payload !== undefined) base["Content-Type"] = "application/json";
  if (route.ifMatch) base["If-Match"] = ETAG;
  for (const [key, value] of Object.entries(headers))
    if (value === undefined) delete base[key];
    else base[key] = value;
  return call(port, path ?? route.path, {
    method: route.method,
    headers: {
      ...base,
      ...(payload === undefined
        ? {}
        : { "Content-Length": Buffer.byteLength(payload) }),
    },
    body: payload,
  });
}

function assertError(response, status, code, message) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  if (message !== undefined) assert.equal(response.json.error, message);
  assert.equal(response.headers.etag, undefined);
}

const serviceCalls = (state) =>
  state.events.filter((event) => BLOCK_SERVICE_METHODS.includes(event));

test("the Blocks fragment is six frozen routes, mounted by the managed route table", () => {
  assert.ok(Object.isFrozen(blockRoutes));
  const id = randomUUID();
  const doc = `/api/v1/documents/${id}/blocks`;
  const mounted = [
    ["GET", doc, "blocks-list", undefined],
    ["POST", doc, "blocks-create", BLOCK_DEFINITION_BODY_BYTES],
    ["GET", `${doc}/${id}`, "blocks-get", undefined],
    ["PUT", `${doc}/${id}`, "blocks-update", BLOCK_DEFINITION_BODY_BYTES],
    ["PATCH", `${doc}/${id}`, "blocks-rename", BLOCK_BODY_BYTES],
    ["DELETE", `${doc}/${id}`, "blocks-delete", undefined],
  ];
  assert.equal(blockRoutes.length, mounted.length);
  for (const [method, path, name, limit] of mounted) {
    const route = managedRoute(path, method);
    assert.equal(route?.name, name, `${method} ${path}`);
    assert.equal(route.maxBodyBytes, limit, name);
  }
  for (const method of ["PUT", "PATCH", "DELETE"])
    assert.equal(managedRoute(doc, method), undefined, method);
  assert.equal(managedRoute(`${doc}/${id}`, "POST"), undefined);
  assert.equal(managedRoute(`${doc}/${id}/revisions`, "GET"), undefined);
  // A JSON-escaped definition of the largest kind still fits its body.
  const largest = Math.max(...Object.values(BLOCK_LIMITS.definitionBytes));
  assert.ok(BLOCK_DEFINITION_BODY_BYTES >= 3 * largest + 1024);
});

test("blockAdapter refuses an incomplete service and freezes a complete one", () => {
  const state = newState();
  assert.ok(Object.isFrozen(fakeBlocks(state)));
  for (const missing of BLOCK_SERVICE_METHODS) {
    const partial = Object.fromEntries(
      BLOCK_SERVICE_METHODS.filter((name) => name !== missing).map((name) => [
        name,
        async () => {},
      ]),
    );
    assert.throws(() => blockAdapter(partial), /complete block services/);
  }
  assert.throws(() => blockAdapter(null), /complete block services/);
});

test("aggregateEtag knows the document-block kind, distinct from the other kinds", () => {
  assert.ok(ETAG_KINDS.includes("document-block"));
  const tenantId = randomUUID();
  const id = randomUUID();
  const tags = ["document", "media-item", "document-block"].map((kind) =>
    aggregateEtag({ tenantId, kind, id, version: "1" }),
  );
  assert.equal(new Set(tags).size, 3);
});

test("the Block schemas accept the fake service's answers and refuse loose ones", () => {
  validateManagedModel("BlockListing", LISTING);
  validateManagedModel("BlockSummary", SUMMARY);
  validateManagedModel("BlockDetail", DETAIL);
  validateManagedModel("BlockSaved", SAVED);
  const { etag: _etag, ...unwritable } = SUMMARY;
  validateManagedModel("BlockSummary", { ...unwritable, deleted: true });
  validateManagedModel("CreateBlock", {
    kind: "hero",
    title: "Welcome",
    definition: "title: Hi\n",
  });
  validateManagedModel("UpdateBlock", { definition: "x: 1\n" });
  validateManagedModel("RenameBlock", { title: "New title" });
  const refused = (name, value) =>
    assert.throws(() => validateManagedModel(name, value), name);
  refused("BlockSummary", { ...SUMMARY, extra: true });
  refused("BlockSummary", { ...SUMMARY, kind: "video" });
  refused("BlockSummary", { ...SUMMARY, ref: `blk/${randomUUID()}x` });
  const { pinnedInHead: _pinned, ...unpinned } = SUMMARY;
  refused("BlockSummary", unpinned);
  const { revisionId: _revision, ...undecided } = DETAIL;
  refused("BlockDetail", undecided);
  const { etag: _saved, ...untagged } = SAVED;
  refused("BlockSaved", untagged);
  refused("BlockSaved", {
    ...SAVED,
    warnings: Array.from({ length: BLOCK_SHOWN_WARNINGS + 1 }, () => ({
      path: "",
      message: "m",
    })),
  });
  refused("BlockListing", {
    ...LISTING,
    limits: { ...LISTING.limits, maxBlocks: BLOCK_LIMITS.maxBlocks + 1 },
  });
  refused("CreateBlock", { kind: "chart", title: "a" });
  refused("CreateBlock", { kind: "chart", title: "a", definition: "" });
  refused("UpdateBlock", { definition: "a", title: "b" });
  refused("RenameBlock", {});
  refused("BlockProblem", { path: "a", message: "" });
  refused("BlockProblem", { path: "x".repeat(257), message: "m" });
  for (const title of ["", " a", "a ", "a\tb", "a\nb", "x".repeat(201)])
    refused("BlockTitle", title);
  for (const title of ["a", "a b", "x".repeat(200), "日本 語"])
    validateManagedModel("BlockTitle", title);
});

test("successes: the listing, a block and the commands answer their shapes with ETags", async (t) => {
  const { port, state, logs } = await app(t);
  const list = await send(port, "list");
  assert.equal(list.status, 200, list.body);
  assert.deepEqual(list.json, LISTING);
  assert.equal(list.headers.etag, undefined);
  assert.equal(list.headers["cache-control"], "no-store");
  const get = await send(port, "get");
  assert.equal(get.status, 200, get.body);
  assert.deepEqual(get.json, DETAIL);
  assert.equal(get.headers.etag, ETAG);
  const older = randomUUID();
  const pinned = await send(port, "get", {
    path: `${ROUTES.get.path}?revisionId=${older}`,
  });
  assert.equal(pinned.status, 200, pinned.body);
  // A reader's answer (no ETag from the service) carries none.
  const { etag: _readerEtag, ...readerDetail } = DETAIL;
  state.answer.get = () => ({ value: readerDetail });
  const read = await send(port, "get");
  assert.equal(read.status, 200, read.body);
  assert.equal(read.headers.etag, undefined);
  for (const [name, status, body] of [
    ["create", 201, SAVED],
    ["update", 200, SAVED],
    ["rename", 200, SUMMARY],
  ]) {
    const response = await send(port, name);
    assert.equal(response.status, status, `${name} ${response.body}`);
    assert.deepEqual(response.json, body);
    assert.equal(response.headers.etag, ETAG);
    assert.equal(response.headers["cache-control"], "no-store");
  }
  const removed = await send(port, "remove");
  assert.equal(removed.status, 204, removed.body);
  assert.equal(removed.body, "");
  assert.equal(removed.headers.etag, undefined);

  const calls = (method) =>
    state.calls.filter((entry) => entry.method === method);
  assert.deepEqual(calls("list")[0].args, { actor, documentId });
  assert.deepEqual(calls("get")[0].args, { actor, documentId, blockId });
  assert.deepEqual(calls("get")[1].args, {
    actor,
    documentId,
    blockId,
    revisionId: older,
  });
  const audit = (args) => {
    assert.match(args.requestId, UUID);
    return { ...args, requestId: "r" };
  };
  assert.deepEqual(audit(calls("create")[0].args), {
    actor,
    documentId,
    input: { kind: "datatable", title: "Revenue 2026", definition: DEFINITION },
    requestId: "r",
  });
  assert.deepEqual(audit(calls("update")[0].args), {
    actor,
    documentId,
    blockId,
    input: { definition: DEFINITION },
    ifMatch: ETAG,
    requestId: "r",
  });
  assert.deepEqual(audit(calls("rename")[0].args), {
    actor,
    documentId,
    blockId,
    input: { title: "Revenue" },
    ifMatch: ETAG,
    requestId: "r",
  });
  assert.deepEqual(audit(calls("remove")[0].args), {
    actor,
    documentId,
    blockId,
    ifMatch: ETAG,
    requestId: "r",
  });
  // Every write is audited under its own server request ID, never a read.
  const audited = logs.filter((entry) => entry.event === "command-audited");
  assert.equal(audited.length, UNSAFE.length);
  assert.equal(new Set(audited.map((entry) => entry.auditRequestId)).size, 4);
  for (const entry of audited) assert.match(entry.auditRequestId, UUID);
});

test("401 without a session and 503 without block services, before any other check", async (t) => {
  const { port, state } = await app(t);
  for (const name of Object.keys(ROUTES))
    assertError(
      await send(port, name, { headers: { Cookie: undefined } }),
      401,
      "authentication-required",
    );
  assert.deepEqual(state.events, []);
  const bare = newState();
  const { port: missing } = await app(t, bare, {
    identity: fakeIdentity(bare),
  });
  for (const name of Object.keys(ROUTES))
    assertError(await send(missing, name), 503, "service-unavailable");
  assert.deepEqual(bare.events, []);
  for (const name of ["get", "rename"]) {
    const expired = await send(port, name, {
      headers: { Cookie: `__Host-atlas_session=${"x".repeat(43)}` },
    });
    assertError(expired, 401, "authentication-required");
    assert.ok(expired.headers["set-cookie"]?.length > 0, name);
  }
  assert.deepEqual(serviceCalls(state), []);
});

test("403 for a wrong Origin or a missing CSRF token on every write, before the service", async (t) => {
  const { port, state } = await app(t);
  for (const name of UNSAFE) {
    assertError(
      await send(port, name, { headers: { Origin: "https://evil.example" } }),
      403,
      "csrf-invalid",
    );
    assertError(
      await send(port, name, { headers: { "X-CSRF-Token": undefined } }),
      403,
      "csrf-invalid",
    );
  }
  assert.deepEqual(serviceCalls(state), []);
});

test("400 for a malformed ID or a query a route does not take, before the service", async (t) => {
  const { port, state } = await app(t);
  for (const name of Object.keys(ROUTES)) {
    const route = ROUTES[name];
    assertError(
      await send(port, name, {
        path: route.path.replace(documentId, documentId.toUpperCase()),
      }),
      400,
      "invalid-request",
    );
    assertError(
      await send(port, name, { path: `${route.path}?x=1` }),
      400,
      "invalid-request",
    );
    if (route.path.endsWith(blockId))
      assertError(
        await send(port, name, {
          path: route.path.replace(blockId, blockId.toUpperCase()),
        }),
        400,
        "invalid-request",
      );
  }
  // Only getBlock takes revisionId, once, as a canonical UUID.
  const other = randomUUID();
  for (const query of [
    "revisionId=x",
    `revisionId=${other.toUpperCase()}`,
    "revisionId=",
    `revisionId=${other}&revisionId=${other}`,
    `revisionId=${other}&x=1`,
  ])
    assertError(
      await send(port, "get", { path: `${ROUTES.get.path}?${query}` }),
      400,
      "invalid-request",
    );
  for (const name of ["list", ...UNSAFE])
    assertError(
      await send(port, name, {
        path: `${ROUTES[name].path}?revisionId=${other}`,
      }),
      400,
      "invalid-request",
    );
  assert.deepEqual(serviceCalls(state), []);
});

test("Idempotency-Key is refused on every write, If-Match on the create", async (t) => {
  const { port, state } = await app(t);
  for (const name of UNSAFE)
    assertError(
      await send(port, name, { headers: { "Idempotency-Key": randomUUID() } }),
      400,
      "invalid-request",
    );
  assertError(
    await send(port, "create", { headers: { "If-Match": ETAG } }),
    400,
    "invalid-request",
  );
  assert.deepEqual(serviceCalls(state), []);
});

test("PUT, PATCH and DELETE need If-Match: 428 when absent, the service's 412 when stale", async (t) => {
  const { port, state } = await app(t);
  for (const name of GUARDED)
    assertError(
      await send(port, name, { headers: { "If-Match": undefined } }),
      428,
      "precondition-required",
    );
  assert.deepEqual(serviceCalls(state), []);
  for (const name of GUARDED) {
    state.fail = { [name]: new StoreError("precondition-failed") };
    const response = await send(port, name, { headers: { "If-Match": STALE } });
    assertError(response, 412, "precondition-failed");
    assert.equal(state.calls.at(-1).args.ifMatch, STALE);
  }
});

test("JSON commands need a JSON body within their limits; a 1 MiB definition, escaped, fits", async (t) => {
  const { port, state } = await app(t);
  for (const name of ["create", "update", "rename"]) {
    assertError(
      await send(port, name, { headers: { "Content-Type": "text/plain" } }),
      400,
      "invalid-request",
    );
    assertError(await send(port, name, { body: "{" }), 400, "invalid-request");
  }
  assertError(
    await send(port, "rename", {
      body: JSON.stringify({ title: "x".repeat(BLOCK_BODY_BYTES) }),
    }),
    413,
    "request-too-large",
  );
  assert.deepEqual(serviceCalls(state), []);
  // The datatable's largest definition (1 MiB of two-byte characters), with
  // every character escaped as é, reaches the service unchanged.
  const definition = "é".repeat(BLOCK_LIMITS.definitionBytes.datatable / 2);
  const escaped = JSON.stringify({
    kind: "datatable",
    title: "Large",
    definition,
  }).replaceAll("é", "\\u00e9");
  assert.ok(Buffer.byteLength(escaped) > 3 * 1024 * 1024);
  const accepted = await send(port, "create", { body: escaped });
  assert.equal(accepted.status, 201, accepted.body.slice(0, 200));
  assert.equal(state.calls.at(-1).args.input.definition, definition);
});

test("a definition its kind refuses is 422 validation-failed with the first problems, bounded", async (t) => {
  const { port, state } = await app(t);
  const problems = [
    { path: "series", message: "Name at least one series." },
    { path: "", message: "" },
    { path: "a\u0000b", message: "two\nlines\u0085here" },
    { path: "p".repeat(300), message: "m".repeat(2500) },
    ...Array.from({ length: 40 }, (_, index) => ({
      path: `rows.${index}`,
      message: "A row has too many cells.",
    })),
  ];
  for (const name of ["create", "update"]) {
    state.fail = {
      [name]: Object.assign(new StoreError("block-invalid"), { problems }),
    };
    const response = await send(port, name);
    assert.equal(response.status, 422, response.body);
    assert.deepEqual(Object.keys(response.json), [
      "error",
      "code",
      "requestId",
      "problems",
    ]);
    assert.equal(response.json.code, "validation-failed");
    assert.equal(response.json.error, BLOCK_MESSAGES.invalid);
    assert.equal(response.headers.etag, undefined);
    const shown = response.json.problems;
    assert.equal(shown.length, BLOCK_SHOWN_PROBLEMS);
    assert.deepEqual(shown[0], problems[0]);
    // The empty message is dropped; controls become spaces; lengths bounded.
    assert.deepEqual(shown[1], { path: "a b", message: "two lines here" });
    assert.equal(shown[2].path.length, 256);
    assert.equal(shown[2].message.length, 2000);
    assert.equal(shown[3].path, "rows.0");
    for (const problem of shown) validateManagedModel("BlockProblem", problem);
    validateManagedModel("Error", response.json);
  }
  // Without a problem to show, the refusal is the plain 422.
  state.fail = { create: new StoreError("block-invalid") };
  assertError(
    await send(port, "create"),
    422,
    "validation-failed",
    BLOCK_MESSAGES.invalid,
  );
});

// DG-557 slice 1 (revert note: without the `kind === "chart"` check in routes/blocks.mjs
// `createBlock`, the chart body reaches the fake service and answers 201, so this fails).
test("createBlock makes no chart block: 422 with the chart asset to make instead, before the service", async (t) => {
  const { port, state } = await app(t);
  const response = await send(port, "create", {
    body: JSON.stringify({
      kind: "chart",
      title: "Revenue 2026",
      definition: DEFINITION,
    }),
  });
  assert.equal(response.status, 422, response.body);
  assert.equal(response.json.code, "validation-failed");
  assert.equal(response.json.error, BLOCK_MESSAGES.invalid);
  assert.deepEqual(response.json.problems, [
    { path: "kind", message: NEW_CHART_BLOCK_MESSAGE },
  ]);
  assert.match(NEW_CHART_BLOCK_MESSAGE, /chart asset/);
  assert.match(
    NEW_CHART_BLOCK_MESSAGE,
    /::chart-asset\{ref="ws\/<chart id>"\}/,
  );
  validateManagedModel("Error", response.json);
  assert.equal(response.headers.etag, undefined);
  // Refused after the session and CSRF checks, before the service is called.
  assert.deepEqual(state.events, ["csrf", "authenticate"]);
  // A chart block that exists is still changed and renamed.
  for (const name of ["update", "rename"])
    assert.equal((await send(port, name)).status, 200, name);
  // Another kind is created as before.
  assert.equal((await send(port, "create")).status, 201);
});

test("the block refusals are 409 with their own codes and plain-language messages", async (t) => {
  const { port, state } = await app(t);
  const cases = [
    ["create", "block-title-taken", BLOCK_MESSAGES.titleTaken],
    ["rename", "block-title-taken", BLOCK_MESSAGES.titleTaken],
    ["create", "blocks-full", BLOCK_MESSAGES.full],
    ["remove", "block-in-use", BLOCK_MESSAGES.inUse],
  ];
  for (const [name, code, message] of cases) {
    state.fail = { [name]: new StoreError(code) };
    assertError(await send(port, name), 409, code, message);
  }
});

test("other service failures map as other commands: 404, 400, 409, 429, and 503 for forbidden", async (t) => {
  const { port, state } = await app(t);
  const cases = [
    ["not-found", 404, "not-found"],
    ["invalid-input", 400, "invalid-request"],
    ["conflict", 409, "conflict"],
    ["capacity-exceeded", 429, "capacity-exceeded"],
    ["forbidden", 503, "service-unavailable"],
    ["something-new", 503, "service-unavailable"],
  ];
  for (const name of Object.keys(ROUTES))
    for (const [code, status, publicCode] of cases) {
      // A read fails closed on a conflict (503), as every read does.
      if (["list", "get"].includes(name) && status === 409) continue;
      state.fail = { [name]: new StoreError(code) };
      assertError(await send(port, name), status, publicCode);
    }
  // A block refusal from a read is no 409 either.
  state.fail = { get: new StoreError("block-in-use") };
  assertError(await send(port, "get"), 503, "service-unavailable");
  state.fail = { list: new IdentityError("authentication-required") };
  const expired = await send(port, "list");
  assertError(expired, 401, "authentication-required");
  assert.ok(expired.headers["set-cookie"]?.length > 0);
});

test("a saved definition's answer carries at most fifty warnings", async (t) => {
  const { port, state } = await app(t);
  const warnings = Array.from({ length: 70 }, (_, index) => ({
    path: `rows.${index}`,
    message: "A cell is empty.",
  }));
  state.answer.update = () => ({ value: { ...SAVED, warnings }, etag: ETAG });
  const response = await send(port, "update");
  assert.equal(response.status, 200, response.body);
  assert.deepEqual(
    response.json.warnings,
    warnings.slice(0, BLOCK_SHOWN_WARNINGS),
  );
  validateManagedModel("BlockSaved", response.json);
});

test("blockError and blockProblems keep only what a client may show", () => {
  assert.deepEqual(blockProblems(undefined), []);
  assert.deepEqual(blockProblems("x"), []);
  assert.deepEqual(blockProblems([null, { path: "a" }, { message: 3 }]), []);
  assert.deepEqual(blockProblems([{ message: "m" }]), [
    { path: "", message: "m" },
  ]);
  // Only a StoreError's code is a block refusal; anything else is generic.
  const plain = Object.assign(new Error("x"), { code: "block-in-use" });
  assert.equal(publicError(blockError(plain)).status, 503);
  assert.equal(
    publicError(blockError(new StoreError("block-in-use"))).status,
    409,
  );
});
