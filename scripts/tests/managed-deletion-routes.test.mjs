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
import { randomUUID } from "node:crypto";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { documentRoutes } from "../../server/managed/routes/documents.mjs";
import { folderRoutes } from "../../server/managed/routes/folders.mjs";
import { folderBlockedMessage } from "../../server/managed/folder-trash.mjs";
import {
  RESTORE_BODY_BYTES,
  deletionAdapter,
  deletionRoutes,
} from "../../server/managed/routes/deleted.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const OTHER_SESSION = "O".repeat(43);
const CSRF = "C".repeat(43);
const OTHER_CSRF = "D".repeat(43);
const ETAG = `"${"e".repeat(43)}"`;
const NEXT_ETAG = `"${"f".repeat(43)}"`;
const tenantId = randomUUID();
const id = randomUUID();
const folderId = randomUUID();
const ids = Array.from({ length: 4 }, () => randomUUID()).sort();
const keys = [{ id: "k1", key: Buffer.alloc(32, 7) }];
const actor = Object.freeze({
  id: randomUUID(),
  tenantId,
  sessionId: randomUUID(),
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 600000,
  writableUntil: Date.now() + 600000,
});
const cookie = (session = SESSION) => `__Host-atlas_session=${session}`;
const item = (documentId) => ({ id: documentId, title: "Deleted" });

function newState() {
  return { calls: [], authenticated: 0, csrfChecks: 0, fail: null, epoch: 1 };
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

// Fake createDeletionServices: records calls, pages through `ids` by
// position and reports the policy epoch "its transaction" evaluated
// (`state.epoch`, or nothing when `state.omitEpoch`).
function fakeDeletionServices(state) {
  const record = (name, input) => {
    state.calls.push({ name, ...input });
    if (state.fail) throw state.fail;
  };
  return {
    deleteDocument: async (input) => {
      record("deleteDocument", input);
      return { value: null, etag: NEXT_ETAG };
    },
    deletedDocument: async (input) => {
      record("deletedDocument", input);
      return { value: item(input.documentId), etag: ETAG };
    },
    scanDeleted: async (input) => {
      record("scanDeleted", input);
      const start = input.position === null ? 0 : ids.indexOf(input.position);
      const slice = ids.slice(
        start + (input.position === null ? 0 : 1),
        start + (input.position === null ? 0 : 1) + input.limit,
      );
      const last = slice.at(-1);
      const exhausted = last === undefined || last === ids.at(-1);
      return {
        items: slice.map(item),
        nextPosition: exhausted ? null : last,
        exhausted,
        ...(state.omitEpoch ? {} : { policyVersion: String(state.epoch) }),
      };
    },
    restoreDeleted: async (input) => {
      record("restoreDeleted", input);
      return { value: { id: input.documentId, restored: true }, etag: ETAG };
    },
    // GitHub #16: the folders in the Trash.
    deletedFolder: async (input) => {
      record("deletedFolder", input);
      return { value: { id: input.folderId, name: "Gone" }, etag: ETAG };
    },
    scanDeletedFolders: async (input) => {
      record("scanDeletedFolders", input);
      return {
        items: [{ id: folderId, name: "Gone" }],
        nextPosition: null,
        exhausted: true,
        policyVersion: String(state.epoch),
      };
    },
    restoreDeletedFolder: async (input) => {
      record("restoreDeletedFolder", input);
      return { value: { id: input.folderId, restored: true }, etag: ETAG };
    },
  };
}

function deletions(state) {
  return deletionAdapter({
    deletionServices: fakeDeletionServices(state),
    pagination: createCursorPagination(createCursorCodec({ keys })),
    tenantId,
  });
}

/**
 * Serves the real managed server (createManagedServer with the mounted route
 * table from routes/index.mjs) over fake dependencies, so path checks, body
 * limits, the no-body refusal, the 401 fallback and publicError mapping are
 * exactly the production dispatch.
 */
async function running(t, { state, adapter = true, identity = true } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-deletion-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const logs = [];
  const deps = {
    ...(identity ? { identity: fakeIdentity(state) } : {}),
    ...(adapter ? { deletions: deletions(state) } : {}),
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

const unsafe = (extra = {}) => ({
  Cookie: cookie(),
  Origin: ORIGIN,
  "X-CSRF-Token": CSRF,
  ...extra,
});

function remove(port, documentId = id, extra = {}, path) {
  return call(port, path ?? `/api/v1/documents/${documentId}`, {
    method: "DELETE",
    headers: unsafe({ "If-Match": ETAG, ...extra }),
  });
}

function restore(port, documentId = id, extra = {}, body = "{}") {
  return call(port, `/api/v1/documents/${documentId}/restore-deleted`, {
    method: "POST",
    headers: unsafe({
      "If-Match": ETAG,
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
      ...extra,
    }),
    body,
  });
}

const read = (port, path, headers = { Cookie: cookie() }) =>
  call(port, path, { headers });

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers.etag, undefined);
}

test("deletion fragment compiles with the document, folder and read routes", () => {
  const match = compileRoutes([folderRoutes, documentRoutes, deletionRoutes]);
  const path = `/api/v1/documents/${id}`;
  assert.equal(match(path, "DELETE").name, "documents-delete");
  assert.equal(match(path, "DELETE").maxBodyBytes, undefined);
  assert.equal(match(path, "GET").name, "documents-get");
  assert.equal(
    match(`${path}/restore-deleted`, "POST").name,
    "documents-restore-deleted",
  );
  assert.equal(
    match(`${path}/restore-deleted`, "POST").maxBodyBytes,
    RESTORE_BODY_BYTES,
  );
  assert.equal(match(`${path}/revisions`, "POST").name, "revisions-create");
  assert.equal(
    match("/api/v1/deleted-documents", "GET").name,
    "deleted-documents-list",
  );
  assert.equal(
    match(`/api/v1/deleted-documents/${id}`, "GET").name,
    "deleted-documents-get",
  );
  // GitHub #16: the folders in the Trash.
  assert.equal(
    match("/api/v1/deleted-folders", "GET").name,
    "deleted-folders-list",
  );
  assert.equal(
    match(`/api/v1/deleted-folders/${folderId}`, "GET").name,
    "deleted-folders-get",
  );
  assert.equal(
    match(`/api/v1/folders/${folderId}/restore-deleted`, "POST").name,
    "folders-restore-deleted",
  );
  assert.equal(
    match(`/api/v1/folders/${folderId}/restore-deleted`, "POST").maxBodyBytes,
    RESTORE_BODY_BYTES,
  );
  assert.equal(
    match(`/api/v1/deleted-folders/${folderId}`, "DELETE"),
    undefined,
  );
  // Only the declared methods exist: no undelete by GET or delete by POST.
  assert.equal(match(`${path}/restore-deleted`, "GET"), undefined);
  assert.equal(match("/api/v1/deleted-documents", "DELETE"), undefined);
  assert.equal(match(`/api/v1/deleted-documents/${id}`, "DELETE"), undefined);
  assert.equal(match("/api/v1/documents", "DELETE"), undefined);
  assert.ok(Object.isFrozen(deletionRoutes));
  assert.throws(
    () => compileRoutes([deletionRoutes, deletionRoutes]),
    /Duplicate managed route name|Ambiguous/,
  );
});

test("deletion adapter refuses an incomplete configuration", () => {
  const state = newState();
  const complete = {
    deletionServices: fakeDeletionServices(state),
    pagination: createCursorPagination(createCursorCodec({ keys })),
    tenantId,
  };
  for (const key of Object.keys(complete))
    assert.throws(
      () => deletionAdapter({ ...complete, [key]: undefined }),
      /Invalid managed deletion adapter configuration/,
    );
  assert.throws(
    () =>
      deletionAdapter({
        ...complete,
        deletionServices: { deleteDocument: () => {} },
      }),
    /Invalid managed deletion adapter configuration/,
  );
  assert.ok(Object.isFrozen(deletionAdapter(complete)));
});

test("soft delete: CSRF, If-Match and 204 with the new aggregate ETag", async (t) => {
  const state = newState();
  const { port, logs } = await running(t, { state });

  const anonymous = await call(port, `/api/v1/documents/${id}`, {
    method: "DELETE",
    headers: { Origin: ORIGIN, "X-CSRF-Token": CSRF, "If-Match": ETAG },
  });
  assertError(anonymous, 401, "authentication-required");
  assert.equal(state.csrfChecks + state.authenticated, 0);

  assertError(
    await remove(port, id, { Origin: "https://evil.example" }),
    403,
    "csrf-invalid",
  );
  assertError(
    await remove(port, id, { "X-CSRF-Token": OTHER_CSRF }),
    403,
    "csrf-invalid",
  );
  const noOrigin = await call(port, `/api/v1/documents/${id}`, {
    method: "DELETE",
    headers: { Cookie: cookie(), "X-CSRF-Token": CSRF, "If-Match": ETAG },
  });
  assertError(noOrigin, 403, "csrf-invalid");
  assert.equal(state.authenticated, 0, "CSRF refusal precedes identity");

  assertError(await remove(port, "not-a-uuid"), 400, "invalid-request");
  assertError(await remove(port, id.toUpperCase()), 400, "invalid-request");
  assertError(
    await remove(port, id, {}, `/api/v1/documents/${id}?permanent=true`),
    400,
    "invalid-request",
  );
  assertError(
    await remove(port, id, { "Idempotency-Key": randomUUID() }),
    400,
    "invalid-request",
  );
  const missing = await call(port, `/api/v1/documents/${id}`, {
    method: "DELETE",
    headers: unsafe(),
  });
  assertError(missing, 428, "precondition-required");
  const withBody = await call(port, `/api/v1/documents/${id}`, {
    method: "DELETE",
    headers: unsafe({
      "If-Match": ETAG,
      "Content-Type": "application/json",
      "Content-Length": 2,
    }),
    body: "{}",
  });
  assertError(withBody, 400, "body-not-supported");
  assert.equal(state.calls.length, 0, "no refusal reached the service");

  const deleted = await remove(port);
  assert.equal(deleted.status, 204, deleted.body);
  assert.equal(deleted.body, "");
  assert.equal(deleted.headers.etag, NEXT_ETAG);
  assert.equal(deleted.headers["cache-control"], "no-store");
  assert.ok(deleted.headers["x-request-id"]);
  assert.equal(state.calls.length, 1);
  const [sent] = state.calls;
  assert.equal(sent.name, "deleteDocument");
  assert.equal(sent.documentId, id);
  assert.equal(sent.ifMatch, ETAG);
  assert.equal(sent.actor, actor);
  assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
  assert.notEqual(sent.requestId, deleted.headers["x-request-id"]);
  assert.deepEqual(
    logs.filter((entry) => entry.event === "command-audited"),
    [
      {
        event: "command-audited",
        requestId: deleted.headers["x-request-id"],
        auditRequestId: sent.requestId,
      },
    ],
  );
});

test("soft delete maps service refusals without leaking existence", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const [fail, status, code] of [
    [new StoreError("precondition-failed"), 412, "precondition-failed"],
    [new StoreError("precondition-required"), 428, "precondition-required"],
    [new StoreError("not-found"), 404, "not-found"],
    [new StoreError("document-in-use"), 409, "conflict"],
    [new StoreError("conflict"), 409, "conflict"],
    [new StoreError("invalid-input"), 400, "invalid-request"],
    [new StoreError("unavailable"), 503, "service-unavailable"],
    [new IdentityError("identity-unavailable"), 503, "service-unavailable"],
    // G-REVOCATION grace refusal: its own retryable code, cookies kept.
    [new IdentityError("session-read-only"), 503, "session-read-only"],
    [new Error("database detail"), 503, "service-unavailable"],
  ]) {
    state.fail = fail;
    const response = await remove(port);
    assertError(response, status, code);
    assert.equal(response.headers["set-cookie"], undefined);
    assert.doesNotMatch(response.body, /database detail/);
  }
  state.fail = new StoreError("authentication-required");
  const denied = await remove(port);
  assertError(denied, 401, "authentication-required");
  assert.ok(denied.headers["set-cookie"], "a definitive denial clears it");
});

test("a document a published version came from: the refusal says so, in the same error shape", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  state.fail = new StoreError("document-in-use");
  const refused = await remove(port);
  assertError(refused, 409, "conflict");
  const body = JSON.parse(refused.body);
  assert.deepEqual(Object.keys(body).sort(), ["code", "error", "requestId"]);
  assert.equal(
    body.error,
    "A published version came from this document, so it stays.",
  );
  // Every other conflict can change on a reload, and stays the plain one.
  state.fail = new StoreError("conflict");
  assert.equal(
    JSON.parse((await remove(port)).body).error,
    "Request conflicts with current state.",
  );
});

test("restore: exact JSON body, If-Match, CSRF and 200 Document with ETag", async (t) => {
  const state = newState();
  const { port, logs } = await running(t, { state });

  assertError(
    await restore(port, id, { Cookie: "" }),
    401,
    "authentication-required",
  );
  assertError(
    await restore(port, id, { Origin: "https://evil.example" }),
    403,
    "csrf-invalid",
  );
  assertError(
    await restore(port, id, { "X-CSRF-Token": OTHER_CSRF }),
    403,
    "csrf-invalid",
  );
  assertError(await restore(port, "nope"), 400, "invalid-request");
  assertError(
    await restore(port, id, { "Content-Type": "text/plain" }),
    400,
    "invalid-request",
  );
  assertError(await restore(port, id, {}, "[]"), 400, "invalid-request");
  assertError(await restore(port, id, {}, "{"), 400, "invalid-request");
  assertError(
    await restore(port, id, {}, " ".repeat(RESTORE_BODY_BYTES + 1)),
    413,
    "request-too-large",
  );
  const noPrecondition = await call(
    port,
    `/api/v1/documents/${id}/restore-deleted`,
    {
      method: "POST",
      headers: unsafe({
        "Content-Type": "application/json",
        "Content-Length": 2,
      }),
      body: "{}",
    },
  );
  assertError(noPrecondition, 428, "precondition-required");
  assert.equal(state.calls.length, 0);

  const restored = await restore(port);
  assert.equal(restored.status, 200, restored.body);
  assert.deepEqual(restored.json, { id, restored: true });
  assert.equal(restored.headers.etag, ETAG);
  assert.equal(restored.headers["cache-control"], "no-store");
  const [sent] = state.calls;
  assert.equal(sent.name, "restoreDeleted");
  assert.deepEqual(sent.input, {});
  assert.equal(sent.ifMatch, ETAG);
  assert.equal(sent.documentId, id);
  assert.notEqual(sent.requestId, restored.headers["x-request-id"]);
  assert.equal(
    logs.filter((entry) => entry.event === "command-audited").length,
    1,
  );

  // The strict `{}` model is the service's: any other member is its 400.
  state.fail = new StoreError("invalid-input");
  assertError(
    await restore(port, id, {}, JSON.stringify({ folderId })),
    400,
    "invalid-request",
  );
  for (const [code, status, publicCode] of [
    ["precondition-failed", 412, "precondition-failed"],
    ["conflict", 409, "conflict"],
    ["not-found", 404, "not-found"],
  ]) {
    state.fail = new StoreError(code);
    assertError(await restore(port), status, publicCode);
  }
  state.fail = new IdentityError("identity-unavailable");
  assertError(await restore(port), 503, "service-unavailable");
});

test("deleted detail: session, UUID, query and 404 parity", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const path = `/api/v1/deleted-documents/${id}`;
  assertError(await read(port, path, {}), 401, "authentication-required");
  assertError(
    await read(port, path, { Cookie: cookie("X".repeat(43)) }),
    401,
    "authentication-required",
  );
  assertError(
    await read(port, "/api/v1/deleted-documents/nope"),
    400,
    "invalid-request",
  );
  assertError(await read(port, `${path}?x=1`), 400, "invalid-request");
  assert.equal(state.calls.length, 0);

  const found = await read(port, path);
  assert.equal(found.status, 200, found.body);
  assert.deepEqual(found.json, item(id));
  assert.equal(found.headers.etag, ETAG);
  assert.equal(found.headers["cache-control"], "no-store");

  state.fail = new StoreError("not-found");
  const missing = await read(port, path);
  assertError(missing, 404, "not-found");
  const unknown = await read(port, `/api/v1/deleted-documents/${randomUUID()}`);
  assertError(unknown, 404, "not-found");
  assert.equal(missing.json.error, unknown.json.error);
});

test("deleted list: sealed cursors bound to filter and policy epoch", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const first = await read(port, "/api/v1/deleted-documents?limit=2");
  assert.equal(first.status, 200, first.body);
  assert.deepEqual(Object.keys(first.json), ["items", "nextCursor"]);
  assert.deepEqual(
    first.json.items.map((entry) => entry.id),
    ids.slice(0, 2),
  );
  assert.equal(typeof first.json.nextCursor, "string");
  assert.equal(first.headers.etag, undefined);
  assert.deepEqual(state.calls[0].filters, {});
  assert.equal(state.calls[0].position, null);
  assert.equal(state.calls[0].limit, 2);
  assert.doesNotMatch(first.json.nextCursor, new RegExp(ids[1]));

  const second = await read(
    port,
    `/api/v1/deleted-documents?limit=2&cursor=${encodeURIComponent(first.json.nextCursor)}`,
  );
  assert.equal(second.status, 200, second.body);
  assert.deepEqual(
    second.json.items.map((entry) => entry.id),
    ids.slice(2, 4),
  );
  assert.equal(second.json.nextCursor, null);
  assert.equal(state.calls[1].position, ids[1]);

  // A cursor is bound to its filter: reusing it under a folder is refused.
  const rebound = await read(
    port,
    `/api/v1/deleted-documents?limit=2&folderId=${folderId}&cursor=${encodeURIComponent(first.json.nextCursor)}`,
  );
  assertError(rebound, 400, "invalid-cursor");
  const filtered = await read(
    port,
    `/api/v1/deleted-documents?folderId=${folderId}`,
  );
  assert.equal(filtered.status, 200, filtered.body);
  assert.deepEqual(state.calls.at(-1).filters, { folderId });

  for (const query of [
    "folderId=nope",
    "limit=0",
    "limit=101",
    "cursor=",
    "includeDeleted=true",
    `folderId=${folderId}&folderId=${folderId}`,
  ])
    assertError(
      await read(port, `/api/v1/deleted-documents?${query}`),
      400,
      "invalid-request",
    );
  assertError(
    await read(port, "/api/v1/deleted-documents?cursor=garbage"),
    400,
    "invalid-cursor",
  );

  // A policy change between pages invalidates the cursor.
  state.epoch++;
  assertError(
    await read(
      port,
      `/api/v1/deleted-documents?limit=2&cursor=${encodeURIComponent(first.json.nextCursor)}`,
    ),
    400,
    "invalid-cursor",
  );
});

test("deleted list: a page without the evaluated policy epoch fails closed", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  state.omitEpoch = true;
  assertError(
    await read(port, "/api/v1/deleted-documents"),
    503,
    "service-unavailable",
  );
  state.omitEpoch = false;
  assert.equal((await read(port, "/api/v1/deleted-documents")).status, 200);
});

test("missing adapter or identity fails closed after the cookie check", async (t) => {
  const state = newState();
  const { port } = await running(t, { state, adapter: false });
  assertError(
    await read(port, "/api/v1/deleted-documents", {}),
    401,
    "authentication-required",
  );
  for (const response of [
    await read(port, "/api/v1/deleted-documents"),
    await read(port, `/api/v1/deleted-documents/${id}`),
    await remove(port),
    await restore(port),
  ])
    assertError(response, 503, "service-unavailable");
  assert.equal(state.csrfChecks, 0);
  const bare = await running(t, { state, identity: false });
  assertError(await remove(bare.port), 503, "service-unavailable");
  assertError(
    await read(bare.port, "/api/v1/deleted-documents"),
    503,
    "service-unavailable",
  );
});

test("GitHub #16: folders in the Trash: list, detail and restore with a blocking message", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });

  assertError(
    await read(port, "/api/v1/deleted-folders", {}),
    401,
    "authentication-required",
  );
  const listed = await read(port, "/api/v1/deleted-folders?limit=5");
  assert.equal(listed.status, 200, listed.body);
  assert.deepEqual(listed.json, {
    items: [{ id: folderId, name: "Gone" }],
    nextCursor: null,
  });
  assert.equal(state.calls.at(-1).name, "scanDeletedFolders");
  assert.equal(state.calls.at(-1).limit, 5);
  assertError(
    await read(port, "/api/v1/deleted-folders?folderId=x"),
    400,
    "invalid-request",
  );

  const one = await read(port, `/api/v1/deleted-folders/${folderId}`);
  assert.equal(one.status, 200, one.body);
  assert.equal(one.headers.etag, ETAG);
  assert.equal(state.calls.at(-1).folderId, folderId);
  assertError(
    await read(port, "/api/v1/deleted-folders/nope"),
    400,
    "invalid-request",
  );

  const path = `/api/v1/folders/${folderId}/restore-deleted`;
  const post = (extra = {}, body = "{}") =>
    call(port, path, {
      method: "POST",
      headers: unsafe({
        "If-Match": ETAG,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
        ...extra,
      }),
      body,
    });
  assertError(
    await post({ Origin: "https://evil.example" }),
    403,
    "csrf-invalid",
  );
  const calls = state.calls.length;
  const noPrecondition = await call(port, path, {
    method: "POST",
    headers: unsafe({
      "Content-Type": "application/json",
      "Content-Length": 2,
    }),
    body: "{}",
  });
  assertError(noPrecondition, 428, "precondition-required");
  assert.equal(state.calls.length, calls);
  const restored = await post();
  assert.equal(restored.status, 200, restored.body);
  assert.deepEqual(restored.json, { id: folderId, restored: true });
  assert.equal(restored.headers.etag, ETAG);
  const sent = state.calls.at(-1);
  assert.equal(sent.name, "restoreDeletedFolder");
  assert.deepEqual(sent.input, {});
  assert.equal(sent.ifMatch, ETAG);

  // A folder inside that is not the caller's: 409 with a message that only
  // counts it.
  state.fail = Object.assign(new StoreError("folder-blocked"), {
    blockers: {
      name: "Gone",
      restoring: true,
      folders: [],
      hiddenFolders: 2,
      documents: [],
      privateDocuments: 0,
      tooLarge: false,
    },
  });
  const blocked = await post();
  assertError(blocked, 409, "conflict");
  assert.equal(
    blocked.json.error,
    "Atlas can't restore “Gone”: 2 folders inside it are not yours to restore.",
  );
  // The folder it was in is in the Trash too, or no longer the caller's to
  // add folders to: 409 saying so.
  for (const [blockers, message] of [
    [
      { parentInTrash: true },
      "Atlas can't restore “Gone”: the folder it was in is in the Trash too. Restore that folder first.",
    ],
    [
      { parentDenied: true },
      "Atlas can't restore “Gone”: you can no longer add folders to the folder it was in. Ask an owner of that folder to restore it.",
    ],
    [
      { unrestorable: ["Plan"] },
      "Atlas can't restore “Gone”: the document “Plan” uses something that is gone or no longer open to you or to its readers.",
    ],
  ]) {
    state.fail = Object.assign(new StoreError("folder-blocked"), {
      blockers: { name: "Gone", restoring: true, ...blockers },
    });
    const refused = await post();
    assertError(refused, 409, "conflict");
    assert.equal(refused.json.error, message);
  }
  for (const [code, status] of [
    ["precondition-failed", 412],
    ["not-found", 404],
    ["catalog-slot-taken", 409],
  ]) {
    state.fail = new StoreError(code);
    assert.equal((await post()).status, status, code);
  }
});

test("a folder refusal quotes a legacy over-long title shortened (DG-525)", () => {
  const long = "T".repeat(600),
    shown = `${"T".repeat(511)}…`;
  // Moving to the Trash: a document the caller can't delete, and one still
  // used elsewhere.
  const trash = folderBlockedMessage({
    name: "Box",
    documents: [
      { title: long, inUse: false },
      { title: long, inUse: true },
    ],
  });
  assert.ok(!trash.includes(long), "the full title is never quoted");
  assert.equal(
    trash,
    `Atlas can't move “Box” to the Trash: you can't delete the document “${shown}”; “${shown}” is still used by a published document elsewhere.`,
  );
  // Restoring: a document that uses something gone.
  const restore = folderBlockedMessage({
    name: "Box",
    restoring: true,
    unrestorable: [long],
  });
  assert.equal(
    restore,
    `Atlas can't restore “Box”: the document “${shown}” uses something that is gone or no longer open to you or to its readers.`,
  );
});
