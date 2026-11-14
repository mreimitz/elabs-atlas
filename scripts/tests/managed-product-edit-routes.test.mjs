/**
 * DG-257 (RS-22 contract §6): the product edit routes, `PUT
 * /api/v1/products/{documentId}/defaults`, `…/people`, `…/children` and
 * `…/gallery` (and DG-314's `…/attributes` and `…/catalog`), over the real
 * product adapter and transport with fake product services. Each needs the session, the exact Origin and CSRF token and a
 * required If-Match before the service is reached; refusals map as a
 * project's (a reader who may not edit is 403).
 */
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
import {
  PRODUCT_EDIT_BODY_BYTES,
  productAdapter,
  productRoutes,
} from "../../server/managed/routes/products.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const SESSION = "S".repeat(43);
const CSRF = "C".repeat(43);
const ORIGIN = "https://atlas.example.test";
const ETAG = `"${"e".repeat(43)}"`;
const NEXT = `"${"n".repeat(43)}"`;
const tenantId = randomUUID();
const documentId = randomUUID();
const actor = Object.freeze({
  id: randomUUID(),
  tenantId,
  sessionId: randomUUID(),
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 600000,
  writableUntil: Date.now() + 600000,
});

const EDITS = [
  ["defaults", "setProductDefault", { kind: "icon", documentId: null }],
  ["people", "setProductPeople", { category: "specialist", subjects: [] }],
  ["children", "setProductChildren", { documentIds: [] }],
  ["gallery", "setProductGallery", { documentIds: [randomUUID()] }],
  [
    "attributes",
    "setProductAttributes",
    { attributes: { tier: "gold" }, merge: true, dryRun: true },
  ],
  ["catalog", "setProductCatalog", { catalog: "catalog/acme/automate" }],
];

const identity = {
  authenticateUnsafe(input) {
    return unsafeThenAuthenticate(this, input);
  },
  assertUnsafe: async ({ origin, sessionToken, csrfToken }) => {
    if (sessionToken !== SESSION)
      throw new IdentityError("authentication-required");
    if (origin !== ORIGIN || csrfToken !== CSRF)
      throw new IdentityError("csrf-invalid");
    return true;
  },
  authenticate: async ({ sessionToken }) => {
    if (sessionToken !== SESSION)
      throw new IdentityError("authentication-required");
    return actor;
  },
};

async function app(t) {
  const state = { calls: [], fail: null };
  const method = (name) => async (args) => {
    state.calls.push({ method: name, args });
    if (state.fail) throw state.fail;
    return { value: { method: name }, etag: NEXT };
  };
  const names = [
    "listProducts",
    "getProduct",
    "createProduct",
    ...EDITS.map(([, name]) => name),
  ];
  const dependencies = {
    identity,
    products: productAdapter({
      products: Object.fromEntries(names.map((name) => [name, method(name)])),
      usedIn: { productUses: method("productUses") },
      pagination: { begin() {}, page() {} },
      tenantId,
    }),
  };
  const match = compileRoutes([productRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    if (path === null) return fail(400, "invalid-request", "Invalid target.");
    const route = match(path, req.method);
    if (!route) return fail(418, "unmatched", "No route.");
    const length = req.headers["content-length"];
    if (length !== undefined && Number(length) > route.maxBodyBytes)
      return fail(413, "request-too-large", "Request body is too large.");
    try {
      await route.handler({
        req,
        res,
        requestId,
        dependencies,
        bodyLimit: route.maxBodyBytes,
      });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: server.address().port, state };
}

function put(port, suffix, body, headers = {}) {
  const text = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path: `/api/v1/products/${documentId}/${suffix}`,
        method: "PUT",
        // A header given as undefined is left out.
        headers: Object.fromEntries(
          Object.entries({
            Cookie: `__Host-atlas_session=${SESSION}`,
            Origin: ORIGIN,
            "X-CSRF-Token": CSRF,
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(text),
            "If-Match": ETAG,
            ...headers,
          }).filter(([, value]) => value !== undefined),
        ),
        agent: false,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const out = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            json: out ? JSON.parse(out) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(text);
  });
}

test("each edit route passes the body, If-Match and a fresh audit request id to its service and answers the new ETag", async (t) => {
  const { port, state } = await app(t);
  for (const [suffix, method, body] of EDITS) {
    state.calls.length = 0;
    const response = await put(port, suffix, body);
    assert.equal(response.status, 200, suffix);
    assert.deepEqual(response.json, { method });
    assert.equal(response.headers.etag, NEXT);
    assert.equal(state.calls.length, 1);
    const [{ method: called, args }] = state.calls;
    assert.equal(called, method);
    assert.deepEqual(Object.keys(args).sort(), [
      "actor",
      "documentId",
      "ifMatch",
      "input",
      "requestId",
    ]);
    assert.equal(args.actor, actor);
    assert.equal(args.documentId, documentId);
    assert.deepEqual(args.input, body);
    assert.equal(args.ifMatch, ETAG);
    assert.match(args.requestId, /^[0-9a-f-]{36}$/);
  }
});

test("an edit needs If-Match, the CSRF token and a session before the service", async (t) => {
  const { port, state } = await app(t);
  for (const [suffix, , body] of EDITS) {
    const missing = await put(port, suffix, body, { "If-Match": undefined });
    assert.equal(missing.status, 428, suffix);
    assert.equal(missing.json.code, "precondition-required");
    const csrf = await put(port, suffix, body, { "X-CSRF-Token": "x" });
    assert.equal(csrf.status, 403, suffix);
    assert.equal(csrf.json.code, "csrf-invalid");
    const anonymous = await put(port, suffix, body, { Cookie: undefined });
    assert.equal(anonymous.status, 401, suffix);
  }
  assert.deepEqual(state.calls, []);
});

test("refusals map as a project's: may read but not edit 403, cannot read 404, stale 412", async (t) => {
  const { port, state } = await app(t);
  for (const [code, status] of [
    ["forbidden", 403],
    ["not-found", 404],
    ["precondition-failed", 412],
    ["invalid-input", 400],
  ]) {
    state.fail = new StoreError(code);
    for (const [suffix, , body] of EDITS)
      assert.equal((await put(port, suffix, body)).status, status, suffix);
  }
});

test("an edit body is bounded: 256 children ids and 64 long subjects fit", async (t) => {
  const ids = Array.from({ length: 256 }, () => randomUUID());
  const subjects = Array.from({ length: 64 }, (_, i) =>
    String(i).padStart(256, "s"),
  );
  for (const body of [{ documentIds: ids }, { category: "x", subjects }])
    assert.ok(
      Buffer.byteLength(JSON.stringify(body)) < PRODUCT_EDIT_BODY_BYTES,
    );
  const { port } = await app(t);
  const huge = await put(port, "gallery", {
    documentIds: ["x".repeat(PRODUCT_EDIT_BODY_BYTES)],
  });
  assert.equal(huge.status, 413);
});

test("DG-314: a refused attribute or catalog value is 422 naming its JSON Pointer", async (t) => {
  const { port, state } = await app(t);
  state.fail = Object.assign(new StoreError("invalid-content"), {
    diagnostics: [
      {
        code: "out-of-range",
        severity: "error",
        path: "/attributes/notes",
        message: "Text holds at most 2000 characters.",
      },
      {
        code: "wrong-field-type",
        severity: "error",
        path: "/attributes/regions/1\u0007",
        message: "A number must be finite.",
      },
    ],
  });
  for (const [suffix, , body] of EDITS.slice(-2)) {
    const refused = await put(port, suffix, body);
    assert.equal(refused.status, 422, suffix);
    assert.equal(refused.json.code, "validation-failed");
    assert.equal(
      refused.json.error,
      "Content failed validation: /attributes/notes: Text holds at most 2000 characters.; /attributes/regions/1: A number must be finite.",
    );
  }
  // Without diagnostics it stays the ordinary message.
  state.fail = new StoreError("invalid-content");
  const plain = await put(port, "catalog", EDITS.at(-1)[2]);
  assert.equal(plain.status, 422);
  assert.equal(plain.json.error, "Content failed validation.");
  // A save's own diagnostics (no JSON Pointer) keep the ordinary message, on
  // every edit route, as before DG-314.
  state.fail = Object.assign(new StoreError("invalid-content"), {
    diagnostics: [
      { code: "ref-missing", severity: "error", message: "Quoted file text." },
    ],
  });
  for (const [suffix, , body] of EDITS) {
    const saved = await put(port, suffix, body);
    assert.equal(saved.status, 422, suffix);
    assert.equal(saved.json.error, "Content failed validation.", suffix);
  }
});

test("DG-314: listProducts takes include as a comma list, each once", async (t) => {
  const { port, state } = await app(t);
  const get = (query) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port,
          path: `/api/v1/products${query}`,
          method: "GET",
          headers: { Cookie: `__Host-atlas_session=${SESSION}` },
          agent: false,
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode));
        },
      );
      req.on("error", reject);
      req.end();
    });
  assert.equal(await get("?include=attributes,defaults"), 200);
  assert.deepEqual(state.calls.at(-1).args.include, ["attributes", "defaults"]);
  assert.equal(await get(""), 200);
  assert.equal(Object.hasOwn(state.calls.at(-1).args, "include"), false);
  const before = state.calls.length;
  for (const bad of [
    "?include=",
    "?include=attributes,attributes",
    "?include=people",
    "?include=attributes,",
    "?include=gallery&include=defaults",
  ])
    assert.equal(await get(bad), 400, bad);
  assert.equal(state.calls.length, before);
});
