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
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import {
  productAdapter,
  productRoutes,
} from "../../server/managed/routes/products.mjs";

// DG-258: listProductUses over the real adapter, cursor pagination and
// transport, with fake product services. Each refusal is checked before the
// service is reached.

const SESSION = "S".repeat(43);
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
const COUNTS = {
  product: { count: 1, capped: false },
  catalog: { count: 0, capped: false },
  asset: { count: 100, capped: true },
};
const entry = (title) => ({
  documentId: randomUUID(),
  kind: "diagram",
  title,
  latest: true,
  published: false,
  via: "product",
  productDocumentId: documentId,
});

const newState = () => ({ calls: [], fail: {}, answers: {} });

function fakeIdentity() {
  return {
    assertUnsafe: async () => {
      throw new IdentityError("csrf-invalid");
    },
    authenticate: async ({ sessionToken }) => {
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
      return actor;
    },
  };
}

const PRODUCT_DEFAULTS = {
  listProducts: () => ({ roots: [] }),
  getProduct: () => ({ value: {}, etag: `"${"e".repeat(43)}"` }),
  createProduct: () => ({ value: {}, etag: `"${"e".repeat(43)}"` }),
  // DG-257: the adapter needs the editing methods too
  // (managed-product-edit-routes.test.mjs covers their routes).
  setProductDefault: () => ({ value: {}, etag: `"${"e".repeat(43)}"` }),
  setProductPeople: () => ({ value: {}, etag: `"${"e".repeat(43)}"` }),
  setProductChildren: () => ({ value: {}, etag: `"${"e".repeat(43)}"` }),
  setProductGallery: () => ({ value: {}, etag: `"${"e".repeat(43)}"` }),
  // DG-314: attributes and the catalog binding.
  setProductAttributes: () => ({ value: {}, etag: `"${"e".repeat(43)}"` }),
  setProductCatalog: () => ({ value: {}, etag: `"${"e".repeat(43)}"` }),
};

function fakeServices(state) {
  const method = (name, fallback) => async (args) => {
    state.calls.push({ method: name, args });
    if (state.fail[name]) throw state.fail[name];
    return (state.answers[name] ?? fallback)(args);
  };
  return {
    products: Object.fromEntries(
      Object.entries(PRODUCT_DEFAULTS).map(([name, fallback]) => [
        name,
        method(name, fallback),
      ]),
    ),
    usedIn: {
      productUses: method("productUses", ({ position }) => ({
        items: [],
        nextPosition: null,
        exhausted: true,
        policyVersion: "1",
        ...(position === null ? { counts: COUNTS } : {}),
      })),
    },
  };
}

async function app(t, state = newState(), { products = true } = {}) {
  const pagination = createCursorPagination(
    createCursorCodec({ keys: [{ id: "k1", key: Buffer.alloc(32, 7) }] }),
  );
  const dependencies = {
    identity: fakeIdentity(),
    ...(products
      ? {
          products: productAdapter({
            ...fakeServices(state),
            pagination,
            tenantId,
          }),
        }
      : {}),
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

function call(port, path, { headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method: "GET", headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const read = { Cookie: `__Host-atlas_session=${SESSION}` };
const uses = (query = "") =>
  `/api/v1/products/${documentId}/uses${query ? `?${query}` : ""}`;

test("productAdapter refuses incomplete services", () => {
  const services = fakeServices(newState());
  const pagination = { begin() {}, page() {} };
  assert.ok(productAdapter({ ...services, pagination, tenantId }));
  assert.throws(() =>
    productAdapter({ ...services, usedIn: {}, pagination, tenantId }),
  );
  for (const missing of Object.keys(PRODUCT_DEFAULTS))
    assert.throws(() =>
      productAdapter({
        products: { ...services.products, [missing]: undefined },
        usedIn: services.usedIn,
        pagination,
        tenantId,
      }),
    );
  assert.throws(() => productAdapter({ ...services, tenantId }));
  assert.throws(() => productAdapter({ ...services, pagination }));
  assert.throws(() =>
    productAdapter({ ...services, pagination, tenantId: "" }),
  );
});

test("getProduct tags the answer per reader and answers a matching If-None-Match with 304 (DG-338)", async (t) => {
  const state = newState();
  const { port } = await app(t, state);
  const path = `/api/v1/products/${documentId}`;
  state.answers.getProduct = () => ({
    value: { product: "resolved" },
    etag: `"${"e".repeat(43)}"`,
  });
  const authored = await call(port, path, { headers: read });
  assert.equal(authored.status, 200);
  assert.match(authored.headers.etag, /^"[a-f0-9]{64}"$/);
  assert.equal(authored.headers["cache-control"], "no-store");
  assert.deepEqual(authored.json, { product: "resolved" });
  const same = await call(port, path, {
    headers: { ...read, "If-None-Match": authored.headers.etag },
  });
  assert.equal(same.status, 304);
  assert.equal(same.json, undefined);
  assert.equal(same.headers.etag, authored.headers.etag);
  // The 304 ran the same load and access decision as its 200.
  assert.equal(state.calls.filter((c) => c.method === "getProduct").length, 2);
  state.answers.getProduct = () => ({ value: { product: "r" }, etag: null });
  const reader = await call(port, path, {
    headers: { ...read, "If-None-Match": authored.headers.etag },
  });
  assert.equal(reader.status, 200);
  assert.match(reader.headers.etag, /^"[a-f0-9]{64}"$/);
  assert.deepEqual(reader.json, { product: "r" });
  state.fail.getProduct = new StoreError("not-found");
  const refused = await call(port, path, {
    headers: { ...read, "If-None-Match": reader.headers.etag },
  });
  assert.equal(refused.status, 404);
  assert.equal(refused.headers.etag, undefined);
});

test("without the product services the uses route is 503; without a session 401", async (t) => {
  const { port } = await app(t, newState(), { products: false });
  assert.equal((await call(port, uses(), { headers: read })).status, 503);
  assert.equal((await call(port, uses())).status, 401);
});

test("listProductUses defaults to the product alone, every via and 50 items, and carries counts on the first page only", async (t) => {
  const { port, state } = await app(t);
  const first = await call(port, uses(), { headers: read });
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, {
    items: [],
    nextCursor: null,
    counts: COUNTS,
  });
  assert.deepEqual(
    { ...state.calls[0].args, actor: undefined },
    {
      actor: undefined,
      documentId,
      subproducts: false,
      via: null,
      position: null,
      limit: 50,
    },
  );
  assert.equal(state.calls[0].args.actor, actor);

  // A full page hands out a cursor; the next page reaches the service at the
  // sealed position and answers without counts.
  const items = [entry("Alpha"), entry("Beta")];
  state.answers.productUses = ({ position }) =>
    position === null
      ? {
          items,
          nextPosition: { t: "beta", i: items[1].documentId },
          exhausted: false,
          policyVersion: "1",
          counts: COUNTS,
        }
      : {
          items: [entry("Gamma")],
          nextPosition: null,
          exhausted: true,
          policyVersion: "1",
        };
  const paged = await call(port, uses("subproducts=true&via=asset&limit=2"), {
    headers: read,
  });
  assert.equal(paged.status, 200);
  assert.deepEqual(paged.json.items, items);
  assert.deepEqual(paged.json.counts, COUNTS);
  assert.equal(typeof paged.json.nextCursor, "string");
  assert.equal(state.calls[1].args.subproducts, true);
  assert.equal(state.calls[1].args.via, "asset");
  assert.equal(state.calls[1].args.limit, 2);
  const cursor = encodeURIComponent(paged.json.nextCursor);
  const next = await call(
    port,
    uses(`subproducts=true&via=asset&limit=2&cursor=${cursor}`),
    { headers: read },
  );
  assert.equal(next.status, 200);
  assert.equal(next.json.counts, undefined);
  assert.equal(next.json.nextCursor, null);
  assert.deepEqual(state.calls[2].args.position, {
    t: "beta",
    i: items[1].documentId,
  });

  // The cursor binds the product, subproducts and via.
  const before = state.calls.length;
  for (const query of [
    `via=asset&limit=2&cursor=${cursor}`,
    `subproducts=true&limit=2&cursor=${cursor}`,
    `subproducts=true&via=catalog&limit=2&cursor=${cursor}`,
  ])
    assert.equal(
      (await call(port, uses(query), { headers: read })).status,
      400,
    );
  const other = await call(
    port,
    `/api/v1/products/${randomUUID()}/uses?subproducts=true&via=asset&limit=2&cursor=${cursor}`,
    { headers: read },
  );
  assert.equal(other.status, 400);
  assert.equal(state.calls.length, before);
});

test("listProductUses refuses bad query values before the service", async (t) => {
  const { port, state } = await app(t);
  for (const query of [
    "subproducts=yes",
    "subproducts=",
    "subproducts=true&subproducts=false",
    "via=diagram",
    "via=",
    "via=product&via=asset",
    "limit=0",
    "limit=101",
    "scope=all",
  ]) {
    const bad = await call(port, uses(query), { headers: read });
    assert.equal(bad.status, 400, query);
    assert.equal(bad.json.code, "invalid-request", query);
  }
  const forged = await call(port, uses("cursor=nope"), { headers: read });
  assert.equal(forged.status, 400);
  assert.equal(forged.json.code, "invalid-cursor");
  assert.equal(
    (await call(port, "/api/v1/products/not-a-uuid/uses", { headers: read }))
      .status,
    400,
  );
  assert.equal(state.calls.length, 0);
});

test("listProductUses maps a missing product to 404 and too many sub-products to 429", async (t) => {
  const { port, state } = await app(t);
  state.fail.productUses = new StoreError("not-found");
  const missing = await call(port, uses(), { headers: read });
  assert.equal(missing.status, 404);
  assert.equal(missing.json.code, "not-found");
  assert.equal(typeof missing.json.requestId, "string");
  state.fail.productUses = new StoreError("capacity-exceeded");
  const many = await call(port, uses("subproducts=true"), { headers: read });
  assert.equal(many.status, 429);
  assert.equal(many.json.code, "capacity-exceeded");
});
