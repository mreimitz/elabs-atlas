/**
 * DG-259: the two ways in to "a product from a catalog entry", and what the person is told.
 *
 * - a catalog entry's menu offers "Create product from this entry" only for a vendor's own entry
 *   (never a part, never the icon-only glyphs) that no Public product binds yet, and only to
 *   those who create products in Public › Products; it makes the product there;
 * - the Products folder's Create menu offers "From catalog entry…" wherever it offers "New
 *   product…", after it;
 * - without a session (the probe failed) neither is offered;
 * - the toast after a create: a plain "Product created.", the catalog icon's note, or the
 *   incomplete create's message;
 * - the catalog chooser (the search modal on a local catalog source, DG-516) lists only the
 *   entries a product can be made from, reads nothing but the catalog, and finds them by name.
 *
 * Pure: no store is read and no request is made.
 */
// First: the client-only stores evaluate with their client snapshot.
import "./helpers/ssr-client-stores.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import * as fx from "./helpers/explorer-menus-fixtures.mjs";
import { folder, uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/product-from-catalog-ui-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const me = fx.personalRoot.ownerIds[0];
const personalDocuments = folder({
  name: "Documents",
  parentId: fx.personalRoot.id,
  ownerIds: [me],
});
const publicProducts = folder({
  name: "Products",
  parentId: fx.publicRoot.id,
  slot: "public-products",
});
const publicGroup = folder({ name: "Analytics", parentId: publicProducts.id });
const publicProjects = folder({
  name: "Projects",
  parentId: fx.publicRoot.id,
  slot: "public-projects",
});
const known = [
  ...fx.known,
  personalDocuments,
  publicProducts,
  publicGroup,
  publicProjects,
];

const entry = (name, more = {}) => {
  const [vendor, ...rest] = name.split("/");
  return {
    name,
    vendor,
    slug: rest.at(-1),
    label: `Label of ${name}`,
    tags: [],
    aliases: [],
    icon: name,
    curated: true,
    ...more,
  };
};
const vendorEntry = entry("acme/automate");
const part = entry("acme/sense-app", {
  part: { icon: "acme/sense", type: "service" },
});
const bound = entry("acme/stitch", {
  product: { documentId: uuid(), name: "Stitch" },
});
const glyph = entry("lucide/box");
const nested = entry("aws/compute/lambda");

const sets = (session) => ui.folderActionSets(session, fx.personalRoot.id);
const catalogItem = (e) => ({ kind: "catalog-entry", id: e.name, entry: e });

test("only a vendor's own, unbound entry may become a product", () => {
  assert.equal(ui.productFromEntryAllowed(vendorEntry), true);
  assert.equal(ui.productFromEntryAllowed(part), false, "a part");
  assert.equal(ui.productFromEntryAllowed(bound), false, "already bound");
  assert.equal(ui.productFromEntryAllowed(glyph), false, "the glyphs");
  // The server takes `catalog/<vendor>/<key>` only.
  assert.equal(ui.productFromEntryAllowed(nested), false, "a pack entry");
  assert.equal(
    ui.productFromEntryReference(vendorEntry),
    "catalog/acme/automate",
  );
});

test("an entry the folder tree shows under a longer path still becomes a product", () => {
  // The catalog's folder tree renames `acme/alerting` to its folder path and keeps the
  // vendor/slug identity as `legacyName`; the server takes `catalog/acme/alerting`.
  const moved = entry("acme/analytics/reporting/alerting", {
    legacyName: "acme/alerting",
    folder: "acme/analytics/reporting",
  });
  assert.equal(ui.productFromEntryAllowed(moved), true);
  assert.equal(ui.productFromEntryReference(moved), "catalog/acme/alerting");
  // Without the legacy name the folder still marks it as the vendor's own entry.
  const { legacyName: _, ...folderOnly } = moved;
  assert.equal(ui.productFromEntryAllowed(folderOnly), true);
});

test("the picker's choice of a moved entry is sent as its vendor/slug reference", () => {
  // The reference picker names a pick `catalog/<entry name>`, the folder path for a moved entry.
  const moved = entry("acme/analytics/reporting/alerting", {
    legacyName: "acme/alerting",
    folder: "acme/analytics/reporting",
  });
  const known = new Map([
    [moved.name, moved],
    [vendorEntry.name, vendorEntry],
  ]);
  const entryOf = (name) => known.get(name);
  assert.equal(
    ui.productFromPickedReference(`catalog/${moved.name}`, entryOf),
    "catalog/acme/alerting",
  );
  assert.equal(
    ui.productFromPickedReference("catalog/acme/automate", entryOf),
    "catalog/acme/automate",
  );
  // A name the catalog does not know goes unchanged, for the server to refuse.
  assert.equal(
    ui.productFromPickedReference("catalog/acme/unknown", entryOf),
    "catalog/acme/unknown",
  );
});

test("an entry's menu makes its product in Public › Products, for those who create there", () => {
  // An administrator creates products in Public › Products.
  assert.equal(
    ui.catalogProductFolder(known, sets(fx.sessions.admin))?.id,
    publicProducts.id,
  );
  assert.equal(
    ui.entryProductFolder(vendorEntry, known, sets(fx.sessions.admin))?.id,
    publicProducts.id,
  );
  // Never for a part or an entry a product binds already.
  for (const refused of [part, bound, glyph])
    assert.equal(
      ui.entryProductFolder(refused, known, sets(fx.sessions.admin)),
      null,
      refused.name,
    );
  // An employee reads Public: no product there, so no entry offers one.
  assert.equal(ui.catalogProductFolder(known, sets(fx.sessions.owner)), null);
  assert.equal(ui.catalogProductFolder(known, sets(fx.sessions.reader)), null);
  // Nor while Public › Products is not loaded.
  assert.equal(
    ui.catalogProductFolder(
      known.filter((f) => f.slot !== "public-products"),
      sets(fx.sessions.admin),
    ),
    null,
  );
});

test("without a session nothing offers a product from an entry", () => {
  // Without a session there are no Public folders.
  const local = ui.folderActionSets(null, null);
  assert.equal(ui.entryProductFolder(vendorEntry, [], local), null);
  assert.equal(ui.entryProductFolder(vendorEntry, known, local), null);
  const ids = ui
    .catalogItemEntries(catalogItem(vendorEntry), [], local)
    .map((e) => e.id);
  assert.deepEqual(ids, ["open-catalog"]);
});

test("the explorer's entry menu: Open on the Catalog page, then Create product from this entry", () => {
  const made = [];
  const create = (target, reference) => made.push([target.id, reference]);
  const menu = (e, session) =>
    ui.catalogItemEntries(catalogItem(e), known, sets(session), {}, create);
  const entries = menu(vendorEntry, fx.sessions.admin);
  assert.deepEqual(
    entries.map((e) => e.id),
    ["open-catalog", "create-product"],
  );
  const offer = entries[1];
  assert.equal(offer.label, "Create product from this entry");
  assert.equal(offer.label, ui.PRODUCT_CREATE_LABELS.fromEntryMenu);
  assert.equal(offer.dialog, false);
  offer.run(null);
  assert.deepEqual(made, [[publicProducts.id, "catalog/acme/automate"]]);
  // A part, a bound entry and an employee's menu keep Open on the Catalog page alone.
  for (const [e, session] of [
    [part, fx.sessions.admin],
    [bound, fx.sessions.admin],
    [vendorEntry, fx.sessions.owner],
  ])
    assert.deepEqual(
      menu(e, session).map((x) => x.id),
      ["open-catalog"],
      `${e.name} as ${session === fx.sessions.admin ? "admin" : "owner"}`,
    );
  // A vendor folder never offers it.
  const vendorFolder = {
    kind: "catalog-folder",
    id: "acme",
    catalog: { id: "acme", vendor: "acme", path: "acme", label: "Acme" },
  };
  assert.deepEqual(
    ui
      .catalogItemEntries(
        vendorFolder,
        known,
        sets(fx.sessions.admin),
        {},
        create,
      )
      .map((e) => e.id),
    ["open-catalog"],
  );
});

test("the catalog page's entry menu names Create product only when it is offered", () => {
  const has = { docs: true, clone: false, file: false, edit: true };
  assert.deepEqual(ui.entryMenuIds(has), [
    "copy-reference",
    "open-docs",
    "edit",
    "delete",
  ]);
  assert.deepEqual(ui.entryMenuIds({ ...has, product: true }), [
    "copy-reference",
    "open-docs",
    "create-product",
    "edit",
    "delete",
  ]);
});

const newMenu = (session, target) => {
  const { actions, items } = ui.folderMenu(
    session,
    target,
    known,
    sets(session),
    "explorer",
  );
  return ui
    .folderSurfaceEntries("new-menu", target, actions, items, known)
    .map((e) => e.id);
};

test('"From catalog entry…" follows "New product…" wherever that is offered', () => {
  // An administrator: Public › Products and below, and their own Personal › Documents.
  for (const target of [publicProducts, publicGroup, personalDocuments]) {
    const ids = newMenu(fx.sessions.admin, target);
    assert.deepEqual(ui.menuOrderProblems("folder", ids), [], target.name);
    const at = ids.indexOf("new-product");
    assert.ok(at >= 0, target.name);
    assert.equal(ids[at + 1], "new-product-from-catalog", target.name);
  }
  // Where New product… is not offered, neither is this.
  for (const [session, target] of [
    [fx.sessions.admin, publicProjects],
    [fx.sessions.admin, fx.publicPlain],
    [fx.sessions.owner, publicProducts],
    [fx.sessions.reader, publicProducts],
    [fx.viewer, personalDocuments],
  ]) {
    const ids = newMenu(session, target);
    assert.equal(ids.includes("new-product"), false, target.name);
    assert.equal(ids.includes("new-product-from-catalog"), false, target.name);
  }
  const { actions, items } = ui.folderMenu(
    fx.sessions.admin,
    publicProducts,
    known,
    sets(fx.sessions.admin),
    "explorer",
  );
  const entry = ui
    .folderSurfaceEntries("new-menu", publicProducts, actions, items, known)
    .find((e) => e.id === "new-product-from-catalog");
  assert.equal(entry.label, "From catalog entry…");
  assert.equal(entry.dialog, true);
});

test("the toast says what the create did: made, made with the entry's icon, or not finished", () => {
  assert.deepEqual(
    ui.productFromCatalogNotice({ icon: "own", iconDocumentId: uuid() }),
    { tone: "success", title: "Product created." },
  );
  assert.deepEqual(ui.productFromCatalogNotice({ icon: "catalog" }), {
    tone: "success",
    title: "Product created.",
    description: "The product shows the catalog entry's icon.",
  });
  assert.deepEqual(
    ui.productFromCatalogNotice({
      icon: "none",
      incomplete: { code: "internal", message: "The icon could not be saved." },
    }),
    {
      tone: "warning",
      title: "The product was created but not finished.",
      description: "The icon could not be saved.",
    },
  );
});

test("the catalog chooser lists only the entries a product can be made from", async () => {
  // DG-516: it reads the catalog alone (`/api/catalog/all`), no workspace list and no search.
  const all = [vendorEntry, part, bound, glyph, nested];
  assert.deepEqual(
    ui.choosableCatalogEntries(all).map((e) => e.name),
    ["acme/automate"],
  );
  const reads = [];
  const source = ui.chooserSource(
    {
      open: true,
      view: "entries",
      offer: "product",
      onClose: () => {},
      onChoose: () => {},
    },
    async (signal) => {
      reads.push(signal);
      return all;
    },
  );
  const offered = await source.read(new AbortController().signal);
  assert.equal(reads.length, 1);
  assert.deepEqual(
    offered.map((e) => e.name),
    ["acme/automate"],
  );
  assert.equal(
    source.description,
    "Only a vendor's own entries that no product is made from yet are listed.",
  );
  const offeredWithSense = ui.offeredEntries(
    [vendorEntry, entry("acme/sense", { label: "Acme Sense" })],
    "entries",
    "product",
  );
  const found = (query) =>
    ui
      .catalogEntrySections(offeredWithSense, query, {})
      .flatMap((section) => section.rows)
      .map((row) => `catalog/${row.entry.name}`);
  // By its label or its name.
  assert.deepEqual(found("sense"), ["catalog/acme/sense"]);
  assert.deepEqual(found("AUTOMATE"), ["catalog/acme/automate"]);
  assert.deepEqual(found("nothing"), []);
});
