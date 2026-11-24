/**
 * DG-256 (RS-22 contract §11): the product tools and the product file guide.
 * The tools are thin wrappers over the product services the
 * `/api/v1/products` routes use; these tests pin what they forward (the
 * person, the tree arguments, `revisionKind: "mcp"`), what they refuse by
 * schema and how a service refusal maps. The guide's example must be a
 * valid product file and its key list the profile table's. DG-258:
 * `product_uses` pages the route's sealed cursor and keeps the first page's
 * counts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { instructionsFor } from "../../server/managed/mcp/protocol.mjs";
import { PRODUCT_GUIDE } from "../../server/managed/mcp/product-guide.mjs";
import { attributeProblems } from "../../server/managed/product-attributes.mjs";
import { AUTHORING_RULES } from "../../server/authoring-guidance.mjs";
import {
  inspectProfileDescriptor,
  profileTable,
} from "../../server/managed/profile-descriptor.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ETAG = `"${"a".repeat(43)}"`;
const now = Date.now();
const actor = {
  id: ID(100),
  tenantId: TENANT,
  objectId: ID(900),
  sessionId: ID(901),
  sessionVersion: "1",
  identityVersion: "1",
  verifiedAt: now - 1,
  expiresAt: now + 3600000,
  writableUntil: now + 3600000,
  eligible: true,
  complete: true,
  groupIds: [],
};
const requestId = ID(999);
const ORIGIN = "https://atlas.example.test";
const NEXT = `"${"n".repeat(43)}"`;

/** DG-257: each editing tool, its service, valid arguments and the body it sends. */
const EDIT_TOOLS = [
  [
    "product_set_default",
    "setProductDefault",
    { kind: "illustration", targetDocumentId: ID(3) },
    { kind: "illustration", documentId: ID(3) },
  ],
  [
    "product_people_set",
    "setProductPeople",
    { category: "specialist", subjects: [ID(4), ID(5)] },
    { category: "specialist", subjects: [ID(4), ID(5)] },
  ],
  [
    "product_children_set",
    "setProductChildren",
    { documentIds: [ID(6)] },
    { documentIds: [ID(6)] },
  ],
  [
    "product_gallery_set",
    "setProductGallery",
    { documentIds: [] },
    { documentIds: [] },
  ],
  // DG-314: merge is forwarded only when given; dryRun only when true.
  [
    "product_attributes_set",
    "setProductAttributes",
    { attributes: { tier: "gold", regions: ["EU", "US"] }, merge: true },
    { attributes: { tier: "gold", regions: ["EU", "US"] }, merge: true },
  ],
  [
    "product_catalog_set",
    "setProductCatalog",
    { catalog: "catalog/quark/automate" },
    { catalog: "catalog/quark/automate" },
  ],
];

function fakeProducts(overrides = {}) {
  const calls = [];
  const method = (name, value) => async (argument) => {
    calls.push([name, argument]);
    if (overrides[name]) return overrides[name](argument);
    return structuredClone(value);
  };
  const products = {
    pagination: createCursorPagination(
      createCursorCodec({ keys: [{ id: "unit", key: Buffer.alloc(32, 9) }] }),
    ),
    tenantId: TENANT,
    productUses: method("productUses", {
      items: [],
      nextPosition: null,
      exhausted: true,
      policyVersion: "7",
    }),
    listProducts: method("listProducts", {
      tree: [{ folderId: ID(10), documentId: ID(2), name: "Cloud" }],
    }),
    getProduct: method("getProduct", {
      value: { id: ID(2), kind: "product", etag: ETAG },
      etag: ETAG,
    }),
    createProduct: method("createProduct", {
      value: {
        folder: { id: ID(50) },
        document: { id: ID(51), kind: "product" },
        extra: "not returned",
      },
      etag: ETAG,
    }),
    // DG-257: the edits answer the resolved product with its new etag.
    ...Object.fromEntries(
      EDIT_TOOLS.map(([, service]) => [
        service,
        method(service, {
          value: { id: ID(2), kind: "product", etag: NEXT },
          etag: NEXT,
        }),
      ]),
    ),
  };
  return { products, calls };
}

const toolsWith = (products, options = {}) =>
  new Map(
    createManagedTools({ products, ...options }).map((tool) => [
      tool.name,
      tool,
    ]),
  );

const PRODUCT_TOOLS = [
  "product_list",
  "product_get",
  "product_create",
  "product_uses",
];

test("the product tools exist only with a product adapter", () => {
  const without = toolsWith(undefined);
  for (const name of PRODUCT_TOOLS) assert.equal(without.has(name), false);
  const { products } = fakeProducts();
  const tools = toolsWith(products);
  for (const name of PRODUCT_TOOLS) assert.equal(tools.has(name), true, name);
  assert.equal(tools.get("product_list").write, false);
  assert.equal(tools.get("product_get").write, false);
  assert.equal(tools.get("product_create").write, true);
  assert.equal(tools.get("product_uses").write, false);
});

const usage = (n, via) => ({
  documentId: ID(n),
  kind: "diagram",
  title: `Uses ${n}`,
  latest: true,
  published: false,
  via,
  productDocumentId: ID(2),
});
const COUNTS = {
  product: { count: 1, capped: false },
  catalog: { count: 0, capped: false },
  asset: { count: 100, capped: true },
};

test("product_uses pages the route's sealed cursor, keeps the first page's counts and binds its filters", async () => {
  const { products, calls } = fakeProducts({
    productUses: ({ position }) =>
      position
        ? {
            items: [usage(4, "asset")],
            nextPosition: null,
            exhausted: true,
            policyVersion: "7",
          }
        : {
            items: [usage(3, "product")],
            nextPosition: { after: 1 },
            exhausted: false,
            policyVersion: "7",
            counts: COUNTS,
          },
  });
  const uses = toolsWith(products).get("product_uses");
  const args = { documentId: ID(2), subproducts: true, limit: 1 };
  const first = await uses.run({ actor, args, requestId });
  assert.deepEqual(first.items, [usage(3, "product")]);
  assert.deepEqual(first.counts, COUNTS);
  assert.equal(typeof first.nextCursor, "string");
  assert.deepEqual(calls[0], [
    "productUses",
    {
      actor,
      documentId: ID(2),
      subproducts: true,
      via: null,
      position: null,
      limit: 1,
    },
  ]);
  const second = await uses.run({
    actor,
    args: { ...args, cursor: first.nextCursor },
    requestId,
  });
  assert.deepEqual(second, { items: [usage(4, "asset")], nextCursor: null });
  assert.deepEqual(calls[1][1].position, { after: 1 });
  // The cursor binds the product, subproducts and via: another refuses it.
  for (const other of [
    { documentId: ID(2), subproducts: false },
    { documentId: ID(2), subproducts: true, via: "asset" },
    { documentId: ID(5), subproducts: true },
  ])
    await assert.rejects(
      uses.run({
        actor,
        args: { ...other, cursor: first.nextCursor },
        requestId,
      }),
      JSON.stringify(other),
    );
  assert.equal(calls.length, 2);
  // Defaults: no sub-products, every via.
  await uses.run({
    actor,
    args: { documentId: ID(2), via: "catalog" },
    requestId,
  });
  assert.deepEqual(calls.at(-1)[1], {
    actor,
    documentId: ID(2),
    subproducts: false,
    via: "catalog",
    position: null,
    limit: 50,
  });
});

test("product_uses refuses by schema what the route refuses", () => {
  const { products } = fakeProducts();
  const validate = compileInput(
    toolsWith(products).get("product_uses").inputSchema,
  ).validate;
  for (const good of [
    { documentId: ID(2) },
    { documentId: ID(2), subproducts: false, via: "asset", limit: 100 },
  ])
    assert.equal(validate(good), true, JSON.stringify(good));
  for (const bad of [
    {},
    { documentId: "product" },
    { documentId: ID(2), subproducts: "true" },
    { documentId: ID(2), via: "embed" },
    { documentId: ID(2), limit: 0 },
    { documentId: ID(2), limit: 101 },
    { documentId: ID(2), cursor: "" },
    { documentId: ID(2), extra: 1 },
  ])
    assert.equal(validate(bad), false, JSON.stringify(bad));
});

test("product_list forwards the person and only the tree arguments given", async () => {
  const { products, calls } = fakeProducts();
  const list = toolsWith(products).get("product_list");
  const all = await list.run({ actor, args: {}, requestId });
  assert.deepEqual(all, {
    tree: [{ folderId: ID(10), documentId: ID(2), name: "Cloud" }],
  });
  assert.deepEqual(calls.at(-1), ["listProducts", { actor }]);
  await list.run({
    actor,
    args: { rootFolderId: ID(10), depth: 2 },
    requestId,
  });
  assert.deepEqual(calls.at(-1), [
    "listProducts",
    { actor, rootFolderId: ID(10), depth: 2 },
  ]);
  const validate = compileInput(list.inputSchema).validate;
  assert.equal(validate({ depth: 16 }), true);
  for (const bad of [
    { depth: 0 },
    { depth: 17 },
    { depth: 1.5 },
    { rootFolderId: "root" },
    { cursor: "x" },
  ])
    assert.equal(validate(bad), false, JSON.stringify(bad));
});

test("product_get adds the view address; product_create returns folder, document and etag as an MCP revision", async () => {
  const { products, calls } = fakeProducts();
  const tools = toolsWith(products, { appOrigin: ORIGIN });
  const read = await tools
    .get("product_get")
    .run({ actor, args: { documentId: ID(2) }, requestId });
  assert.equal(read.etag, ETAG);
  assert.equal(read.viewUrl, `${ORIGIN}/#m/doc/${ID(2)}`);
  assert.equal(read.canvasUrl, undefined);
  assert.deepEqual(calls.at(-1), ["getProduct", { actor, documentId: ID(2) }]);
  const created = await tools.get("product_create").run({
    actor,
    args: {
      parentFolderId: ID(1),
      name: "Quark Cloud",
      slug: "quark-cloud",
      summary: "One platform",
    },
    requestId,
  });
  assert.deepEqual(created, {
    folder: { id: ID(50) },
    document: { id: ID(51), kind: "product" },
    etag: ETAG,
  });
  assert.deepEqual(calls.at(-1), [
    "createProduct",
    {
      actor,
      input: {
        parentFolderId: ID(1),
        name: "Quark Cloud",
        slug: "quark-cloud",
        summary: "One platform",
      },
      requestId,
      revisionKind: "mcp",
    },
  ]);
  // Without a configured origin nothing is invented.
  const plain = await toolsWith(products)
    .get("product_get")
    .run({ actor, args: { documentId: ID(2) }, requestId });
  assert.equal(Object.hasOwn(plain, "viewUrl"), false);
});

test("product_create refuses by schema what the service never takes", () => {
  const { products } = fakeProducts();
  const tools = toolsWith(products);
  const create = compileInput(tools.get("product_create").inputSchema).validate;
  const valid = { parentFolderId: ID(1), name: "Cloud", slug: "cloud" };
  assert.equal(create(valid), true);
  assert.equal(create({ ...valid, summary: "x".repeat(1000) }), true);
  for (const bad of [
    { ...valid, catalog: "catalog/quark/cloud" },
    { ...valid, children: [] },
    { ...valid, slug: "Quark Cloud" },
    { ...valid, name: "" },
    { ...valid, summary: "x".repeat(1001) },
    { name: "Cloud", slug: "cloud" },
    { ...valid, parentFolderId: "products" },
  ])
    assert.equal(create(bad), false, JSON.stringify(bad));
  assert.deepEqual(
    Object.keys(tools.get("product_create").inputSchema.properties).sort(),
    // DG-315: editLive, as on every change in Public (public-edit.mjs).
    // DG-343 (D4c): idempotencyKey, as on every write.
    ["editLive", "idempotencyKey", "name", "parentFolderId", "slug", "summary"],
  );
});

test("a service refusal maps as the route's", () => {
  const { products } = fakeProducts();
  const tools = toolsWith(products);
  for (const name of PRODUCT_TOOLS) {
    const mapped = tools.get(name).mapError(new StoreError("not-found"));
    assert.equal(mapped.status, 404, name);
  }
  const taken = tools
    .get("product_create")
    .mapError(new StoreError("conflict"));
  assert.equal(taken.status, 409);
});

test("the product editing tools are writes that exist only with a product adapter", () => {
  const without = toolsWith(undefined);
  const { products } = fakeProducts();
  const tools = toolsWith(products);
  for (const [name] of EDIT_TOOLS) {
    assert.equal(without.has(name), false, name);
    assert.equal(tools.get(name)?.write, true, name);
  }
});

test("each product editing tool forwards the person, the etag as If-Match and its body as an MCP revision", async () => {
  const { products, calls } = fakeProducts();
  const tools = toolsWith(products, { appOrigin: ORIGIN });
  for (const [name, service, args, input] of EDIT_TOOLS) {
    const value = await tools.get(name).run({
      actor,
      args: { documentId: ID(2), etag: ETAG, ...args },
      requestId,
    });
    assert.deepEqual(
      calls.at(-1),
      [
        service,
        {
          actor,
          documentId: ID(2),
          input,
          ifMatch: ETAG,
          requestId,
          revisionKind: "mcp",
        },
      ],
      name,
    );
    assert.equal(value.etag, NEXT, name);
    assert.equal(value.viewUrl, `${ORIGIN}/#m/doc/${ID(2)}`, name);
  }
  // Clearing a default sends a null document.
  await tools.get("product_set_default").run({
    actor,
    args: {
      documentId: ID(2),
      etag: ETAG,
      kind: "icon",
      targetDocumentId: null,
    },
    requestId,
  });
  assert.deepEqual(calls.at(-1)[1].input, { kind: "icon", documentId: null });
  // DG-311: a catalog icon sends `catalog` and no documentId.
  await tools.get("product_set_default").run({
    actor,
    args: {
      documentId: ID(2),
      etag: ETAG,
      kind: "icon",
      catalog: "catalog/quark/quark-sense",
    },
    requestId,
  });
  assert.deepEqual(calls.at(-1)[1].input, {
    kind: "icon",
    catalog: "catalog/quark/quark-sense",
  });
});

test("the product editing tools refuse by schema what the routes refuse", () => {
  const { products } = fakeProducts();
  const tools = toolsWith(products);
  const ids = (n) => Array.from({ length: n }, (_, i) => ID(200 + i));
  const base = { documentId: ID(2), etag: ETAG };
  for (const [name, , args] of EDIT_TOOLS) {
    const validate = compileInput(tools.get(name).inputSchema).validate;
    assert.equal(validate({ ...base, ...args }), true, name);
    for (const bad of [
      args,
      { ...args, etag: ETAG },
      { ...args, documentId: ID(2) },
      { ...base, ...args, documentId: "product" },
      { ...base, ...args, extra: 1 },
    ])
      assert.equal(validate(bad), false, `${name} ${JSON.stringify(bad)}`);
  }
  const check = (name) => compileInput(tools.get(name).inputSchema).validate;
  const setDefault = check("product_set_default");
  for (const kind of ["icon", "illustration", "documentation", "presentation"])
    assert.equal(
      setDefault({ ...base, kind, targetDocumentId: ID(3) }),
      true,
      kind,
    );
  // DG-311: or a catalog entry for the icon.
  assert.equal(
    setDefault({ ...base, kind: "icon", catalog: "catalog/quark/quark-sense" }),
    true,
  );
  for (const bad of [
    { ...base, kind: "gallery", targetDocumentId: ID(3) },
    { ...base, kind: "icon", targetDocumentId: "icon.svg" },
    { ...base, kind: "icon", catalog: "foo/bar" },
    { ...base, kind: "icon", catalog: "catalog/quark/platform/mcp-server" },
    { ...base, kind: "icon", catalog: null },
  ])
    assert.equal(setDefault(bad), false, JSON.stringify(bad));
  // Neither, both, or a catalog for another kind pass the tool's schema (a
  // tool input schema has no top-level oneOf) and are the service's 400
  // (SetProductDefault's oneOf): the forwarded body keeps what was given.
  for (const loose of [
    { ...base, kind: "icon" },
    { ...base, kind: "icon", targetDocumentId: ID(3), catalog: "catalog/a/b" },
    { ...base, kind: "illustration", catalog: "catalog/a/b" },
  ])
    assert.equal(setDefault(loose), true, JSON.stringify(loose));
  const people = check("product_people_set");
  for (const bad of [
    { ...base, category: "Specialist", subjects: [] },
    { ...base, category: "x".repeat(33), subjects: [] },
    { ...base, category: "owner", subjects: [ID(4), ID(4)] },
    { ...base, category: "owner", subjects: ids(65) },
    // A subject is file text (contract §1); an unknown person is the save
    // check's 422, not a schema refusal. An empty one is refused here.
    { ...base, category: "owner", subjects: [""] },
  ])
    assert.equal(people(bad), false, JSON.stringify(bad).slice(0, 80));
  assert.equal(people({ ...base, category: "owner", subjects: ids(64) }), true);
  // DG-257: a directory identity, beside a person id; it names a user.
  const chosen = { type: "user", tenantId: ID(5), objectId: ID(6) };
  assert.equal(
    people({ ...base, category: "specialist", subjects: [ID(4), chosen] }),
    true,
  );
  assert.equal(
    people({
      ...base,
      category: "specialist",
      subjects: [{ ...chosen, type: "group" }],
    }),
    false,
  );
  const gallery = check("product_gallery_set");
  assert.equal(gallery({ ...base, documentIds: ids(64) }), true);
  assert.equal(gallery({ ...base, documentIds: ids(65) }), false);
  assert.equal(gallery({ ...base, documentIds: [ID(3), ID(3)] }), false);
  const children = check("product_children_set");
  assert.equal(children({ ...base, documentIds: ids(256) }), true);
  assert.equal(children({ ...base, documentIds: ids(257) }), false);
  assert.equal(children({ ...base, documentIds: ["sub"] }), false);
});

test("a product editing refusal maps as the routes'", () => {
  const { products } = fakeProducts();
  const tools = toolsWith(products);
  for (const [name] of EDIT_TOOLS)
    for (const [code, status] of [
      ["not-found", 404],
      ["forbidden", 403],
      ["precondition-failed", 412],
      ["invalid-input", 400],
    ])
      assert.equal(
        tools.get(name).mapError(new StoreError(code)).status,
        status,
        `${name} ${code}`,
      );
});

test("DG-314: dryRun is forwarded only when true and marks the answer", async () => {
  const { products, calls } = fakeProducts();
  const tools = toolsWith(products, { appOrigin: ORIGIN });
  for (const [name, , args, input] of EDIT_TOOLS.slice(-2)) {
    const tool = tools.get(name);
    const dry = await tool.run({
      actor,
      args: { documentId: ID(2), etag: ETAG, ...args, dryRun: true },
      requestId,
      state: {},
    });
    assert.deepEqual(calls.at(-1)[1].input, { ...input, dryRun: true }, name);
    assert.equal(dry.dryRun, true, name);
    assert.equal(dry.viewUrl, `${ORIGIN}/#m/doc/${ID(2)}`, name);
    const wet = await tool.run({
      actor,
      args: { documentId: ID(2), etag: ETAG, ...args, dryRun: false },
      requestId,
      state: {},
    });
    assert.deepEqual(calls.at(-1)[1].input, input, name);
    assert.equal("dryRun" in wet, false, name);
  }
  // Replace mode is the service's default: merge is not sent unless given.
  await tools.get("product_attributes_set").run({
    actor,
    args: { documentId: ID(2), etag: ETAG, attributes: {} },
    requestId,
    state: {},
  });
  assert.deepEqual(calls.at(-1)[1].input, { attributes: {} });
});

test("DG-314: a refused value is validation-failed with its JSON Pointer path and diagnostics", async () => {
  const problems = attributeProblems(
    { tier: "gold", "Bad Key": 1, regions: ["EU", Infinity] },
    { merge: false },
  );
  const refusal = Object.assign(new StoreError("invalid-content"), {
    diagnostics: problems.map(({ code, path, message }) => ({
      code,
      severity: "error",
      path,
      message,
    })),
  });
  const { products } = fakeProducts({
    setProductAttributes: () => {
      throw refusal;
    },
    setProductCatalog: () => {
      throw Object.assign(new StoreError("invalid-content"), {
        diagnostics: [
          {
            code: "ref-missing",
            severity: "error",
            path: "/catalog",
            message: "No such entry.",
          },
        ],
      });
    },
  });
  const tools = toolsWith(products);
  const attributes = tools.get("product_attributes_set");
  const state = {};
  await assert.rejects(
    attributes.run({
      actor,
      args: { documentId: ID(2), etag: ETAG, attributes: { tier: "gold" } },
      requestId,
      state,
    }),
    (error) => error === refusal,
  );
  const mapped = attributes.mapError(refusal);
  assert.equal(mapped.status, 422);
  assert.equal(mapped.code, "validation-failed");
  assert.match(mapped.message, /\/attributes\/Bad Key: /);
  assert.match(mapped.message, /\/attributes\/regions\/1: /);
  const extra = attributes.errorExtra(state);
  assert.equal(extra.path, "/attributes/Bad Key");
  assert.deepEqual(
    extra.diagnostics.map(({ path }) => path),
    ["/attributes/Bad Key", "/attributes/regions/1"],
  );
  const catalog = tools.get("product_catalog_set");
  const missing = {};
  await assert.rejects(
    catalog.run({
      actor,
      args: { documentId: ID(2), etag: ETAG, catalog: "catalog/quark/none" },
      requestId,
      state: missing,
    }),
  );
  assert.equal(catalog.errorExtra(missing).path, "/catalog");
  assert.equal(catalog.errorExtra(missing).diagnostics[0].code, "ref-missing");
  // Without diagnostics there is no path, and the ordinary mapping holds.
  assert.deepEqual(catalog.errorExtra({}), {});
  assert.equal(
    catalog.mapError(new StoreError("precondition-failed")).status,
    412,
  );
});

test("DG-314: the attribute and catalog tools refuse by schema what never reaches the service", () => {
  const { products } = fakeProducts();
  const tools = toolsWith(products);
  const base = { documentId: ID(2), etag: ETAG };
  const attributes = compileInput(
    tools.get("product_attributes_set").inputSchema,
  ).validate;
  for (const good of [
    { ...base, attributes: {} },
    { ...base, attributes: { a: null }, merge: true, dryRun: true },
  ])
    assert.equal(attributes(good), true, JSON.stringify(good));
  for (const bad of [
    { ...base, attributes: [] },
    { ...base, attributes: "tier" },
    { ...base, attributes: {}, merge: "yes" },
    { ...base, attributes: {}, dryRun: 1 },
    {
      ...base,
      attributes: Object.fromEntries(
        Array.from({ length: 129 }, (_, i) => [`k${i}`, i]),
      ),
    },
  ])
    assert.equal(attributes(bad), false, JSON.stringify(bad).slice(0, 80));
  const catalog = compileInput(
    tools.get("product_catalog_set").inputSchema,
  ).validate;
  assert.equal(catalog({ ...base, catalog: null }), true);
  for (const bad of [
    base,
    { ...base, catalog: "" },
    { ...base, catalog: "x".repeat(513) },
    { ...base, catalog: 7 },
    { ...base, catalog: null, merge: true },
  ])
    assert.equal(catalog(bad), false, JSON.stringify(bad).slice(0, 80));
});

test("DG-314: product_list forwards include and refuses unknown or repeated keys", async () => {
  const { products, calls } = fakeProducts();
  const list = toolsWith(products).get("product_list");
  await list.run({
    actor,
    args: { include: ["attributes", "defaults"] },
    requestId,
  });
  assert.deepEqual(calls.at(-1), [
    "listProducts",
    { actor, include: ["attributes", "defaults"] },
  ]);
  const validate = compileInput(list.inputSchema).validate;
  assert.equal(
    validate({ include: ["attributes", "gallery", "defaults"] }),
    true,
  );
  assert.equal(validate({ include: [] }), true);
  for (const bad of [
    { include: ["people"] },
    { include: ["gallery", "gallery"] },
    { include: "attributes" },
  ])
    assert.equal(validate(bad), false, JSON.stringify(bad));
});

// DG-333: moved from spec_guide to guide verb write.
test("guide offers the product guide only with the product tools", async () => {
  const plain = toolsWith(undefined).get("guide");
  assert.ok(!plain.inputSchema.properties.kind.enum.includes("product"));
  assert.doesNotMatch(
    plain.inputSchema.properties.kind.description,
    /\bproduct\b/,
  );
  const { products } = fakeProducts();
  const guide = toolsWith(products).get("guide");
  assert.ok(guide.inputSchema.properties.kind.enum.includes("product"));
  const value = await guide.run({
    actor,
    state: {},
    args: { verb: "write", kind: "product" },
    requestId,
  });
  assert.equal(value.kind, "product");
  assert.equal(value.example, PRODUCT_GUIDE.example);
  assert.deepEqual(value.keys, PRODUCT_GUIDE.keys);
});

test("the product guide's example is a valid product file using every key of the profile table", () => {
  const inspected = inspectProfileDescriptor("product", PRODUCT_GUIDE.example);
  assert.equal(inspected.valid, true, JSON.stringify(inspected.diagnostics));
  const table = profileTable("product").keys.map((entry) => entry.key);
  assert.deepEqual(Object.keys(PRODUCT_GUIDE.keys), table);
  assert.deepEqual(Object.keys(inspected.profile).sort(), [...table].sort());
  // The reuse order of the authoring skill (contract §11, brief).
  assert.match(
    PRODUCT_GUIDE.steps.join("\n"),
    /components, then products, then catalog entries, then custom/,
  );
});

test("the server's authoring rules keep the skills' reuse order: components, products, catalog, custom", () => {
  // Owner decision 2026-10-31: the hosted server instructions match the skills.
  assert.match(
    AUTHORING_RULES,
    /Mandatory reuse order[^\n]*: components, then products, then catalog, then custom\./,
  );
  const step = (n) =>
    AUTHORING_RULES.split("\n").find((line) => line.startsWith(`${n}. `)) ?? "";
  assert.match(step(1), /components first/);
  assert.match(step(2), /^2\. Existing products second/);
  assert.match(step(2), /product tree or with a reference search for products/);
  // Shared with servers that offer no product tools: it names none of them.
  assert.doesNotMatch(AUTHORING_RULES, /product_(list|get|create)/);
  assert.match(step(3), /BEFORE starting catalog discovery/);
  assert.match(step(3), /component or product can be used/);
  assert.match(
    step(4),
    /^4\. Only after ALL of these checks may an element be custom/,
  );
  assert.match(
    AUTHORING_RULES,
    /same order: components, then products, then catalog/,
  );
});

test("workspace_tree marks a product folder and names the product tools only with them", async () => {
  const { products } = fakeProducts();
  const plain = toolsWith(undefined).get("workspace_tree");
  assert.doesNotMatch(plain.description, /product_get/);
  const tree = toolsWith(products).get("workspace_tree");
  assert.match(tree.description, /product \{documentId, name, slug\}/);
  assert.match(tree.description, /product_list/);
});

test("the server instructions name the product tools only when they are offered", () => {
  const without = instructionsFor(["spec_validate"]);
  assert.doesNotMatch(without, /product_get|product_\*|kind product/);
  const withProducts = instructionsFor(["spec_validate", ...PRODUCT_TOOLS]);
  assert.match(
    withProducts,
    /Products: guide kind product, then the product_\* tools/,
  );
});
