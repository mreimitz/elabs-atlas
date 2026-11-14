/**
 * DG-259: a product created from a catalog entry (`product-from-catalog.mjs`).
 *
 * - within one search rank the exact name goes first (the organization's own platform entry
 *   case lives in its pack's checks);
 * - the icon bytes pass the Image upload's own check (`validateImageUpload`): a hostile SVG is
 *   refused before anything is read or written, and the product is then made without an icon of
 *   its own (`icon: "catalog"`);
 * - everything checkable is checked before the first write; a step 2 or 3 failure carries the
 *   created product's id, and the file never names an icon a failed step did not finish;
 * - a retry for an entry that already has a product is refused before anything is created;
 * - no route and no MCP tool reaches the server-held bytes path or the catalog completion.
 *
 * No store: the services are doubles that record their calls.
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createImageAssetServices } from "../../server/managed/image-asset-services.mjs";
import { createProductFromCatalog } from "../../server/managed/product-from-catalog.mjs";
import { inspectProfileDescriptor } from "../../server/managed/profile-descriptor.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { imageAssetAdapter } from "../../server/managed/routes/image-assets.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const TENANT = "11111111-1111-4111-8111-111111111111";
const FOLDER = "22222222-2222-4222-8222-222222222222";
const PRODUCT = "33333333-3333-4333-8333-333333333333";
const ICON = "44444444-4444-4444-8444-444444444444";
const actor = {
  tenantId: TENANT,
  objectId: "55555555-5555-4555-8555-555555555555",
};
const SVG = "image/svg+xml";
const svg = (body, attrs = "") =>
  new TextEncoder().encode(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"${attrs}>${body}</svg>`,
  );
const CLEAN = svg('<path d="M0 0h24v24H0z" fill="#009845"/>');
const HOSTILE = {
  script: svg("<script>alert(1)</script>"),
  onload: svg('<path d="M0 0h1v1z"/>', ' onload="alert(1)"'),
  "external href": svg(
    '<image href="https://evil.example/x.png" width="24" height="24"/>',
  ),
};

test("icon search: within one rank the exact name goes first; the rest keep their order", async () => {
  const { rankIconMatches } = await load("src/catalog/icon-search.ts");
  // Within one rank the exact name goes first; the rest keep their order.
  assert.deepEqual(
    rankIconMatches(
      [
        { label: "Beta Cloud", name: "x/b" },
        { label: "Beta", name: "x/exact" },
        { label: "Beta Two", name: "x/two", aliases: ["beta"] },
      ],
      "beta",
    ).map((e) => e.name),
    ["x/exact", "x/two", "x/b"],
  );
});

/** Image asset services over doubles that record every call past the upload check. */
function imageServices() {
  const calls = [];
  const record = (name, result) => async () => {
    calls.push(name);
    if (result instanceof Error) throw result;
    return result;
  };
  const images = createImageAssetServices({
    tenantId: TENANT,
    store: { transaction: record("transaction"), read: record("read") },
    byteStore: { put: record("byteStore.put") },
    contentServices: {
      save: record("save"),
      preparedCommands: {
        prepareCreateImage: record("prepareCreateImage"),
        execute: record("execute"),
      },
      // The first step past the check: stop there.
      authorizeCreate: record("authorizeCreate", new StoreError("forbidden")),
      createImage: record("createImage"),
    },
    readServices: { authoringDocument: record("authoringDocument") },
  });
  return { images, calls };
}

const fromBytes = (images, bytes) =>
  images.createFromBytes({
    actor,
    folderId: FOLDER,
    title: "Icon",
    alt: "Icon",
    declaredType: SVG,
    bytes,
    requestId: "req-1",
  });

test("createFromBytes: a hostile SVG is refused by the upload's own check before anything is read or written", async () => {
  for (const [name, bytes] of Object.entries(HOSTILE)) {
    const { images, calls } = imageServices();
    await assert.rejects(
      fromBytes(images, bytes),
      (error) => error.code === "invalid-upload" && error.upload?.ok === false,
      name,
    );
    assert.deepEqual(calls, [], `${name}: nothing read or written`);
  }
  // The control: clean bytes pass the check and reach the folder's create check.
  const { images, calls } = imageServices();
  await assert.rejects(fromBytes(images, CLEAN), { code: "forbidden" });
  assert.deepEqual(calls, ["authorizeCreate"]);
});

/** Project and image doubles for `createProductFromCatalog`, recording calls. */
function doubles({ icon = null, complete = null, holder = null } = {}) {
  const calls = [];
  const texts = [];
  return {
    calls,
    texts,
    services: {
      projects: {
        async checkCatalogBinding({ yaml }) {
          calls.push(["check", /catalog: (\S+)/.exec(yaml)?.[1]]);
          if (holder) throw holder;
        },
        async createProduct({ input }) {
          calls.push(["createProduct", input.slug]);
          return {
            value: { document: { id: PRODUCT }, folder: { id: FOLDER } },
          };
        },
        async completeProductFromCatalog({ documentId, input }) {
          calls.push(["complete", documentId, input.iconDocumentId]);
          if (complete) throw complete;
          texts.push(input);
          return { value: { id: documentId } };
        },
      },
      images: {
        async createFromBytes({ folderId }) {
          calls.push(["icon", folderId]);
          if (icon) throw icon;
          return { value: { id: ICON } };
        },
      },
    },
  };
}

const ENTRY = {
  catalog: "catalog/acme/automate",
  help: "https://docs.example.com/automate/",
  icon: { bytes: CLEAN, declaredType: SVG },
};
const INPUT = {
  parentFolderId: FOLDER,
  name: "Acme Automate",
  slug: "acme-automate",
};
const create = (services, extra = {}) =>
  createProductFromCatalog({
    actor,
    input: INPUT,
    entry: ENTRY,
    services,
    requestId: "req-2",
    ...extra,
  });

test("from a catalog entry: product, icon, then one revision naming entry, icon and help", async () => {
  const { services, calls, texts } = doubles();
  // The icon is announced before the revision names it (the seed publishes it there).
  const onIcon = async (id) => calls.push(["onIcon", id]);
  assert.deepEqual(await create(services, { onIcon }), {
    documentId: PRODUCT,
    folderId: FOLDER,
    iconDocumentId: ICON,
    icon: "own",
  });
  assert.deepEqual(calls, [
    ["check", ENTRY.catalog],
    ["createProduct", "acme-automate"],
    ["icon", FOLDER],
    ["onIcon", ICON],
    ["complete", PRODUCT, ICON],
  ]);
  assert.deepEqual(texts, [
    { catalog: ENTRY.catalog, iconDocumentId: ICON, help: ENTRY.help },
  ]);
});

test("from a catalog entry: an icon the upload check refuses leaves the product without one; the entry's icon shows", async () => {
  // The real check, through real image services, decides.
  const { images } = imageServices();
  const { services, calls } = doubles();
  const made = await create(
    { ...services, images },
    {
      entry: { ...ENTRY, icon: { bytes: HOSTILE.script, declaredType: SVG } },
      onIcon: async (id) => calls.push(["onIcon", id]),
    },
  );
  assert.equal(made.icon, "catalog");
  assert.equal(made.iconDocumentId, null);
  assert.deepEqual(calls, [
    ["check", ENTRY.catalog],
    ["createProduct", "acme-automate"],
    ["complete", PRODUCT, null],
  ]);
});

test("from a catalog entry: a step 2 failure names the created product and writes no icon reference", async () => {
  const { services, calls } = doubles({
    icon: new StoreError("store-unavailable"),
  });
  await assert.rejects(create(services), (error) => {
    assert.equal(error.code, "store-unavailable");
    assert.deepEqual(error.created, { documentId: PRODUCT, folderId: FOLDER });
    return true;
  });
  // The product file was never revised: it names no icon.
  assert.deepEqual(calls, [
    ["check", ENTRY.catalog],
    ["createProduct", "acme-automate"],
    ["icon", FOLDER],
  ]);
});

test("from a catalog entry: a step 3 failure names the created product", async () => {
  const { services } = doubles({ complete: new StoreError("conflict") });
  await assert.rejects(create(services), (error) => {
    assert.equal(error.code, "conflict");
    assert.deepEqual(error.created, { documentId: PRODUCT, folderId: FOLDER });
    return true;
  });
  const frozen = Object.freeze(new StoreError("conflict"));
  const { services: again } = doubles({ complete: frozen });
  await assert.rejects(create(again), (error) => {
    assert.equal(error.code, "conflict");
    assert.equal(error.cause, frozen, "a sealed error is wrapped, not lost");
    assert.equal(error.created.documentId, PRODUCT);
    return true;
  });
});

test("from a catalog entry: an invalid result or a bound entry is refused before anything is written", async () => {
  {
    const { services, calls } = doubles();
    await assert.rejects(
      create(services, { entry: { ...ENTRY, catalog: "not a reference" } }),
      (error) =>
        error.code === "invalid-content" && Array.isArray(error.diagnostics),
    );
    assert.deepEqual(calls, []);
  }
  {
    // A retry: the entry already has a product.
    const bound = Object.assign(new StoreError("product-catalog-bound"), {
      reference: ENTRY.catalog,
    });
    const { services, calls } = doubles({ holder: bound });
    await assert.rejects(create(services), (error) => error === bound);
    assert.deepEqual(calls, [["check", ENTRY.catalog]]);
  }
  // The finished file the checks stand for is a valid product.
  const { productFromCatalogText, newProductText } =
    await import("../../server/managed/product-text.mjs");
  const text = productFromCatalogText(newProductText(INPUT), {
    catalog: ENTRY.catalog,
    icon: ICON,
    help: ENTRY.help,
  });
  assert.equal(inspectProfileDescriptor("product", text).valid, true);
  assert.match(text, /catalog: catalog\/acme\/automate/);
  assert.match(text, new RegExp(`icon: ws/${ICON}`));
});

async function filesUnder(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await filesUnder(path)));
    else if (entry.name.endsWith(".mjs")) out.push(path);
  }
  return out;
}

test("no route and no MCP tool reaches the server-held bytes path or the catalog completion", async () => {
  const reached = [];
  for (const dir of ["server/managed/routes", "server/managed/mcp"])
    for (const file of await filesUnder(join(root, dir))) {
      const text = await readFile(file, "utf8");
      for (const name of [
        "createFromBytes",
        "completeProductFromCatalog",
        "checkCatalogBinding",
        // The starter seed's catalog append (review-services.mjs).
        "addCatalogEntry",
      ])
        if (text.includes(name))
          reached.push(`${file.slice(root.length)}: ${name}`);
    }
  assert.deepEqual(reached, []);
  // The image route's adapter carries the promotion alone.
  const adapter = imageAssetAdapter({
    imageAssets: { promote: async () => {}, createFromBytes: async () => {} },
  });
  assert.deepEqual(Object.keys(adapter), ["promoteImage"]);
});
