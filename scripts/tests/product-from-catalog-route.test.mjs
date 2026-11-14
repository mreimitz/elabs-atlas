/**
 * DG-259: `POST /api/v1/products/from-catalog` and the service behind it.
 *
 * - the route answers the service's result 201 without an ETag; a step 2 or 3 failure after
 *   the product exists is still 201, `icon: "none"` with the error's public form; any other
 *   refusal maps as for every command; no catalog create composed is 503;
 * - the service takes the product's name, slug, summary and help link from the entry, its icon
 *   bytes from a shipped icon or the tenant's uploaded catalog image, refuses a part or an
 *   unknown entry as not found, and validates the request first;
 * - the shipped icon reader reads only `/icons/<pack>/<name>.svg` below its root, never a link,
 *   a directory or an oversized file.
 *
 * The PostgreSQL suite runs the route through the real app.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  createProductFromCatalogService,
  releaseIconReader,
} from "../../server/managed/product-from-catalog.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  productAdapter,
  productRoutes,
} from "../../server/managed/routes/products.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const CSRF = "C".repeat(43);
const PATH = "/api/v1/products/from-catalog";
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });
const TENANT = randomUUID();
const FOLDER = randomUUID();
const PRODUCT = randomUUID();
const ICON = randomUUID();
const BODY = Object.freeze({
  parentFolderId: FOLDER,
  catalog: "catalog/acme/automate",
});

const identity = {
  authenticateUnsafe(input) {
    return unsafeThenAuthenticate(this, input);
  },
  assertUnsafe: async ({ origin, sessionToken, csrfToken }) => {
    if (origin !== ORIGIN || csrfToken !== CSRF)
      throw new IdentityError("csrf-invalid");
    if (sessionToken !== SESSION)
      throw new IdentityError("authentication-required");
    return true;
  },
  authenticate: async ({ sessionToken }) => {
    if (sessionToken !== SESSION)
      throw new IdentityError("authentication-required");
    return actor;
  },
};

const PRODUCTS = Object.freeze({
  listProducts: async () => ({}),
  getProduct: async () => ({}),
  createProduct: async () => ({}),
  // DG-257: the key-by-key edits.
  setProductDefault: async () => ({}),
  setProductPeople: async () => ({}),
  setProductChildren: async () => ({}),
  setProductGallery: async () => ({}),
  // DG-314: attributes and the catalog binding.
  setProductAttributes: async () => ({}),
  setProductCatalog: async () => ({}),
});
// The services every product adapter needs (DG-258 added the uses read and its cursors).
const BASE = Object.freeze({
  products: PRODUCTS,
  usedIn: { productUses: async () => ({ items: [] }) },
  pagination: { begin() {}, page() {} },
  tenantId: TENANT,
});

/** The product fragment with app.mjs's dispatch rules. */
async function running(t, products) {
  const match = compileRoutes([productRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    const route = path === null ? null : match(path, req.method);
    if (!route) return fail(404, "not-found", "Not found.");
    try {
      await route.handler({
        req,
        res,
        requestId,
        dependencies: { identity, products },
        logger: () => {},
      });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

function post(port, body = JSON.stringify(BODY)) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path: PATH,
        method: "POST",
        agent: false,
        headers: {
          Cookie: `__Host-atlas_session=${SESSION}`,
          Origin: ORIGIN,
          "X-CSRF-Token": CSRF,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
      },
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

const withCatalog = (createProductFromCatalog) =>
  productAdapter({
    ...BASE,
    fromCatalog: { createProductFromCatalog },
  });

test("the adapter adds the catalog create only when it is given, and nothing else", () => {
  const shared = [
    "tenantId",
    "pagination",
    "listProducts",
    "getProduct",
    "createProduct",
    "setProductDefault",
    "setProductPeople",
    "setProductChildren",
    "setProductGallery",
    "setProductAttributes",
    "setProductCatalog",
    "productUses",
  ];
  assert.deepEqual(Object.keys(productAdapter(BASE)), shared);
  assert.deepEqual(Object.keys(withCatalog(async () => ({}))), [
    ...shared,
    "createProductFromCatalog",
  ]);
  assert.throws(
    () => productAdapter({ ...BASE, fromCatalog: {} }),
    /catalog create requires its service/,
  );
  const route = productRoutes.find(
    (item) => item.name === "products-create-from-catalog",
  );
  assert.equal(route.method, "POST");
  assert.equal(route.path, PATH);
});

test("the route answers the service's result 201, without an ETag", async (t) => {
  const calls = [];
  const result = {
    documentId: PRODUCT,
    folderId: FOLDER,
    iconDocumentId: ICON,
    icon: "own",
  };
  const port = await running(
    t,
    withCatalog(async (args) => {
      calls.push(args);
      return result;
    }),
  );
  const response = await post(port);
  assert.equal(response.status, 201, response.body);
  assert.deepEqual(response.json, result);
  assert.equal(response.headers.etag, undefined);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].actor, actor);
  assert.deepEqual(calls[0].input, BODY);
  assert.deepEqual(Object.keys(calls[0]).sort(), [
    "actor",
    "input",
    "requestId",
  ]);
});

test("a failure after the product exists is 201 with icon none and the error's public form", async (t) => {
  const port = await running(
    t,
    withCatalog(async () => {
      const error = new StoreError("conflict");
      error.created = { documentId: PRODUCT, folderId: FOLDER };
      throw error;
    }),
  );
  const response = await post(port);
  assert.equal(response.status, 201, response.body);
  const { code, message } = publicError(writeError(new StoreError("conflict")));
  assert.equal(code, "conflict");
  assert.deepEqual(response.json, {
    documentId: PRODUCT,
    folderId: FOLDER,
    iconDocumentId: null,
    icon: "none",
    incomplete: { code, message },
  });
});

test("a refusal before anything exists maps as for any command; no catalog create is 503", async (t) => {
  {
    const port = await running(
      t,
      withCatalog(async () => {
        throw new StoreError("not-found");
      }),
    );
    const response = await post(port);
    assert.equal(response.status, 404, response.body);
    assert.equal(response.json.code, "not-found");
  }
  {
    const port = await running(t, productAdapter(BASE));
    const response = await post(port);
    assert.equal(response.status, 503, response.body);
  }
});

// --- the service ---------------------------------------------------------

const ENTRY = Object.freeze({
  label: "Acme Automate",
  description: "No-code automation.",
  docs: "https://docs.example.com/automate",
  icon: "acme/automate",
  part: false,
  vendor: "acme",
  slug: "automate",
});

function service({ entry = ENTRY, readError = null, image = null } = {}) {
  const calls = [];
  const made = createProductFromCatalogService({
    store: {
      read: async (run) =>
        run({
          hostedCatalog: {
            image: async (args) => {
              calls.push(["image", args]);
              return image;
            },
          },
        }),
    },
    tenantId: TENANT,
    loadEngine: async () => ({
      ICON_INDEX: { "acme/automate": { path: "/icons/acme/automate.svg" } },
    }),
    catalog: {
      readEntry: async (args) => {
        calls.push(["entry", args]);
        if (readError) throw readError;
        return entry;
      },
    },
    projects: {
      checkCatalogBinding: async () => {},
      createProduct: async ({ input }) => {
        calls.push(["createProduct", input]);
        return {
          value: { document: { id: PRODUCT }, folder: { id: FOLDER } },
        };
      },
      completeProductFromCatalog: async ({ input }) => {
        calls.push(["complete", input]);
        return { value: { id: PRODUCT } };
      },
    },
    images: {
      createFromBytes: async ({ declaredType, bytes }) => {
        calls.push(["icon", declaredType, new TextDecoder().decode(bytes)]);
        return { value: { id: ICON } };
      },
    },
    releaseIcon: async (path) => {
      calls.push(["release", path]);
      return path === "/icons/acme/automate.svg"
        ? new TextEncoder().encode("<svg/>")
        : null;
    },
  });
  const create = (input = BODY) =>
    made.createProductFromCatalog({ actor, input, requestId: "req-1" });
  return { create, calls };
}

test("the service names the product after the entry and takes its shipped icon", async () => {
  const { create, calls } = service();
  assert.deepEqual(await create(), {
    documentId: PRODUCT,
    folderId: FOLDER,
    iconDocumentId: ICON,
    icon: "own",
  });
  assert.deepEqual(calls, [
    ["entry", { actor, name: "acme/automate", scope: "public" }],
    ["release", "/icons/acme/automate.svg"],
    [
      "createProduct",
      {
        parentFolderId: FOLDER,
        name: "Acme Automate",
        slug: "automate",
        summary: "No-code automation.",
      },
    ],
    ["icon", "image/svg+xml", "<svg/>"],
    [
      "complete",
      {
        catalog: "catalog/acme/automate",
        iconDocumentId: ICON,
        help: "https://docs.example.com/automate",
      },
    ],
  ]);
});

test("the service takes an uploaded catalog image, and makes no icon for an entry without one", async () => {
  {
    const { create, calls } = service({
      entry: { ...ENTRY, icon: "custom/automate-logo" },
      image: {
        name: "automate-logo",
        mediaType: "image/png",
        bytes: Buffer.from("png"),
      },
    });
    assert.equal((await create()).icon, "own");
    assert.deepEqual(calls[1], [
      "image",
      { tenantId: TENANT, name: "automate-logo" },
    ]);
    assert.deepEqual(
      calls.find(([kind]) => kind === "icon"),
      ["icon", "image/png", "png"],
    );
  }
  for (const icon of ["kind/service", "custom/gone", undefined]) {
    const { create, calls } = service({
      entry: { ...ENTRY, icon, description: undefined, docs: undefined },
    });
    const made = await create();
    assert.equal(made.icon, "catalog", String(icon));
    assert.equal(made.iconDocumentId, null);
    assert.ok(!calls.some(([kind]) => kind === "icon"), String(icon));
    const created = calls.find(([kind]) => kind === "createProduct")[1];
    assert.ok(!("summary" in created), "no description, no summary");
    assert.equal(calls.find(([kind]) => kind === "complete")[1].help, null);
  }
});

test("the service refuses an unknown entry, a part and a mismatched entry as not found, and a bad request first", async () => {
  const notFound = (error) => error.code === "not-found";
  const unknown = Object.assign(new Error("Unknown entry."), {
    name: "CatalogError",
    status: 404,
  });
  await assert.rejects(service({ readError: unknown }).create(), notFound);
  await assert.rejects(
    service({ entry: { ...ENTRY, part: true } }).create(),
    notFound,
  );
  await assert.rejects(
    service({ entry: { ...ENTRY, slug: "other" } }).create(),
    notFound,
  );
  // Any other catalog failure is not hidden.
  const broken = new Error("down");
  await assert.rejects(
    service({ readError: broken }).create(),
    (error) => error === broken,
  );
  for (const input of [
    { ...BODY, catalog: "catalog/acme" },
    { ...BODY, catalog: "catalog/parts/acme/x/y" },
    { ...BODY, parentFolderId: "nope" },
    { ...BODY, extra: 1 },
    { parentFolderId: FOLDER },
  ]) {
    const { create, calls } = service();
    await assert.rejects(
      create(input),
      (error) => error.code === "invalid-input",
      JSON.stringify(input),
    );
    assert.deepEqual(calls, [], JSON.stringify(input));
  }
});

// --- the shipped icon reader ---------------------------------------------

test("the shipped icon reader reads only a shipped icon's file below its root", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "atlas-icons-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "acme"));
  await writeFile(join(root, "acme", "automate.svg"), "<svg/>");
  await writeFile(join(root, "secret.svg"), "<svg>secret</svg>");
  await symlink(join(root, "secret.svg"), join(root, "acme", "link.svg"));
  await mkdir(join(root, "acme", "dir.svg"));
  await writeFile(
    join(root, "acme", "huge.svg"),
    Buffer.alloc(1024 * 1024 + 1, 32),
  );
  const read = releaseIconReader(root);
  assert.equal(
    new TextDecoder().decode(await read("/icons/acme/automate.svg")),
    "<svg/>",
  );
  for (const path of [
    "/icons/acme/link.svg",
    "/icons/acme/dir.svg",
    "/icons/acme/huge.svg",
    "/icons/acme/missing.svg",
    "/icons/missing/automate.svg",
    "/icons/../secret.svg",
    "/icons/acme/../secret.svg",
    "/icons/secret.svg",
    "/icons/acme/automate.png",
    "icons/acme/automate.svg",
    "/icons/Acme/automate.svg",
    undefined,
  ])
    assert.equal(await read(path), null, String(path));
  assert.equal(await releaseIconReader(null)("/icons/acme/automate.svg"), null);
});
