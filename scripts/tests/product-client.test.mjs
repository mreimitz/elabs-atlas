/**
 * DG-256: the Products routes in the browser's data layer — the strict readers of
 * `ProductTree`, `ProductResolved` and the create answer (RS-22 contract §6), and the client's
 * `listProducts`, `getProduct` and `createProduct` requests, driven through a scripted fetch: no
 * network, no server. Each fixture is first checked against the contract schema, so the reader
 * is held to what the server may send.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  CSRF,
  documentBody,
  folder,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const product = await load("src/managed/product/product-guards.ts");
const { createManagedClient } = await load("src/managed/client.ts");

/** Each runner import has its own class, so the refusal is matched by name. */
const REFUSED = { name: "ManagedResponseError" };

const PM = { id: uuid(), displayName: "Ada Lovelace" };
const SPECIALIST = { id: uuid(), displayName: "Grace Hopper" };

function asset(overrides = {}) {
  return {
    documentId: uuid(),
    kind: "doc",
    title: "About Quark Sense",
    status: "published",
    publicationId: uuid(),
    headRevisionId: null,
    ...overrides,
  };
}

/** A default the reader may not open: the server names neither its kind nor its title. */
function restricted() {
  return asset({
    kind: null,
    title: null,
    status: "restricted",
    publicationId: null,
  });
}

function picture(overrides = {}) {
  return {
    ...asset({ kind: "image", title: "Screenshot" }),
    caption: null,
    alt: "The hub",
    credit: null,
    ...overrides,
  };
}

function node(overrides = {}) {
  return {
    folderId: uuid(),
    documentId: uuid(),
    name: "Quark Answers",
    slug: "quark-answers",
    summary: null,
    iconDocumentId: null,
    iconCatalog: null,
    catalog: null,
    childCount: 0,
    children: [],
    ...overrides,
  };
}

function resolved(overrides = {}) {
  const document = documentBody({ kind: "product", title: "Quark Sense" });
  return {
    document,
    etag: '"doc-1"',
    revisionId: document.headRevisionId,
    publicationId: null,
    product: {
      name: "Quark Sense",
      slug: "quark-sense",
      summary: "Analytics for everyone.",
      catalog: { reference: "quark/sense", bound: false, iconInSync: false },
      iconCatalog: null,
      defaults: {
        icon: asset({ kind: "image", title: "Sense icon" }),
        illustration: restricted(),
        documentation: asset(),
        presentation: null,
      },
      gallery: [picture({ caption: "The hub" }), picture()],
      children: [node()],
      parent: null,
      people: { "product-manager": [PM], specialist: [SPECIALIST, PM] },
      attributes: { vendor: "Quark", regions: ["emea", "apac"], ga: true },
    },
    diagnostics: [],
    ...overrides,
  };
}

test("a resolved product reads its defaults, pictures, people and attributes in order", () => {
  const body = resolved();
  validateManagedModel("ProductResolved", body);
  const value = product.parseProductResolved(body);
  assert.equal(value.etag, '"doc-1"');
  assert.equal(value.document.kind, "product");
  assert.equal(value.product.catalog.reference, "quark/sense");
  assert.equal(value.product.defaults.icon.title, "Sense icon");
  assert.equal(value.product.defaults.presentation, null);
  assert.equal(value.product.gallery[0].caption, "The hub");
  assert.equal(value.product.children[0].name, "Quark Answers");
  assert.deepEqual(
    value.product.people.map(([category, list]) => [
      category,
      list.map((person) => person.displayName),
    ]),
    [
      ["product-manager", ["Ada Lovelace"]],
      ["specialist", ["Grace Hopper", "Ada Lovelace"]],
    ],
  );
  assert.deepEqual(value.product.attributes, [
    ["vendor", "Quark"],
    ["regions", ["emea", "apac"]],
    ["ga", true],
  ]);
});

test("a restricted default (kind and title null) does not hide the product", () => {
  const body = resolved();
  // The contract allows it: a reader who may not open the illustration still reads the product.
  validateManagedModel("ProductResolved", body);
  const value = product.parseProductResolved(body);
  assert.deepEqual(value.product.defaults.illustration, {
    documentId: body.product.defaults.illustration.documentId,
    kind: null,
    title: null,
    status: "restricted",
    publicationId: null,
    headRevisionId: null,
  });
  const hiddenPicture = picture({
    kind: null,
    title: null,
    status: "restricted",
    publicationId: null,
    caption: null,
    alt: null,
  });
  const withPicture = resolved();
  withPicture.product.gallery = [hiddenPicture];
  validateManagedModel("ProductResolved", withPicture);
  assert.equal(
    product.parseProductResolved(withPicture).product.gallery[0].kind,
    null,
  );
});

test("a draft asset names its head revision; a server before contract 1.3.0 names none (DG-338)", () => {
  const body = resolved();
  const headRevisionId = uuid();
  body.product.defaults.documentation = asset({
    status: "draft",
    publicationId: null,
    headRevisionId,
  });
  body.product.gallery = [
    picture({ status: "draft", publicationId: null, headRevisionId }),
  ];
  validateManagedModel("ProductResolved", body);
  const value = product.parseProductResolved(body);
  assert.equal(
    value.product.defaults.documentation.headRevisionId,
    headRevisionId,
  );
  assert.equal(value.product.gallery[0].headRevisionId, headRevisionId);
  // An answer without the field (an older server) reads as "not named".
  const older = resolved();
  delete older.product.defaults.documentation.headRevisionId;
  delete older.product.gallery[0].headRevisionId;
  const read = product.parseProductResolved(older);
  assert.equal(read.product.defaults.documentation.headRevisionId, null);
  assert.equal(read.product.gallery[0].headRevisionId, null);
  // Not a revision id: refused.
  const bad = resolved();
  bad.product.defaults.documentation.headRevisionId = "head";
  assert.throws(() => product.parseProductResolved(bad));
});

test("a sub-product names its icon document's version; one before contract 1.6.0 names none (DG-338)", () => {
  const body = resolved();
  const iconDocumentId = uuid();
  const icon = asset({ documentId: iconDocumentId, kind: "image" });
  body.product.children = [node({ iconDocumentId, icon })];
  validateManagedModel("ProductResolved", body);
  const value = product.parseProductResolved(body);
  assert.deepEqual(value.product.children[0].icon, icon);
  // A sub-product whose icon the reader may not read names it restricted.
  const hidden = resolved();
  hidden.product.children = [
    node({
      iconDocumentId,
      icon: { ...restricted(), documentId: iconDocumentId },
    }),
  ];
  validateManagedModel("ProductResolved", hidden);
  assert.equal(
    product.parseProductResolved(hidden).product.children[0].icon.status,
    "restricted",
  );
  // An answer without the field (an older server), or null, reads as "not named".
  assert.equal(
    product.parseProductResolved(resolved()).product.children[0].icon,
    null,
  );
  const none = resolved();
  none.product.children = [node({ icon: null })];
  validateManagedModel("ProductResolved", none);
  assert.equal(
    product.parseProductResolved(none).product.children[0].icon,
    null,
  );
  // Not an asset: refused.
  const bad = resolved();
  bad.product.children = [node({ iconDocumentId, icon: { documentId: "x" } })];
  assert.throws(() => product.parseProductResolved(bad));
});

test("a reader of the publication alone reads the product without an ETag", () => {
  const body = resolved();
  const publicationId = uuid();
  const reader = resolved({
    etag: null,
    publicationId,
    document: {
      id: body.document.id,
      folderId: body.document.folderId,
      title: "Quark Sense",
      kind: "product",
      owner: PM,
      publicationId,
      publicationNumber: 1,
      publishedAt: "2026-10-26T12:00:00.000Z",
      displayMetadataStatus: "recorded",
    },
  });
  validateManagedModel("ProductResolved", reader);
  const read = product.parseProductResolved(reader);
  assert.equal(read.etag, null);
  assert.equal(read.document.owner.displayName, PM.displayName);
});

test("a resolved product refuses a deviating body", () => {
  const cases = [
    (b) => (b.extra = true),
    (b) => (b.product.extra = true),
    (b) => delete b.product.catalog,
    (b) => (b.product.defaults.extra = null),
    (b) => delete b.product.defaults.icon,
    (b) => (b.product.defaults.icon.kind = "robot"),
    (b) => (b.product.gallery[0].status = "hidden"),
    (b) => (b.product.people = { Specialists: [PM] }),
    (b) => (b.product.people.specialist = [{ id: uuid() }]),
    (b) => (b.product.attributes = { nested: { a: 1 } }),
    (b) => (b.product.attributes = { Vendor: "Quark" }),
    (b) => (b.product.children[0].childCount = -1),
    (b) => (b.etag = "no-quotes"),
    (b) => delete b.diagnostics,
  ];
  for (const change of cases) {
    const body = resolved();
    change(body);
    assert.throws(() => product.parseProductResolved(body), REFUSED);
  }
});

test("the product tree reads products and groups, parents before children", () => {
  const child = node({ name: "Quark Answers" });
  const body = {
    tree: [
      node({
        name: "Quark Sense",
        childCount: 1,
        children: [child],
        catalog: "quark/sense",
      }),
      {
        folderId: uuid(),
        name: "Partners",
        group: true,
        children: [node({ name: "Snowflake" })],
      },
    ],
  };
  validateManagedModel("ProductTree", body);
  const tree = product.parseProductTree(body);
  assert.equal(tree[0].children[0].name, "Quark Answers");
  assert.equal(tree[0].catalog, "quark/sense");
  assert.equal(tree[1].group, true);
  assert.equal(tree[1].children[0].name, "Snowflake");
  for (const bad of [
    { tree: [{ ...body.tree[1], group: false }] },
    { tree: [{ ...body.tree[1], extra: 1 }] },
    { tree: [node({ slug: "Quark Sense" })] },
    { tree: [], extra: true },
  ])
    assert.throws(() => product.parseProductTree(bad), REFUSED);
});

test("listProducts, getProduct and createProduct send the contract's requests", async () => {
  const parent = folder();
  const documentId = uuid();
  const created = {
    folder: folder({
      parentId: parent.id,
      profile: {
        kind: "product",
        documentId,
        name: "Quark Sense",
        slug: "quark-sense",
        iconDocumentId: null,
        iconCatalog: null,
        stage: null,
        type: null,
      },
      product: {
        documentId,
        name: "Quark Sense",
        slug: "quark-sense",
        iconDocumentId: null,
        iconCatalog: null,
        summary: null,
        catalog: null,
      },
    }),
    document: documentBody({
      id: documentId,
      kind: "product",
      title: "Quark Sense",
    }),
  };
  validateManagedModel("ProductCreated", created);
  const one = resolved();
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`GET /api/v1/products?root=${parent.id}&depth=2`]: () =>
      respond(200, { tree: [node()] }),
    [`GET /api/v1/products/${one.document.id}`]: () =>
      respond(200, one, { ETag: '"doc-1"' }),
    "POST /api/v1/products": () => respond(201, created),
  });
  const client = createManagedClient(fetcher);
  const listed = await client.listProducts({ root: parent.id, depth: 2 });
  assert.equal(listed[0].name, "Quark Answers");
  const got = await client.getProduct(one.document.id);
  assert.equal(got.product.name, "Quark Sense");
  const made = await client.createProduct({
    parentFolderId: parent.id,
    name: "Quark Sense",
    slug: "quark-sense",
    summary: "",
  });
  assert.equal(made.folder.profile.kind, "product");
  assert.equal(made.folder.product.documentId, documentId);
  const post = calls.find((c) => c.key === "POST /api/v1/products");
  // An empty summary is left out: the file carries no summary key.
  assert.deepEqual(JSON.parse(post.body), {
    parentFolderId: parent.id,
    name: "Quark Sense",
    slug: "quark-sense",
  });
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  // A non-canonical id is never sent.
  await assert.rejects(client.getProduct("not-an-id"));
});

test("productUses sends listProductUses and reads its page", async () => {
  const documentId = uuid();
  const count = { count: 1, capped: false };
  const page = {
    items: [
      {
        documentId: uuid(),
        kind: "diagram",
        title: "Landscape",
        latest: true,
        published: false,
        via: "catalog",
        productDocumentId: documentId,
      },
    ],
    nextCursor: "next-1",
    counts: { product: count, catalog: count, asset: { ...count, count: 0 } },
  };
  validateManagedModel("ProductUses", page);
  const { fetcher, calls } = scriptedFetch({
    [`GET /api/v1/products/${documentId}/uses?limit=10`]: () =>
      respond(200, page),
    [`GET /api/v1/products/${documentId}/uses?subproducts=true&cursor=next-1&limit=50`]:
      () => respond(200, { items: [], nextCursor: null }),
  });
  const client = createManagedClient(fetcher);
  const first = await client.productUses({ documentId, limit: 10 });
  assert.equal(first.items[0].via, "catalog");
  assert.equal(first.counts.catalog.count, 1);
  const next = await client.productUses({
    documentId,
    subproducts: true,
    cursor: "next-1",
    limit: 50,
  });
  assert.deepEqual(next, { items: [], nextCursor: null, counts: null });
  assert.equal(calls.length, 2);
  // A non-canonical id is never sent.
  await assert.rejects(client.productUses({ documentId: "../x" }));
  assert.equal(calls.length, 2);
});

test("DG-259: createProductFromCatalog sends the contract's request and reads every answer", async () => {
  const parentFolderId = uuid();
  const documentId = uuid();
  const folderId = uuid();
  const iconDocumentId = uuid();
  const answers = [
    { documentId, folderId, iconDocumentId, icon: "own" },
    { documentId, folderId, iconDocumentId: null, icon: "catalog" },
    {
      documentId,
      folderId,
      iconDocumentId: null,
      icon: "none",
      incomplete: { code: "conflict", message: "Conflict." },
    },
  ];
  for (const answer of answers)
    validateManagedModel("ProductFromCatalogCreated", answer);
  let next = 0;
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/products/from-catalog": () => respond(201, answers[next++]),
  });
  const client = createManagedClient(fetcher);
  const input = { parentFolderId, catalog: "catalog/quark/automate" };
  for (const answer of answers)
    assert.deepEqual(await client.createProductFromCatalog(input), answer);
  const post = calls.find(
    (c) => c.key === "POST /api/v1/products/from-catalog",
  );
  assert.deepEqual(JSON.parse(post.body), input);
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  // A body outside the contract is refused as a whole.
  const { fetcher: odd } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/products/from-catalog": () =>
      respond(201, { ...answers[0], icon: "maybe" }),
  });
  await assert.rejects(
    createManagedClient(odd).createProductFromCatalog(input),
  );
  await assert.rejects(
    client.createProductFromCatalog({ ...input, parentFolderId: "nope" }),
  );
});
