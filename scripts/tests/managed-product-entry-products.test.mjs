// DG-337: GET /api/catalog/all binds products from the catalog base it already holds; it reads
// the stored sources and images once, not again for the product view. Only `entryProducts` is
// imported here (the view's own tests are in managed-product-catalog-view.test.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entryProducts } from "../../server/managed/product-catalog.mjs";

const PRODUCT = "kind: product\nname: Widget\ncatalog: catalog/acme/widget\n";
const base = (over = {}) =>
  Object.freeze({
    seeded: true,
    hierarchyText: null,
    vendors: new Map([["acme", "widget: {}\n"]]),
    ...over,
  });
const fakes = () => {
  const reads = [];
  const tx = {
    hostedCatalog: {
      read: async () => {
        reads.push("read");
        return { sources: [] };
      },
    },
    products: {
      publicProfiles: async () => [
        { documentId: "d1", publicationId: "p1", text: PRODUCT, title: "T" },
      ],
    },
  };
  const c = {
    settings: { tenantId: "t" },
    load: async () => ({ documents: { d1: { headRevisionId: "r" } } }),
    decide: () => {},
  };
  return { tx, c, reads };
};

test("with a base, no stored source is read and the entry binds", async () => {
  const { tx, c, reads } = fakes();
  const bound = await entryProducts(tx, c, {}, { now: 0 }, base());
  assert.deepEqual(reads, []);
  assert.equal(bound.get("acme/widget").documentId, "d1");
});

test("without a base the stored sources are read once (unchanged)", async () => {
  const { tx, c, reads } = fakes();
  const bound = await entryProducts(tx, c, {}, { now: 0 });
  assert.deepEqual(reads, ["read"]);
  assert.equal(bound.get("acme/widget").documentId, "d1");
});

test("a catalog/<folders>/<slug> reference resolves through the base's hierarchy", async () => {
  const { tx, c, reads } = fakes();
  tx.products.publicProfiles = async () => [
    {
      documentId: "d1",
      publicationId: "p1",
      text: "kind: product\nname: Widget\ncatalog: catalog/acme/compute/vm/widget\n",
      title: "T",
    },
    {
      documentId: "d2",
      publicationId: "p2",
      text: "kind: product\nname: Gone\ncatalog: catalog/acme/storage/widget\n",
      title: "U",
    },
  ];
  const hierarchyText =
    "version: 1\nfolders:\n  acme/compute: Compute\n  acme/compute/vm: VMs\nentries:\n  acme/widget: acme/compute/vm\n";
  const bound = await entryProducts(
    tx,
    c,
    {},
    { now: 0 },
    base({ hierarchyText }),
  );
  assert.deepEqual(reads, []);
  assert.deepEqual([...bound.keys()], ["acme/widget"]);
  assert.equal(bound.get("acme/widget").documentId, "d1");
  // Without the hierarchy the folder path names no entry.
  const flat = await entryProducts(tx, c, {}, { now: 0 }, base());
  assert.deepEqual([...flat.keys()], []);
});

test("the bound products' facts rows are prefetched in one set read before any is decided", async () => {
  const { tx, c } = fakes(),
    calls = [],
    tenantId = "00000000-0000-4000-8000-000000000001",
    budget = {
      nodes: 1,
      edges: 2,
      rawBytes: 3,
      catalogMetadataBytes: 4,
      metadataBytes: "5",
      assetBytes: 6,
    };
  c.settings.tenantId = tenantId;
  const load = c.load;
  c.load = async (...args) => (calls.push("load"), load(...args));
  tx.products.publicProfiles = async () => [
    { documentId: "d1", publicationId: "p1", text: PRODUCT, title: "T" },
    { documentId: "d1", publicationId: "p1", text: PRODUCT, title: "T" },
    {
      documentId: "d3",
      publicationId: "p3",
      text: "kind: product\n",
      title: "V",
    },
  ];
  tx.readModels = {
    withMetadataBudget(v) {
      assert.deepEqual(v, { maxBytes: "5", repeatable: true, shared: true });
      return {
        documents: {
          async prefetchRecords(input) {
            calls.push(["prefetch", input]);
          },
        },
      };
    },
  };
  await entryProducts(tx, c, {}, { now: 0, readBudget: budget }, base());
  assert.deepEqual(calls, [
    [
      "prefetch",
      {
        tenantId,
        ids: ["d1"],
        budget: {
          nodes: "1",
          edges: "2",
          rawBytes: "3",
          catalogMetadataBytes: "4",
          metadataBytes: "5",
          assetBytes: "6",
        },
      },
    ],
    "load",
  ]);
});

test("bound products enter the folder tree once, before their facts rows", async () => {
  const tenantId = "00000000-0000-4000-8000-000000000001";
  const budget = {
    nodes: 1,
    edges: 2,
    rawBytes: 3,
    catalogMetadataBytes: 4,
    metadataBytes: "5",
    assetBytes: 6,
  };
  const run = async (folders) => {
    const { tx, c } = fakes(),
      calls = [];
    c.settings.tenantId = tenantId;
    const load = c.load;
    c.load = async (...args) => (calls.push("load"), load(...args));
    tx.products.publicProfiles = async () =>
      folders.map((folderId, i) => ({
        documentId: `d${i}`,
        folderId,
        publicationId: `p${i}`,
        text: `kind: product\nname: W${i}\ncatalog: catalog/acme/w${i}\n`,
        title: "T",
      }));
    tx.readModels = {
      withMetadataBudget: () => ({
        folders: {
          async prefetchTree(input) {
            calls.push(["tree", input]);
          },
        },
        documents: {
          async prefetchRecords() {
            calls.push("records");
          },
        },
      }),
    };
    await entryProducts(tx, c, {}, { now: 0, readBudget: budget }, base());
    return calls;
  };
  // DG-337 M: each product's own folder was read by its load, two statements a product.
  assert.deepEqual(await run(["f1", "f2", "f2"]), [
    ["tree", { tenantId, maxFolders: 5000 }],
    "records",
    "load",
    "load",
    "load",
  ]);
  // One product: the tree also answers its ancestry and area walks.
  assert.deepEqual(await run(["f1"]), [
    ["tree", { tenantId, maxFolders: 5000 }],
    "records",
    "load",
  ]);
});

test("with a store, entryProducts answers the same on every call and follows a renamed text", async () => {
  const { tx, c } = fakes();
  c.store = {};
  const once = await entryProducts(tx, c, {}, { now: 0 }, base());
  const twice = await entryProducts(tx, c, {}, { now: 0 }, base());
  assert.deepEqual([...twice], [...once]);
  assert.deepEqual(once.get("acme/widget"), {
    documentId: "d1",
    name: "Widget",
  });
  tx.products.publicProfiles = async () => [
    {
      documentId: "d1",
      publicationId: "p2",
      text: PRODUCT.replace("Widget", "Gadget"),
      title: "T",
    },
    // No name: the title answers, as before.
    {
      documentId: "d2",
      publicationId: "p3",
      text: "kind: product\ncatalog: catalog/acme/other\n",
      title: "Titled",
    },
  ];
  const renamed = await entryProducts(tx, c, {}, { now: 0 }, base());
  assert.deepEqual(renamed.get("acme/widget"), {
    documentId: "d1",
    name: "Gadget",
  });
  assert.deepEqual(renamed.get("acme/other"), {
    documentId: "d2",
    name: "Titled",
  });
});
