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
import { documentRoutes } from "../../server/managed/routes/documents.mjs";
import { assetRoutes } from "../../server/managed/routes/assets.mjs";
import {
  PROMOTE_BODY_BYTES,
  imageAssetAdapter,
  imageAssetRoutes,
} from "../../server/managed/routes/image-assets.mjs";
import { managedRoute } from "../../server/managed/routes/index.mjs";
import {
  createImageAssetServices,
  writeImageDescriptor,
} from "../../server/managed/image-asset-services.mjs";
import { inspectImageDescriptor } from "../../server/managed/image-descriptor.mjs";
import { safeYaml } from "../../server/managed/safe-yaml.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

// DG-145 step 2: the promote route's transport rules and the server-written
// descriptor. The PostgreSQL suite (scripts/integration/
// managed-image-promote.test.mjs) runs the same route through the real app.

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const CSRF = "C".repeat(43);
const ETAG = `"${"e".repeat(43)}"`;
const documentId = randomUUID();
const KEY = randomUUID();
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });
const BODY = Object.freeze({
  assetId: randomUUID(),
  folderId: randomUUID(),
  title: "Logo",
});
const DOCUMENT = Object.freeze({ id: randomUUID(), kind: "image" });
const PATH = `/api/v1/documents/${documentId}/image-assets`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = `sha256:${"a".repeat(64)}`;

const newState = () => ({ calls: [], events: [], fail: null });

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

// The real adapter over a fake promote service.
function fakeImageAssets(state) {
  return imageAssetAdapter({
    imageAssets: {
      promote: async (args) => {
        state.events.push("promote");
        state.calls.push(args);
        if (state.fail) throw state.fail;
        return { value: DOCUMENT, etag: ETAG };
      },
    },
  });
}

/** The image asset fragment with app.mjs's dispatch rules. */
async function running(t, dependencies) {
  const match = compileRoutes([imageAssetRoutes]);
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

/** A valid promote request; `headers` replaces or (undefined) drops headers. */
function post(port, { headers = {}, body = JSON.stringify(BODY), path } = {}) {
  const base = {
    Cookie: `__Host-atlas_session=${SESSION}`,
    Origin: ORIGIN,
    "X-CSRF-Token": CSRF,
    "Content-Type": "application/json",
    "Idempotency-Key": KEY,
  };
  for (const [key, value] of Object.entries(headers))
    if (value === undefined) delete base[key];
    else base[key] = value;
  return call(port, path ?? PATH, {
    headers: { ...base, "Content-Length": Buffer.byteLength(body) },
    body,
  });
}

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers.etag, undefined);
}

test("the image asset fragment is one frozen POST route, mounted by the managed route table", () => {
  assert.ok(Object.isFrozen(imageAssetRoutes));
  assert.equal(imageAssetRoutes.length, 1);
  const [route] = imageAssetRoutes;
  assert.deepEqual(
    {
      name: route.name,
      method: route.method,
      path: route.path,
      maxBodyBytes: route.maxBodyBytes,
    },
    {
      name: "image-assets-promote",
      method: "POST",
      path: "/api/v1/documents/{documentId}/image-assets",
      maxBodyBytes: 16 * 1024,
    },
  );
  assert.equal(PROMOTE_BODY_BYTES, 16 * 1024);
  const match = compileRoutes([documentRoutes, assetRoutes, imageAssetRoutes]);
  assert.equal(match(PATH, "POST").name, "image-assets-promote");
  assert.equal(managedRoute(PATH, "POST").name, "image-assets-promote");
  for (const method of ["GET", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])
    assert.equal(managedRoute(PATH, method), undefined, method);
  assert.equal(managedRoute(`${PATH}/`, "POST"), undefined);
});

test("a valid promote is 201 Document with the ETag, audited under a server request ID", async (t) => {
  const state = newState();
  const { port, logs } = await running(t, {
    identity: fakeIdentity(state),
    imageAssets: fakeImageAssets(state),
  });
  const response = await post(port);
  assert.equal(response.status, 201, response.body);
  assert.deepEqual(response.json, DOCUMENT);
  assert.equal(response.headers.etag, ETAG);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(state.events, ["csrf", "authenticate", "promote"]);
  const [args] = state.calls;
  assert.deepEqual(Object.keys(args).sort(), [
    "actor",
    "documentId",
    "idempotencyKey",
    "input",
    "requestId",
  ]);
  assert.equal(args.actor, actor);
  assert.equal(args.documentId, documentId);
  assert.equal(args.idempotencyKey, KEY);
  assert.deepEqual(args.input, BODY);
  assert.match(args.requestId, UUID);
  assert.notEqual(args.requestId, response.headers["x-request-id"]);
  assert.deepEqual(logs.at(-1), {
    event: "command-audited",
    requestId: response.headers["x-request-id"],
    auditRequestId: args.requestId,
  });
});

test("transport refusals come before the service: session, adapter, CSRF, ids, query, headers, body", async (t) => {
  const state = newState();
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    imageAssets: fakeImageAssets(state),
  });
  assertError(
    await post(port, { headers: { Cookie: undefined } }),
    401,
    "authentication-required",
  );
  assert.deepEqual(state.events, []);
  assertError(
    await post(port, { headers: { Origin: "https://evil.example" } }),
    403,
    "csrf-invalid",
  );
  const refused = [
    { path: "/api/v1/documents/not-a-uuid/image-assets" },
    { path: `/api/v1/documents/${documentId.toUpperCase()}/image-assets` },
    { path: `${PATH}?x=1` },
    { headers: { "If-Match": ETAG } },
    { headers: { "Idempotency-Key": undefined } },
    { headers: { "Idempotency-Key": "key" } },
    { headers: { "Idempotency-Key": KEY.toUpperCase() } },
    { headers: { "Content-Type": "text/plain" } },
    { body: "[]" },
    { body: "{" },
  ];
  for (const request of refused)
    assertError(await post(port, request), 400, "invalid-request");
  assertError(
    await post(port, {
      body: JSON.stringify({ ...BODY, title: "x".repeat(17 * 1024) }),
    }),
    413,
    "request-too-large",
  );
  assert.equal(state.calls.length, 0);
});

test("a missing adapter is 503 before any Origin, CSRF or body work", async (t) => {
  const state = newState();
  const { port } = await running(t, { identity: fakeIdentity(state) });
  assertError(await post(port), 503, "service-unavailable");
  assert.deepEqual(state.events, []);
  assert.throws(() => imageAssetAdapter({}), /image asset services/);
});

test("service failures map as other commands: 404, 409, 400, 413, 503", async (t) => {
  const state = newState();
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    imageAssets: fakeImageAssets(state),
  });
  for (const [code, status, publicCode] of [
    ["not-found", 404, "not-found"],
    ["conflict", 409, "conflict"],
    ["invalid-input", 400, "invalid-request"],
    ["content-too-large", 413, "request-too-large"],
    ["invalid-content", 422, "validation-failed"],
    ["unavailable", 503, "service-unavailable"],
  ]) {
    state.fail = new StoreError(code);
    assertError(await post(port), status, publicCode);
  }
});

test("a private copy or draft source is 409 conflict that names the reason", async (t) => {
  const state = newState();
  const { port } = await running(t, {
    identity: fakeIdentity(state),
    imageAssets: fakeImageAssets(state),
  });
  state.fail = new StoreError("private-source");
  const response = await post(port);
  assertError(response, 409, "conflict");
  assert.equal(
    response.json.error,
    "This document is a private copy or draft. Promote the image from the original shared document instead.",
  );
});

test("the descriptor is canonical YAML: fixed key order, absent fields left out, every value quoted", () => {
  assert.equal(
    writeImageDescriptor({ asset: HASH, title: "Logo" }),
    `asset: "${HASH}"\ntitle: "Logo"\n`,
  );
  const fields = {
    asset: HASH,
    title: 'a "quoted" \\ title: #1',
    alt: "line\nbreak\ttab\r",
    caption: "yes",
    credit: "\u0007 \u0085 \u2028 \ufeff - \u{1f600} null ~ [x] {y}: &z *w",
  };
  const text = writeImageDescriptor({
    credit: fields.credit,
    caption: fields.caption,
    alt: fields.alt,
    title: fields.title,
    asset: HASH,
  });
  assert.deepEqual(
    text.split("\n").map((line) => line.split(":")[0]),
    ["asset", "title", "alt", "caption", "credit", ""],
  );
  assert.deepEqual(safeYaml(text).value, fields);
  assert.deepEqual(inspectImageDescriptor(text), {
    valid: true,
    diagnostics: [],
    asset: HASH,
    fields: {
      title: fields.title,
      alt: fields.alt,
      caption: fields.caption,
      credit: fields.credit,
    },
  });
  // Every raw control and line-separator character is written escaped.
  assert.doesNotMatch(
    text.replace(/\n/g, ""),
    // eslint-disable-next-line no-control-regex -- the controls that must not appear.
    /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/,
  );
  assert.equal(
    writeImageDescriptor({ asset: HASH, title: "t", alt: "" }),
    `asset: "${HASH}"\ntitle: "t"\nalt: ""\n`,
  );
});

test("a descriptor past 8,000 bytes is content-too-large; ill-formed text is invalid input", () => {
  const big = "\u{1f600}".repeat(500);
  assert.throws(
    () =>
      writeImageDescriptor({
        asset: HASH,
        title: big,
        alt: "\u{1f600}".repeat(1000),
        caption: "\u{1f600}".repeat(2000),
      }),
    (error) =>
      error instanceof StoreError && error.code === "content-too-large",
  );
  assert.throws(
    () => writeImageDescriptor({ asset: HASH, title: "\ud800" }),
    (error) => error instanceof StoreError && error.code === "invalid-input",
  );
});

test("the promote service refuses an invalid body before it reads the store", async () => {
  const touched = [];
  const never = () => {
    touched.push("store");
    throw new Error("store read");
  };
  const services = createImageAssetServices({
    store: { read: never, transaction: never },
    tenantId: randomUUID(),
    contentServices: {
      save: never,
      preparedCommands: { prepareCreateImage: never, execute: never },
    },
    readServices: { authoringDocument: never },
  });
  const promote = (input, overrides = {}) =>
    services.promote({
      actor,
      documentId,
      input,
      idempotencyKey: KEY,
      requestId: randomUUID(),
      ...overrides,
    });
  for (const input of [
    { ...BODY, extra: true },
    { ...BODY, title: "" },
    { ...BODY, title: "x".repeat(501) },
    { ...BODY, alt: "x".repeat(1001) },
    { ...BODY, caption: "x".repeat(2001) },
    { ...BODY, credit: "x".repeat(501) },
    { ...BODY, title: "a\u0000b" },
    { ...BODY, assetId: "not-a-uuid" },
    { assetId: BODY.assetId, title: "t" },
    null,
  ])
    await assert.rejects(
      promote(input),
      (error) => error instanceof StoreError && error.code === "invalid-input",
      JSON.stringify(input),
    );
  await assert.rejects(promote(BODY, { idempotencyKey: "k" }), {
    code: "invalid-input",
  });
  await assert.rejects(promote(BODY, { documentId: "d" }), {
    code: "invalid-input",
  });
  await assert.rejects(promote(BODY, { extra: 1 }), { code: "invalid-input" });
  // The longest allowed fields are accepted by the schema (counted in code
  // points) and reach the store.
  await assert.rejects(
    promote({
      ...BODY,
      title: "\u{1f600}".repeat(500),
      alt: "x".repeat(1000),
      caption: "x".repeat(2000),
      credit: "x".repeat(500),
    }),
    /store read/,
  );
  assert.deepEqual(touched, ["store"]);
});
