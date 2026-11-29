/**
 * DG-459: a starter product (`starter-product.mjs`) whose catalog entry another Public product
 * already binds. People renamed the starter's product, so its slug changed: the seed finds
 * nothing under the starter slug, and the create from the catalog entry is refused with
 * `product-catalog-bound`. That product is the starter:
 *
 * - the seed answers `existing` (naming that product when the tree shows it under the same
 *   entry, else no document) instead of throwing, so the run goes on and the item is recorded
 *   delivered, never retried;
 * - a sub-product whose parent's slug is gone finds its parent by the entry the parent binds;
 * - the walk records each parent step's catalog reference.
 *
 * No store: the services are doubles that record their calls.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  readStarterProducts,
  seedStarterProduct,
} from "../../server/managed/starter-product.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const PRODUCTS = "22222222-2222-4222-8222-222222222222";
const HOLDER = "33333333-3333-4333-8333-333333333333";
const HOLDER_FOLDER = "44444444-4444-4444-8444-444444444444";
const MADE = "55555555-5555-4555-8555-555555555555";
const MADE_FOLDER = "66666666-6666-4666-8666-666666666666";
const ENTRY = "catalog/acme/automate";
const actor = {
  id: "person",
  objectId: "77777777-7777-4777-8777-777777777777",
};

// The Public product people renamed: another slug, the starter's entry.
const renamed = {
  folderId: HOLDER_FOLDER,
  documentId: HOLDER,
  name: "Acme Automate Cloud",
  slug: "acme-automate-cloud",
  catalog: ENTRY,
  children: [],
};

/** The starter file `readStarterProducts` would read for this product. */
const starter = ({ slug, name, catalog, trail = [] }) => ({
  path: `products/${slug}/product.yaml`,
  group: "products",
  kind: "product",
  product: {
    raw: { name, slug, catalog, help: "https://docs.example.com/automate/" },
    trail,
    icon: null,
    entry: null,
  },
});

/**
 * Doubles of the services `seedStarterProduct` reaches, recording calls: the Products tree
 * `tree`, and a binding check that refuses `bound` (another Public product binds that entry).
 */
function doubles({ tree, bound = null }) {
  const calls = [];
  const approved = [];
  return {
    calls,
    approved,
    approve: async (doc) => approved.push(doc.documentId),
    services: {
      tenantId: TENANT,
      folders: {
        async create() {
          calls.push(["folder"]);
          throw new Error("no group in these cases");
        },
      },
      projects: {
        async listProducts({ rootFolderId, depth }) {
          calls.push(["list", rootFolderId, depth ?? null]);
          return { tree };
        },
        async checkCatalogBinding({ yaml }) {
          const reference = /catalog: (\S+)/.exec(yaml)?.[1];
          calls.push(["check", reference]);
          if (reference === bound)
            throw Object.assign(new StoreError("product-catalog-bound"), {
              reference,
            });
        },
        async createProduct({ input }) {
          calls.push(["createProduct", input.slug, input.parentFolderId]);
          return {
            value: { document: { id: MADE }, folder: { id: MADE_FOLDER } },
          };
        },
        async completeProductFromCatalog({ documentId, input }) {
          calls.push(["complete", documentId, input.catalog]);
          return { value: { id: documentId } };
        },
        async getProduct() {
          throw new StoreError("not-found");
        },
      },
      reads: {
        async authoringDocument({ documentId }) {
          return { documentId, publicationId: null };
        },
      },
      images: {
        async createFromBytes() {
          calls.push(["icon"]);
          throw new Error("no icon in these cases");
        },
      },
    },
  };
}

const seed = (d, file) =>
  seedStarterProduct({
    actor,
    file,
    productsFolderId: PRODUCTS,
    services: d.services,
    approve: d.approve,
  });

test("DG-459: a starter whose entry a renamed Public product binds is that product: existing, nothing written", async () => {
  const d = doubles({ tree: [renamed], bound: ENTRY });
  const answer = await seed(
    d,
    starter({ slug: "acme-automate", name: "Acme Automate", catalog: ENTRY }),
  );
  assert.deepEqual(answer, { result: "existing", documentId: HOLDER });
  // Refused before the first write: no product, no icon, no approval.
  assert.deepEqual(
    d.calls.filter(([name]) => name !== "list"),
    [["check", ENTRY]],
  );
  assert.deepEqual(d.approved, []);
});

test("DG-459: a holder the tree does not show under the same entry still answers existing, without a document", async () => {
  // The binding rule reads every live Public product; the tree may not show it (another
  // spelling of the entry, or a product the seeding person cannot read).
  const d = doubles({
    tree: [{ ...renamed, catalog: "catalog/acme/other" }],
    bound: ENTRY,
  });
  const answer = await seed(
    d,
    starter({ slug: "acme-automate", name: "Acme Automate", catalog: ENTRY }),
  );
  assert.deepEqual(answer, { result: "existing", documentId: null });
  assert.deepEqual(d.approved, []);
});

test("DG-459: a sub-product whose parent people renamed is created below the product that binds the parent's entry", async () => {
  const d = doubles({ tree: [renamed] });
  const answer = await seed(
    d,
    starter({
      slug: "acme-runner",
      name: "Acme Runner",
      catalog: "catalog/acme/runner",
      trail: [{ slug: "acme-automate", catalog: ENTRY }],
    }),
  );
  assert.deepEqual(answer, { result: "published", documentId: MADE });
  assert.deepEqual(
    d.calls.find(([name]) => name === "createProduct"),
    ["createProduct", "acme-runner", HOLDER_FOLDER],
  );
  assert.deepEqual(d.approved, [MADE]);

  // Without a catalog step (or no product binding it) it still waits for its parent.
  const waiting = doubles({ tree: [renamed] });
  assert.deepEqual(
    await seed(
      waiting,
      starter({
        slug: "acme-runner",
        name: "Acme Runner",
        catalog: "catalog/acme/runner",
        trail: [{ slug: "acme-automate", catalog: "catalog/acme/missing" }],
      }),
    ),
    { result: "skipped-dependency" },
  );
  assert.equal(
    waiting.calls.some(([name]) => name === "createProduct"),
    false,
  );
});

test("DG-459: the walk records a parent product's catalog reference in its sub-products' trail", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-starter-product-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const parent = join(dir, "products/acme-automate");
  await mkdir(join(parent, "acme-runner"), { recursive: true });
  await writeFile(
    join(parent, "product.yaml"),
    `name: Acme Automate\nslug: acme-automate\ncatalog: ${ENTRY}\n`,
  );
  await writeFile(
    join(parent, "acme-runner/product.yaml"),
    "name: Acme Runner\nslug: acme-runner\ncatalog: catalog/acme/runner\n",
  );
  const files = await readStarterProducts(dir);
  assert.deepEqual(
    files.map((f) => [f.path, f.product.trail]),
    [
      ["products/acme-automate/product.yaml", []],
      [
        "products/acme-automate/acme-runner/product.yaml",
        [{ slug: "acme-automate", catalog: ENTRY }],
      ],
    ],
  );
});
