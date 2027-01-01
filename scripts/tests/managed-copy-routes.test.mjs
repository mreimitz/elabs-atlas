import assert from "node:assert/strict";
import { once } from "node:events";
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
import { folderRoutes } from "../../server/managed/routes/folders.mjs";
import { documentRoutes } from "../../server/managed/routes/documents.mjs";
import {
  COPY_BODY_BYTES,
  copyAdapter,
  DESIGN_IMPORT_BODY_BYTES,
  copyError,
  copyRoutes,
  designDraftRoutes,
  designImportError,
} from "../../server/managed/routes/copies.mjs";
import {
  ConvertError,
  convertSetupError,
} from "../../server/managed/convert-service-client.mjs";
import {
  createContentServices,
  IMPORT_CHECKS_RULE,
} from "../../server/managed/content-services.mjs";
import {
  extractImport,
  MAX_IMPORT_FILE_BYTES,
} from "../../server/managed/design-import.mjs";
import { IMPORT_UNCONFIRMED_RULE } from "../../server/managed/review-services.mjs";
import { API_KEY_CREDENTIAL } from "../../server/managed/service-context.mjs";
import {
  approvalError,
  withRule,
  writeError,
} from "../../server/managed/routes/domain.mjs";
import { managedRoute } from "../../server/managed/routes/index.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const CSRF = "C".repeat(43);
const ETAG = `"${"e".repeat(43)}"`;
const id = randomUUID();
const sourcePublicationId = randomUUID();
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });
const COPY = Object.freeze({
  id,
  documentId: id,
  authorId: actor.id,
  lineage: {
    sourceDocumentId: randomUUID(),
    sourcePublicationId,
    sourceRevisionId: randomUUID(),
  },
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function newState() {
  return { calls: [], events: [], fail: null };
}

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

// The real adapter over a fake content service, so the adapter's exact
// argument shape is part of every request below.
function fakeCopies(state) {
  return copyAdapter({
    contentServices: {
      copy: async (args) => {
        state.events.push("copy");
        state.calls.push(args);
        if (state.fail) throw state.fail;
        return { value: COPY, etag: ETAG };
      },
    },
  });
}

/**
 * Serves only the copy fragment with the same dispatch rules as app.mjs:
 * request ID and security headers, the declared Content-Length limit, the
 * body-not-supported refusal, and public error mapping. The real route table
 * (routes/index.mjs) mounts the same fragment; the PostgreSQL suites run it
 * through createManagedServer.
 */
async function running(t, dependencies) {
  const match = compileRoutes([copyRoutes, designDraftRoutes]);
  const logs = [];
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    if (path === null) return fail(400, "invalid-request", "Invalid target.");
    const route = match(path, req.method);
    if (!route) return fail(401, "authentication-required", "Auth.");
    const length = req.headers["content-length"];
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
    } finally {
      server.emit("handled");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: server.address().port, logs, server };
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
    if (Array.isArray(body)) {
      for (const chunk of body) req.write(chunk);
      req.end();
    } else req.end(body);
  });
}

/** A valid copy request; `headers` replaces or (undefined) drops headers. */
function post(
  port,
  { headers = {}, body = JSON.stringify({ sourcePublicationId }), path } = {},
) {
  const base = {
    Cookie: `__Host-atlas_session=${SESSION}`,
    Origin: ORIGIN,
    "X-CSRF-Token": CSRF,
    "Content-Type": "application/json",
  };
  for (const [key, value] of Object.entries(headers))
    if (value === undefined) delete base[key];
    else base[key] = value;
  return call(port, path ?? "/api/v1/copies", {
    headers: { ...base, "Content-Length": Buffer.byteLength(body) },
    body,
  });
}

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers.etag, undefined);
}

test("the copy fragment is one frozen POST /api/v1/copies route with the document body limit", () => {
  assert.ok(Object.isFrozen(copyRoutes));
  assert.equal(copyRoutes.length, 1);
  const [route] = copyRoutes;
  assert.ok(Object.isFrozen(route));
  assert.deepEqual(
    {
      name: route.name,
      method: route.method,
      path: route.path,
      maxBodyBytes: route.maxBodyBytes,
    },
    {
      name: "copies-create",
      method: "POST",
      path: "/api/v1/copies",
      maxBodyBytes: 16 * 1024,
    },
  );
  assert.equal(COPY_BODY_BYTES, 16 * 1024);
  // Compiles beside the mounted fragments without ambiguity.
  const match = compileRoutes([folderRoutes, documentRoutes, copyRoutes]);
  assert.equal(match("/api/v1/copies", "POST").name, "copies-create");
  assert.equal(match("/api/v1/copies", "GET"), undefined);
  assert.equal(match("/api/v1/copies/x", "POST"), undefined);
  assert.equal(match("/api/v1/Copies", "POST"), undefined);
  // DG-109: the managed server's own route table mounts exactly this route.
  const mounted = managedRoute("/api/v1/copies", "POST");
  assert.equal(mounted.name, "copies-create");
  assert.equal(mounted.maxBodyBytes, COPY_BODY_BYTES);
  for (const method of ["GET", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])
    assert.equal(managedRoute("/api/v1/copies", method), undefined, method);
  assert.equal(managedRoute("/api/v1/copies/", "POST"), undefined);
});

test("a valid copy request is 201 Copy, no-store, without ETag, audited under a server request ID", async (t) => {
  const state = newState();
  const { port, logs } = await running(t, {
    identity: fakeIdentity(state),
    copies: fakeCopies(state),
  });
  const body = { sourcePublicationId, title: "My version" };
  const response = await post(port, {
    body: JSON.stringify(body),
    headers: { "X-Request-Id": "client-copy-request" },
  });
  assert.equal(response.status, 201, response.body);
  assert.deepEqual(response.json, COPY);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers["x-request-id"], "client-copy-request");
  // The contract declares no response ETag for createPrivateCopy.
  assert.equal(response.headers.etag, undefined);
  assert.deepEqual(state.events, ["csrf", "authenticate", "copy"]);
  assert.equal(state.calls.length, 1);
  const [args] = state.calls;
  assert.deepEqual(Object.keys(args).sort(), ["actor", "input", "requestId"]);
  assert.equal(args.actor, actor);
  assert.deepEqual(args.input, body);
  assert.match(args.requestId, UUID);
  assert.notEqual(args.requestId, "client-copy-request");
  assert.deepEqual(logs, [
    {
      event: "command-audited",
      requestId: "client-copy-request",
      auditRequestId: args.requestId,
    },
  ]);
});

test("session, adapter and CSRF refusals happen before the service", async (t) => {
  const state = newState();
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    copies: fakeCopies(state),
  });
  const anonymous = await post(port, { headers: { Cookie: undefined } });
  assertError(anonymous, 401, "authentication-required");
  assert.deepEqual(state.events, []);
  for (const headers of [
    { Origin: "https://evil.example" },
    { Origin: undefined },
    { "X-CSRF-Token": "D".repeat(43) },
    { "X-CSRF-Token": undefined },
  ])
    assertError(await post(port, { headers }), 403, "csrf-invalid");
  const unknown = await post(port, {
    headers: { Cookie: `__Host-atlas_session=${"O".repeat(43)}` },
  });
  assertError(unknown, 401, "authentication-required");
  assert.match(unknown.headers["set-cookie"].join(";"), /atlas_session=;/);
  assert.equal(state.calls.length, 0);

  // Without the copy adapter the route is unavailable, even when the shared
  // write adapter is present: it never falls back to another service.
  const bare = newState();
  const { port: barePort } = await running(t, {
    identity: fakeIdentity(bare),
    writes: { createCopy: async () => assert.fail("writes used") },
  });
  assertError(await post(barePort), 503, "service-unavailable");
  assert.deepEqual(bare.events, []);
});

test("request-shape refusals are 400 and never reach the service", async (t) => {
  const state = newState();
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    copies: fakeCopies(state),
  });
  const cases = [
    { path: "/api/v1/copies?title=x" },
    { headers: { "If-Match": ETAG } },
    { headers: { "Idempotency-Key": "k".repeat(32) } },
    { headers: { "Content-Type": "text/plain" } },
    { headers: { "Content-Type": "application/x-www-form-urlencoded" } },
    { headers: { "Content-Type": undefined } },
    { body: '{"sourcePublicationId":' },
    { body: "[]" },
    { body: "null" },
    { body: "﻿{}" },
  ];
  for (const options of cases)
    assertError(await post(port, options), 400, "invalid-request");
  assert.equal(state.calls.length, 0);
});

test("oversized bodies are 413 by Content-Length and while streaming; the limit itself is accepted", async (t) => {
  const state = newState();
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    copies: fakeCopies(state),
  });
  assertError(
    await call(port, "/api/v1/copies", {
      headers: {
        Cookie: `__Host-atlas_session=${SESSION}`,
        Origin: ORIGIN,
        "X-CSRF-Token": CSRF,
        "Content-Type": "application/json",
        "Content-Length": String(COPY_BODY_BYTES + 1),
      },
    }),
    413,
    "request-too-large",
  );
  // Chunked: no Content-Length, so only the streaming reader can count it.
  const chunk = Buffer.alloc(8 * 1024, 0x20);
  const streamed = await call(port, "/api/v1/copies", {
    headers: {
      Cookie: `__Host-atlas_session=${SESSION}`,
      Origin: ORIGIN,
      "X-CSRF-Token": CSRF,
      "Content-Type": "application/json",
    },
    body: [chunk, chunk, Buffer.from("{}")],
  });
  assertError(streamed, 413, "request-too-large");
  assert.equal(state.calls.length, 0);

  // A body of exactly 16 KiB is read; so is the largest legal CreateCopy
  // (a 512-character title with every character JSON-escaped).
  const exact = JSON.stringify({ sourcePublicationId });
  const padded = exact + " ".repeat(COPY_BODY_BYTES - exact.length);
  assert.equal(Buffer.byteLength(padded), COPY_BODY_BYTES);
  assert.equal((await post(port, { body: padded })).status, 201);
  const escapedTitle = "\\u00e9".repeat(512);
  const escaped = `{"sourcePublicationId":"${sourcePublicationId}","title":"${escapedTitle}"}`;
  assert.ok(Buffer.byteLength(escaped) < COPY_BODY_BYTES / 4);
  assert.equal((await post(port, { body: escaped })).status, 201);
  assert.equal(state.calls.length, 2);
  assert.equal(state.calls[1].input.title, "é".repeat(512));
});

test("service failures map to the contract's declared statuses", async (t) => {
  const state = newState();
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    copies: fakeCopies(state),
  });
  const cases = [
    [new StoreError("not-found"), 404, "not-found"],
    [new StoreError("invalid-input"), 400, "invalid-request"],
    [new StoreError("precondition-failed"), 409, "conflict"],
    [new StoreError("precondition-required"), 409, "conflict"],
    [new StoreError("conflict"), 409, "conflict"],
    [new StoreError("content-too-large"), 413, "request-too-large"],
    [new StoreError("invalid-content"), 422, "validation-failed"],
    [new StoreError("capacity-exceeded"), 429, "capacity-exceeded"],
    [new StoreError("unavailable"), 503, "service-unavailable"],
    [new Error("boom"), 503, "service-unavailable"],
    [new StoreError("authentication-required"), 401, "authentication-required"],
  ];
  const declared = new Set([400, 401, 403, 404, 409, 413, 422, 429, 500, 503]);
  for (const [error, status, code] of cases) {
    state.fail = error;
    const response = await post(port);
    assertError(response, status, code);
    assert.ok(declared.has(status));
    if (status === 401)
      assert.match(response.headers["set-cookie"].join(";"), /atlas_session=;/);
    else assert.equal(response.headers["set-cookie"], undefined);
  }
});

test("a missing and an unreadable source publication answer identically", async (t) => {
  const state = newState();
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    copies: fakeCopies(state),
  });
  state.fail = new StoreError("not-found");
  const a = await post(port, { headers: { "X-Request-Id": "same" } });
  const b = await post(port, {
    headers: { "X-Request-Id": "same" },
    body: JSON.stringify({ sourcePublicationId: randomUUID() }),
  });
  assert.equal(a.status, 404);
  assert.equal(a.body, b.body);
});

test("copyError keeps write mapping and moves only precondition codes to 409", () => {
  assert.equal(
    publicError(copyError(new StoreError("precondition-failed"))).status,
    409,
  );
  assert.equal(publicError(copyError(new StoreError("not-found"))).status, 404);
  assert.equal(
    publicError(copyError(new StoreError("document-in-use"))).status,
    409,
  );
});

test("copyAdapter delegates actor, input and requestId, and maps a body destination", async () => {
  assert.throws(() => copyAdapter({}), /requires content services/);
  assert.throws(() => copyAdapter({ contentServices: {} }));
  const seen = [];
  const adapter = copyAdapter({
    contentServices: {
      copy: async (args) => {
        seen.push(args);
        return { value: COPY, etag: ETAG };
      },
    },
  });
  assert.ok(Object.isFrozen(adapter));
  assert.deepEqual(Object.keys(adapter), ["createCopy"]);
  // Absent field: exactly actor, input and requestId (the Personal root).
  const input = { sourcePublicationId };
  assert.deepEqual(
    await adapter.createCopy({ actor, input, requestId: id, extra: 1 }),
    { value: COPY, etag: ETAG },
  );
  assert.deepEqual(seen, [{ actor, input, requestId: id }]);
  // Present field: the same value becomes the service's destination, and the
  // body is passed on unchanged for the service's strict validation.
  const destinationFolderId = randomUUID();
  const placed = { sourcePublicationId, destinationFolderId };
  await adapter.createCopy({ actor, input: placed, requestId: id });
  assert.deepEqual(seen[1], {
    actor,
    input: placed,
    requestId: id,
    destinationFolderId,
  });
  assert.equal(seen[1].input, placed);
  // A malformed destination is passed through for the service to refuse.
  await adapter.createCopy({
    actor,
    input: { sourcePublicationId, destinationFolderId: null },
    requestId: id,
  });
  assert.equal(seen[2].destinationFolderId, null);
  // Bodies that are not JSON objects carry no destination.
  for (const body of [null, [], "x", 1, true])
    await adapter.createCopy({ actor, input: body, requestId: id });
  for (const args of seen.slice(3))
    assert.deepEqual(Object.keys(args), ["actor", "input", "requestId"]);
  // An inherited property is not a body field.
  await adapter.createCopy({
    actor,
    input: Object.create({ destinationFolderId }),
    requestId: id,
  });
  assert.equal(Object.hasOwn(seen.at(-1), "destinationFolderId"), false);
});

test("the route passes a body destination to the service; absent, none", async (t) => {
  const state = newState();
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    copies: fakeCopies(state),
  });
  const destinationFolderId = randomUUID();
  const placed = await post(port, {
    body: JSON.stringify({ sourcePublicationId, destinationFolderId }),
  });
  assert.equal(placed.status, 201, placed.body);
  assert.equal(state.calls[0].destinationFolderId, destinationFolderId);
  assert.deepEqual(state.calls[0].input, {
    sourcePublicationId,
    destinationFolderId,
  });
  const root = await post(port);
  assert.equal(root.status, 201, root.body);
  assert.equal(Object.hasOwn(state.calls[1], "destinationFolderId"), false);
  // A refused destination (another person's folder, a team folder) is the
  // service's not-found: one 404 like an unreadable source.
  state.fail = new StoreError("not-found");
  assertError(
    await post(port, {
      body: JSON.stringify({ sourcePublicationId, destinationFolderId }),
    }),
    404,
    "not-found",
  );
});

test("the copy service refuses a body destination it was not given, before any I/O", async () => {
  const services = createContentServices({
    store: {
      read() {
        throw Error("unexpected I/O");
      },
      transaction() {
        throw Error("unexpected I/O");
      },
    },
    tenantId: randomUUID(),
  });
  const destinationFolderId = randomUUID();
  const refused = (args) =>
    assert.rejects(
      services.copy({ actor, requestId: randomUUID(), ...args }),
      (error) => error instanceof StoreError && error.code === "invalid-input",
    );
  // In the body only (never silently replaced by the Personal root).
  await refused({ input: { sourcePublicationId, destinationFolderId } });
  // A mismatch between the body and the destination argument.
  await refused({
    input: { sourcePublicationId, destinationFolderId },
    destinationFolderId: randomUUID(),
  });
  // Malformed destinations fail the strict CreateCopy model.
  for (const bad of [null, "", "not-a-uuid", 7, [destinationFolderId]])
    await refused({
      input: { sourcePublicationId, destinationFolderId: bad },
      destinationFolderId: bad,
    });
});

test("G-PROTECTED-DETACH: the copy service refuses any detach field before touching the store", async () => {
  const services = createContentServices({
    store: {
      read() {
        throw Error("unexpected I/O");
      },
      transaction() {
        throw Error("unexpected I/O");
      },
    },
    tenantId: randomUUID(),
  });
  for (const extra of [
    { detach: true },
    { detachComponents: [randomUUID()] },
    { detachedComponentIds: [] },
    { protectedChange: true },
    { dependencySelections: [] },
    { components: [{ id: randomUUID(), mode: "detach" }] },
    { yaml: "diagram: '1'\n" },
    { ownerId: randomUUID() },
    { folderId: randomUUID() },
  ])
    await assert.rejects(
      services.copy({
        actor,
        input: { sourcePublicationId, ...extra },
        requestId: randomUUID(),
      }),
      (error) => error instanceof StoreError && error.code === "invalid-input",
    );
  // And the route surfaces that refusal as 400 invalid-request.
  assert.equal(
    publicError(copyError(new StoreError("invalid-input"))).code,
    "invalid-request",
  );
});

// DG-326: the design draft route, its own fragment over the same adapter.
function fakeDrafts(state) {
  return copyAdapter({
    contentServices: {
      copy: async () => assert.fail("a draft is not a copy"),
      designDraft: async (args) => {
        state.events.push("draft");
        state.calls.push(args);
        if (state.fail) throw state.fail;
        return { value: { documentId: "d" }, etag: ETAG };
      },
    },
  });
}
const DRAFTS = "/api/v1/design-drafts";

test("POST /api/v1/design-drafts is mounted with the copy body limit and no other method", () => {
  const mounted = managedRoute(DRAFTS, "POST");
  assert.equal(mounted.name, "design-drafts-create");
  assert.equal(mounted.maxBodyBytes, COPY_BODY_BYTES);
  for (const method of ["GET", "PUT", "PATCH", "DELETE"])
    assert.equal(managedRoute(DRAFTS, method), undefined, method);
});

test("a design draft is 201 through the draft service alone, without ETag", async (t) => {
  const state = newState();
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    copies: fakeDrafts(state),
  });
  const response = await post(port, { path: DRAFTS });
  assert.equal(response.status, 201, response.body);
  assert.deepEqual(response.json, { documentId: "d" });
  assert.equal(response.headers.etag, undefined);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(Object.keys(state.calls[0]).sort(), [
    "actor",
    "input",
    "requestId",
  ]);
});

test("a design draft refused by the service is the same 404, and a server without the service 503", async (t) => {
  const state = newState();
  state.fail = new StoreError("not-found");
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    copies: fakeDrafts(state),
  });
  assertError(await post(port, { path: DRAFTS }), 404, "not-found");
  const other = await running(t, {
    identity: fakeIdentity(newState()),
    copies: fakeCopies(newState()),
  });
  assertError(
    await post(other.port, { path: DRAFTS }),
    503,
    "service-unavailable",
  );
});

test("DG-327, DG-548: a new design's taken name is 409 conflict with the service's sentence", async (t) => {
  const sentence =
    "Another theme already uses the name acme. Choose another name.";
  for (const [fail, error] of [
    [Object.assign(new StoreError("theme-name-taken"), { sentence }), sentence],
    [new StoreError("theme-name-taken"), null],
    // DG-548: a story design, a theme package and a document design answer the same way.
    [new StoreError("design-name-taken"), null],
    [new StoreError("document-design-name-taken"), null],
  ]) {
    const state = newState();
    state.fail = fail;
    const { port } = await running(t, {
      identity: fakeIdentity(state),
      copies: fakeDrafts(state),
    });
    const response = await post(port, { path: DRAFTS });
    assertError(response, 409, "conflict");
    if (error) assert.equal(response.json.error, error);
    else assert.match(response.json.error, /already uses/);
  }
});

// DG-609: the import and the confirm of its "check this" marks, over the real adapter.
const IMPORTS = "/api/v1/design-systems/imports";
const confirmPath = (documentId) =>
  `/api/v1/design-drafts/${documentId}/checks/confirm`;

function fakeImports(state) {
  return copyAdapter({
    contentServices: {
      copy: async () => assert.fail("an import is not a copy"),
      // The real file check (design-import.mjs), as the import service runs it.
      importDesignSystem: async (args) => {
        state.events.push("import");
        state.calls.push(args);
        await extractImport(args.input);
        return { value: { system: { documentId: "d" }, report: {} } };
      },
      confirmDesignChecks: async (args) => {
        state.events.push("confirm");
        state.calls.push(args);
        if (state.fail) throw state.fail;
        return {
          value: { documentId: args.documentId, confirmed: args.input.keys },
          etag: ETAG,
        };
      },
    },
  });
}

test("the import and confirm routes are mounted POST-only with their body limits", () => {
  const imports = managedRoute(IMPORTS, "POST");
  assert.equal(imports.name, "design-systems-import");
  assert.equal(imports.maxBodyBytes, DESIGN_IMPORT_BODY_BYTES);
  // A 5 MiB file in base64 fits the body, so the file's own bound answers past it.
  assert.ok(
    DESIGN_IMPORT_BODY_BYTES > Math.ceil(MAX_IMPORT_FILE_BYTES / 3) * 4,
  );
  const confirm = managedRoute(confirmPath(randomUUID()), "POST");
  assert.equal(confirm.name, "design-drafts-checks-confirm");
  // DG-603: a GET of this path is the read of one design system, whose
  // `{system}` "imports" is neither "base" nor an id (400 invalid-request);
  // it never reaches the import.
  assert.equal(managedRoute(IMPORTS, "GET")?.name, "design-system-get");
  for (const method of ["GET", "PUT", "PATCH", "DELETE"]) {
    if (method !== "GET")
      assert.equal(managedRoute(IMPORTS, method), undefined, method);
    assert.equal(
      managedRoute(confirmPath(randomUUID()), method),
      undefined,
      method,
    );
  }
});

test("a deck past 5 MiB is 413 request-too-large through the import route", async (t) => {
  const state = newState();
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    copies: fakeImports(state),
  });
  const body = JSON.stringify({
    format: "pptx",
    name: "harbour",
    label: "Harbour",
    file: "A".repeat(Math.ceil(MAX_IMPORT_FILE_BYTES / 3) * 4 + 4),
  });
  assertError(
    await post(port, { path: IMPORTS, body }),
    413,
    "request-too-large",
  );
  assert.deepEqual(
    state.events.slice(-1),
    ["import"],
    "the service refused it",
  );
});

test("a brand guide PDF with no convert service is 503 convert-unavailable through the import route", async (t) => {
  // DG-609 D5: the PDF reader asks the convert service; without one the
  // import keeps the service's own answer, never a 422 "could not read".
  const state = newState();
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    copies: fakeImports(state),
  });
  const body = JSON.stringify({
    format: "pdf",
    name: "harbour",
    label: "Harbour",
    file: Buffer.from("%PDF-1.7\n%%EOF\n").toString("base64"),
  });
  assertError(
    await post(port, { path: IMPORTS, body }),
    503,
    "convert-unavailable",
  );
  assert.deepEqual(state.events.slice(-1), ["import"]);
});

/** One import request the test ends itself: its client socket goes with `destroy()`. */
function openImport(port, body, signal) {
  const req = request({
    host: "127.0.0.1",
    port,
    path: IMPORTS,
    method: "POST",
    agent: false,
    headers: {
      Cookie: `__Host-atlas_session=${SESSION}`,
      Origin: ORIGIN,
      "X-CSRF-Token": CSRF,
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
    },
  });
  req.on("error", () => {}); // The test destroys it: "socket hang up".
  signal.addEventListener("abort", () => req.destroy());
  return req;
}
const DESIGN_MD = JSON.stringify({
  format: "design-md",
  name: "harbour",
  label: "Harbour",
  text: "# Harbour\n",
});

test("an import whose upload breaks off never reaches the service", async (t) => {
  const signal = AbortSignal.timeout(10_000);
  const state = newState();
  const { port, server } = await running(t, {
    identity: fakeIdentity(state),
    copies: fakeImports(state),
  });
  // The route's own reader starts the body; its first piece is the half sent below.
  const half = new Promise((resolve, reject) => {
    server.once("request", (req) =>
      req.once("resume", () =>
        once(req, "data", { signal }).then(
          ([chunk]) => resolve({ req, chunk }),
          reject,
        ),
      ),
    );
    signal.addEventListener("abort", () => reject(signal.reason));
  });
  const handled = once(server, "handled", { signal });
  const client = openImport(port, DESIGN_MD, signal);
  const sent = DESIGN_MD.slice(0, DESIGN_MD.length / 2);
  client.write(sent);
  const { req, chunk } = await half;
  assert.equal(chunk.toString(), sent);
  client.destroy();
  await handled;
  assert.equal(req.complete, false, "the body never ended");
  assert.ok(state.events.includes("authenticate"));
  assert.deepEqual(state.calls, []);
  assert.ok(!state.events.includes("import"), state.events.join());
});

test("an import whose client goes after the whole upload still completes", async (t) => {
  const signal = AbortSignal.timeout(10_000);
  const state = newState();
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  signal.addEventListener("abort", () => {
    gate.reject(signal.reason);
    started.reject(signal.reason);
  });
  const { port, server, logs } = await running(t, {
    identity: fakeIdentity(state),
    copies: {
      // Beside the adapter, so a signal the route passed on would be seen and obeyed.
      importDesignSystem: async (args) => {
        state.calls.push(args);
        started.resolve();
        await gate.promise;
        args.signal?.throwIfAborted();
        state.events.push("completed");
        return { value: { system: { documentId: "d" }, report: {} } };
      },
    },
  });
  const arrived = once(server, "request", { signal });
  const handled = once(server, "handled", { signal });
  const client = openImport(port, DESIGN_MD, signal);
  client.end(DESIGN_MD);
  const [, res] = await arrived;
  await started.promise;
  const gone = once(res, "close", { signal });
  client.destroy();
  await gone;
  assert.ok(!state.events.includes("completed"), "still held");
  gate.resolve();
  await handled;
  assert.equal(state.events.at(-1), "completed");
  assert.deepEqual(state.calls[0].input, JSON.parse(DESIGN_MD));
  assert.deepEqual(
    logs.map((l) => l.event),
    ["command-audited"],
  );
});

test("a retryable convert failure says when to retry; the setup refusal does not", async (t) => {
  for (const [failure, status, retryAfter] of [
    [new ConvertError("convert-timeout", 503, { retryable: true }), 503, "30"],
    [
      new ConvertError("capacity-exceeded", 429, { retryable: true }),
      429,
      "30",
    ],
    [convertSetupError(), 503, undefined],
    [convertSetupError("config-invalid"), 503, undefined],
    // An unreachable service is retryable: it says when to try again, as the file import does.
    [
      new ConvertError("convert-unavailable", 503, {
        retryable: true,
        reason: "unreachable",
      }),
      503,
      "30",
    ],
  ]) {
    const state = newState();
    const { port } = await running(t, {
      identity: fakeIdentity(state),
      copies: copyAdapter({
        contentServices: {
          copy: async () => assert.fail("an import is not a copy"),
          importDesignSystem: async () => {
            throw failure;
          },
          confirmDesignChecks: async () => assert.fail("not a confirm"),
        },
      }),
    });
    const response = await post(port, {
      path: IMPORTS,
      body: JSON.stringify({
        format: "pdf",
        name: "harbour",
        label: "Harbour",
        file: Buffer.from("%PDF-1.7\n").toString("base64"),
      }),
    });
    assertError(response, status, failure.code);
    assert.equal(response.headers["retry-after"], retryAfter, failure.code);
  }
});

test("the import route keeps a convert failure's own status and code", () => {
  for (const [code, status, retryable] of [
    ["convert-timeout", 503, true],
    ["capacity-exceeded", 429, true],
    ["convert-encrypted", 422, false],
    ["convert-no-content", 422, false],
    ["convert-failed", 500, false],
  ]) {
    const mapped = publicError(
      designImportError(new ConvertError(code, status, { retryable })),
    );
    assert.equal(mapped.status, status, code);
    assert.equal(mapped.code, code, code);
  }
  const setup = publicError(designImportError(convertSetupError()));
  assert.equal(setup.status, 503);
  assert.equal(setup.code, "convert-unavailable");
});

test("the confirm route passes the document and the named marks to the service", async (t) => {
  const state = newState();
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    copies: fakeImports(state),
  });
  const documentId = randomUUID();
  const keys = [{ part: "colours", key: "slide.title" }];
  const response = await post(port, {
    path: confirmPath(documentId),
    body: JSON.stringify({ keys }),
  });
  assert.equal(response.status, 200, response.body);
  assert.equal(response.headers.etag, ETAG);
  assert.deepEqual(response.json, { documentId, confirmed: keys });
  assert.deepEqual(Object.keys(state.calls[0]).sort(), [
    "actor",
    "documentId",
    "input",
    "requestId",
  ]);
  assert.equal(state.calls[0].documentId, documentId);
  assert.deepEqual(state.calls[0].input, { keys });
  // A refused confirm (a key, a person who may not edit it, no such system) is 404.
  state.fail = new StoreError("not-found");
  assertError(
    await post(port, {
      path: confirmPath(documentId),
      body: JSON.stringify({ keys: "all" }),
    }),
    404,
    "not-found",
  );
});

/** A store that fails the test on any I/O, so a refusal before the store is proved. */
const NO_IO = Object.freeze({
  read() {
    throw Error("unexpected I/O");
  },
  transaction() {
    throw Error("unexpected I/O");
  },
});

test("confirming marks with a personal API key is refused before the store", async () => {
  const services = createContentServices({
    store: NO_IO,
    tenantId: randomUUID(),
  });
  await assert.rejects(
    services.confirmDesignChecks({
      actor: { ...actor, credential: API_KEY_CREDENTIAL },
      documentId: randomUUID(),
      input: { keys: "all" },
      requestId: randomUUID(),
    }),
    (error) => error instanceof StoreError && error.code === "not-found",
  );
});

test("a refused import reads no file and stores no picture", async () => {
  const seen = [];
  const services = createContentServices({
    // The folder's permission check is the first I/O, and it refuses.
    store: {
      read() {
        throw new StoreError("not-found");
      },
      transaction() {
        throw new StoreError("not-found");
      },
    },
    tenantId: randomUUID(),
    importExtractors: {
      "design-md": async () => {
        seen.push("extract");
        return {};
      },
      pptx: async () => {
        seen.push("extract");
        return {};
      },
      pdf: null,
    },
    storeImportedPictures: async () => {
      seen.push("pictures");
      return [];
    },
  });
  for (const input of [
    { format: "design-md", name: "harbour", label: "Harbour", text: "# H\n" },
    {
      format: "pptx",
      name: "harbour",
      label: "Harbour",
      folderId: randomUUID(),
      file: "AAAA",
    },
  ])
    await assert.rejects(
      services.importDesignSystem({ actor, input, requestId: randomUUID() }),
      (error) => error instanceof StoreError,
    );
  assert.deepEqual(seen, [], "no reader and no picture store was asked");
});

test("an import whose file is too large or cannot be read writes nothing", async () => {
  const seen = [];
  const services = createContentServices({
    // The person, the place and the names pass; every write would be a transaction.
    store: {
      async read() {},
      async transaction() {
        seen.push("transaction");
        throw new StoreError("unavailable");
      },
    },
    tenantId: randomUUID(),
    storeImportedPictures: async () => {
      seen.push("pictures");
      return [];
    },
  });
  const chars = Math.ceil(MAX_IMPORT_FILE_BYTES / 3) * 4;
  for (const [file, code] of [
    ["A".repeat(chars + 4), "request-too-large"],
    // Within 5 MiB, past the 4,000,000 characters of the general request check: it is read.
    ["A".repeat(4_000_004), "validation-failed"],
    [Buffer.from("no presentation").toString("base64"), "validation-failed"],
  ])
    await assert.rejects(
      services.importDesignSystem({
        actor,
        input: {
          format: "pptx",
          name: "harbour",
          label: "Harbour",
          folderId: randomUUID(),
          file,
        },
        requestId: randomUUID(),
      }),
      (error) => {
        assert.equal(designImportError(error)?.code, code, String(error));
        return true;
      },
    );
  // A file past the general check's bound does not hide what else is wrong with the request.
  for (const over of [{ surplus: true }, { format: "design-md" }])
    await assert.rejects(
      services.importDesignSystem({
        actor,
        input: {
          format: "pptx",
          name: "harbour",
          label: "Harbour",
          folderId: randomUUID(),
          file: "A".repeat(4_000_004),
          ...over,
        },
        requestId: randomUUID(),
      }),
      (error) => {
        assert.equal(error?.code, "invalid-input", String(error));
        return true;
      },
    );
  assert.deepEqual(seen, [], "no document and no picture was written");
});

test("open marks and a save that changes them answer their named rules", () => {
  const unconfirmed = Object.assign(new StoreError("conflict"), {
    rule: IMPORT_UNCONFIRMED_RULE,
  });
  const proposal = publicError(
    withRule(approvalError(unconfirmed), unconfirmed),
  );
  assert.deepEqual(
    [proposal.status, proposal.code, proposal.rule],
    [409, "conflict", "import-unconfirmed"],
  );
  const changed = Object.assign(new StoreError("invalid-input"), {
    rule: IMPORT_CHECKS_RULE,
  });
  const save = publicError(withRule(writeError(changed), changed));
  assert.deepEqual(
    [save.status, save.code, save.rule],
    [400, "invalid-request", "import-checks-confirm-only"],
  );
  assert.match(save.message, /\S/);
});
