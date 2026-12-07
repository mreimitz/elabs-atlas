/**
 * DG-153 task 5 — the explorer's keys, drag and drop, and catalog browsing (concept RS-11 §6.7,
 * §6.9, §6.12):
 *
 * - `explorerKey`: arrows move in two dimensions in the grid (by the columns drawn) and by one in
 *   the list; a vertical move with no item there stays put, except a move down from a row above
 *   a partial last row, which lands on the last item; Home and End; Enter opens, F2 renames,
 *   Delete moves to Trash, Backspace goes to the parent, Escape clears;
 * - `browserKeyAction` resolves those against the listing (the parent folder, or the parent
 *   catalog folder);
 * - a drop is accepted only by a folder item, never by itself or its own subtree, and never by a
 *   catalog item;
 * - the Public Catalog folder lists the catalog's vendors before its own folders; a vendor or
 *   catalog folder lists its folders, then the entries filed there (owner decision 2026-10-18),
 *   and a catalog item's only menu entry opens the Catalog page;
 * - the explorer records why it closed (a route change, or the person).
 */
// First: the client-only stores render with their client snapshot.
import "./helpers/ssr-client-stores.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { documentBody, folder } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};

const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/explorer-keys-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const grid = (index, extra = {}) => ({
  layout: "grid",
  columns: 4,
  index,
  count: 10,
  shift: false,
  ...extra,
});

// ── explorerKey ────────────────────────────────────────────────────────────────────────────

test("grid arrows move by the columns drawn and by one across", () => {
  assert.deepEqual(ui.explorerKey("ArrowDown", grid(1)), { move: 5 });
  assert.deepEqual(ui.explorerKey("ArrowUp", grid(5)), { move: 1 });
  assert.deepEqual(ui.explorerKey("ArrowRight", grid(1)), { move: 2 });
  assert.deepEqual(ui.explorerKey("ArrowLeft", grid(1)), { move: 0 });
});

test("a vertical move with no item there stays put; down above a partial last row lands on the last item", () => {
  // Ten items in rows of four: 0-3, 4-7, 8-9.
  assert.equal(ui.explorerKey("ArrowUp", grid(1)), null);
  assert.equal(ui.explorerKey("ArrowDown", grid(8)), null);
  assert.equal(ui.explorerKey("ArrowDown", grid(9)), null);
  // Row two has no item below index 6 or 7: the last item is the nearest.
  assert.deepEqual(ui.explorerKey("ArrowDown", grid(6)), { move: 9 });
  assert.deepEqual(ui.explorerKey("ArrowDown", grid(7)), { move: 9 });
  // A full last row: nothing below it.
  assert.equal(ui.explorerKey("ArrowDown", grid(5, { count: 8 })), null);
});

test("across stops at the ends; Home and End go to the first and last item", () => {
  assert.deepEqual(ui.explorerKey("ArrowLeft", grid(0)), { move: 0 });
  assert.deepEqual(ui.explorerKey("ArrowRight", grid(9)), { move: 9 });
  assert.deepEqual(ui.explorerKey("Home", grid(6)), { move: 0 });
  assert.deepEqual(ui.explorerKey("End", grid(2)), { move: 9 });
});

test("the list moves by one and leaves Left and Right alone", () => {
  const list = (index) => ({ ...grid(index), layout: "list" });
  assert.deepEqual(ui.explorerKey("ArrowDown", list(1)), { move: 2 });
  assert.deepEqual(ui.explorerKey("ArrowUp", list(1)), { move: 0 });
  assert.equal(ui.explorerKey("ArrowUp", list(0)), null);
  assert.equal(ui.explorerKey("ArrowDown", list(9)), null);
  assert.equal(ui.explorerKey("ArrowRight", list(1)), null);
  assert.equal(ui.explorerKey("ArrowLeft", list(1)), null);
});

test("Enter opens, F2 renames, Delete trashes, Backspace goes up, Escape clears", () => {
  assert.deepEqual(ui.explorerKey("Enter", grid(3)), { open: true });
  assert.deepEqual(ui.explorerKey("F2", grid(3)), { rename: true });
  assert.deepEqual(ui.explorerKey("Delete", grid(3)), { trash: true });
  assert.deepEqual(ui.explorerKey("Backspace", grid(3)), { parent: true });
  assert.deepEqual(ui.explorerKey("Escape", grid(3)), { clear: true });
  assert.equal(ui.explorerKey("Tab", grid(3)), null);
});

test("with no item focused or none listed, only the folder keys and the first move work", () => {
  const none = grid(-1);
  assert.deepEqual(ui.explorerKey("ArrowDown", none), { move: 0 });
  assert.deepEqual(ui.explorerKey("End", none), { move: 9 });
  for (const key of ["Enter", "F2", "Delete"])
    assert.equal(ui.explorerKey(key, none), null, key);
  const empty = grid(-1, { count: 0 });
  assert.deepEqual(ui.explorerKey("Backspace", empty), { parent: true });
  assert.deepEqual(ui.explorerKey("Escape", empty), { clear: true });
  for (const key of ["ArrowDown", "Home", "End", "Enter", "F2", "Delete"])
    assert.equal(ui.explorerKey(key, empty), null, key);
});

test("Shift leaves every key but Backspace to others", () => {
  for (const key of ["ArrowDown", "Enter", "F2", "Delete", "Escape", "Home"])
    assert.equal(ui.explorerKey(key, grid(1, { shift: true })), null, key);
  assert.deepEqual(ui.explorerKey("Backspace", grid(1, { shift: true })), {
    parent: true,
  });
});

// ── browserKeyAction ──────────────────────────────────────────────────────────────────────

const press = (key, mods = {}) => ({
  key,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...mods,
});

function context(overrides = {}) {
  const parent = folder({ name: "Projects" });
  const current = folder({ name: "Diagrams", parentId: parent.id });
  const items = ["a", "b", "c"].map((id) => ({ kind: "folder", id }));
  return {
    items,
    index: 1,
    fromControl: false,
    layout: "grid",
    columns: () => 2,
    folder: current,
    known: [parent, current],
    catalog: null,
    parent,
    ...overrides,
  };
}

test("F2 and Delete name the focused item; a modified key is never the browser's", () => {
  const ctx = context();
  assert.deepEqual(ui.browserKeyAction(press("F2"), ctx), {
    kind: "rename",
    item: ctx.items[1],
  });
  assert.deepEqual(ui.browserKeyAction(press("Delete"), ctx), {
    kind: "trash",
    item: ctx.items[1],
  });
  assert.equal(
    ui.browserKeyAction(press("Delete", { metaKey: true }), ctx),
    null,
  );
  // A control of the browser's own (Load more) keeps its keys.
  assert.equal(
    ui.browserKeyAction(press("F2"), { ...ctx, index: -1, fromControl: true }),
    null,
  );
});

test("the grid's vertical edge keeps focus where it is", () => {
  const ctx = context({ index: 0 });
  assert.equal(ui.browserKeyAction(press("ArrowUp"), ctx), null);
  // Rows of two: 0-1, 2. Down from 1 lands on 2, the last item.
  assert.deepEqual(ui.browserKeyAction(press("ArrowDown"), context()), {
    kind: "move",
    index: 2,
  });
});

test("Backspace goes to the parent folder, or up one catalog folder", () => {
  const ctx = context();
  assert.deepEqual(ui.browserKeyAction(press("Backspace"), ctx), {
    kind: "parent",
    parent: ctx.parent,
  });
  assert.deepEqual(
    ui.browserKeyAction(press("Backspace"), {
      ...ctx,
      catalog: { path: "aws", parent: null },
    }),
    { kind: "catalog-parent", parent: null, from: "aws" },
  );
  assert.deepEqual(
    ui.browserKeyAction(press("Backspace"), {
      ...ctx,
      catalog: { path: "generic/analytics", parent: "generic" },
    }),
    { kind: "catalog-parent", parent: "generic", from: "generic/analytics" },
  );
  assert.equal(
    ui.browserKeyAction(press("Backspace"), { ...ctx, folder: ctx.parent }),
    null,
  );
});

// ── Drag and drop ─────────────────────────────────────────────────────────────────────────

const catalogFolder = folder({ name: "Catalog", slot: "catalog-root" });
const vendorItem = {
  kind: "catalog-folder",
  id: "aws",
  catalog: { id: "aws", name: "AWS", vendor: "aws" },
};

function tree() {
  const a = folder({ name: "A" });
  const b = folder({ name: "B", parentId: a.id });
  const c = folder({ name: "C" });
  const doc = documentBody({ folderId: c.id, title: "Payments" });
  return { a, b, c, doc, known: [a, b, c, catalogFolder] };
}

const folderItem = (f) => ({ kind: "folder", id: f.id, folder: f });
// The runtime path: `useItemDrag` hands `explorerDropTarget(item)` to `useFolderDrop`, whose
// acceptance is `folderDropAccepts`. A target other than the item's own folder (its parent, say)
// changes these answers.
const accepts = (item, drag, known) =>
  ui.folderDropAccepts(ui.explorerDropTarget(item), drag, known);
/** DG-537: the mark `useItemDrag` adds to an item whose menu offers Move. */
const movable = (drag) => ({ ...drag, movable: true });

test("a dragged document goes onto a folder item, never onto a catalog item", () => {
  const { a, doc, known } = tree();
  const drag = ui.explorerDragItem({
    kind: "document",
    id: doc.id,
    listing: doc,
    draft: doc,
  });
  assert.deepEqual(drag, {
    kind: "document",
    id: doc.id,
    name: "Payments",
    currentFolderId: doc.folderId,
    // DG-537: a whiteboard sizes the dragged row's outline by it.
    documentKind: "diagram",
  });
  assert.equal(ui.explorerDropTarget(folderItem(a)), a);
  assert.equal(accepts(folderItem(a), drag, known), false, "not marked");
  const moved = movable(drag);
  assert.equal(accepts(folderItem(a), moved, known), true);
  assert.equal(ui.explorerDropTarget(vendorItem), null);
  assert.equal(accepts(vendorItem, moved, known), false);
  const entry = {
    kind: "catalog-entry",
    id: "aws/lambda",
    entry: { name: "aws/lambda", vendor: "aws", slug: "lambda" },
  };
  assert.equal(accepts(entry, moved, known), false);
  // A document is not a drop target either.
  assert.equal(
    accepts(
      { kind: "document", id: doc.id, listing: doc, draft: doc },
      moved,
      known,
    ),
    false,
  );
  // Catalog items are never dragged.
  assert.equal(ui.explorerDragItem(vendorItem), null);
  assert.equal(ui.explorerDragItem(entry), null);
});

test("a folder is never dropped on itself, its own subtree or where it already is", () => {
  const { a, b, c, known } = tree();
  const drag = ui.explorerDragItem(folderItem(a));
  assert.deepEqual(drag, {
    kind: "folder",
    id: a.id,
    name: "A",
    currentFolderId: null,
  });
  const moved = movable(drag);
  assert.equal(accepts(folderItem(a), moved, known), false);
  assert.equal(accepts(folderItem(b), moved, known), false);
  assert.equal(accepts(folderItem(c), moved, known), true);
  const child = movable(ui.explorerDragItem(folderItem(b)));
  assert.equal(accepts(folderItem(a), child, known), false);
});

test("only a drag that started in this page is accepted and dropped", () => {
  const { a, c, doc, known } = tree();
  const drag = movable(
    ui.explorerDragItem({
      kind: "document",
      id: doc.id,
      listing: doc,
      draft: doc,
    }),
  );
  // 1. A foreign drag has no in-page drag: dragover refuses it and a drop acts on nothing,
  //    even when its payload is a well-formed row of ours.
  assert.equal(accepts(folderItem(a), null, known), false);
  assert.equal(ui.droppedItem(null, drag), null);
  // 2. A payload naming another row than the in-page drag is ignored, as is another kind.
  const other = { ...drag, id: c.id, kind: "folder" };
  assert.equal(ui.droppedItem(drag, other), null);
  assert.equal(ui.droppedItem(drag, { ...drag, id: c.id }), null);
  assert.equal(ui.droppedItem(drag, { ...drag, kind: "folder" }), null);
  assert.equal(ui.droppedItem(drag, null), null);
  // 3. A matching in-page drag is accepted on dragover and dropped; the in-page row is used, so
  //    a payload's own name is never shown.
  assert.equal(accepts(folderItem(a), drag, known), true);
  assert.equal(ui.droppedItem(drag, { ...drag, name: "Forged" }), drag);
  assert.equal(ui.droppedItem(drag, drag), drag);
});

// ── Catalog browsing ──────────────────────────────────────────────────────────────────────

const entry = (vendor, slug, label) => ({
  name: `${vendor}/${slug}`,
  vendor,
  slug,
  label,
  tags: [],
  aliases: [],
  icon: `${vendor}/${slug}`,
  curated: true,
});

const catalog = {
  roots: [{ id: "acme" }, { id: "vendors", label: "Vendors", group: true }],
  labels: { acme: "Acme", aws: "AWS", azure: "Azure" },
  folders: {},
  entries: new Map(
    [
      entry("acme", "insight", "Acme Insight"),
      entry("aws", "s3", "S3"),
      entry("aws", "lambda", "Lambda"),
      entry("azure", "functions", "Functions"),
      entry("lucide", "box", "Box"),
    ].map((e) => [e.name, e]),
  ),
  loaded: true,
  error: null,
};

test("the Public Catalog folder lists the catalog's vendors before its own folders", () => {
  const sub = folder({ name: "Notes", parentId: catalogFolder.id });
  const known = [catalogFolder, sub];
  const items = ui.browserItems(catalogFolder, known, undefined, catalog, null);
  assert.deepEqual(
    items.map((item) => [item.kind, item.id]),
    [
      ["catalog-folder", "acme"],
      ["catalog-folder", "aws"],
      ["catalog-folder", "azure"],
      // No Document artwork folder: artwork lives only in Design (owner decision 2026-11-19).
      ["folder", sub.id],
    ],
  );
  assert.equal(items[1].catalog.name, "AWS");
  // Another folder never lists the catalog.
  const other = folder({ name: "Team" });
  assert.deepEqual(
    ui.browserItems(other, [other], undefined, catalog, null),
    [],
  );
});

test("a vendor lists its entries by name", () => {
  const items = ui.browserItems(
    catalogFolder,
    [catalogFolder],
    undefined,
    catalog,
    "aws",
  );
  assert.deepEqual(
    items.map((item) => [item.kind, item.id]),
    [
      ["catalog-entry", "aws/lambda"],
      ["catalog-entry", "aws/s3"],
    ],
  );
  assert.deepEqual(ui.catalogEntryItems(catalog, "nobody"), []);
});

// Owner decision 2026-10-18: the explorer browses the catalog's folders like any folder.
const filed = (folder, slug, label) => ({
  ...entry(folder.split("/")[0], slug, label),
  name: `${folder}/${slug}`,
  folder,
});
const nestedCatalog = {
  roots: [{ id: "generic" }],
  labels: { generic: "Generic" },
  folders: {
    "generic/analytics": "Analytics",
    "generic/analytics/bi": "BI",
  },
  entries: new Map(
    [
      entry("generic", "cloud", "Cloud"),
      filed("generic/analytics", "chart", "Chart"),
      filed("generic/analytics/bi", "dashboard", "Dashboard"),
      // Filed in a folder the hierarchy does not name: still reachable.
      filed("generic/data", "database", "Database"),
    ].map((e) => [e.name, e]),
  ),
  loaded: true,
  error: null,
};

test("a catalog folder lists its folders, then the entries filed directly in it", () => {
  const listed = (path) =>
    ui
      .catalogFolderItems(nestedCatalog, path)
      .map((item) => [item.kind, item.id]);
  assert.deepEqual(listed("generic"), [
    ["catalog-folder", "generic/analytics"],
    ["catalog-folder", "generic/data"],
    ["catalog-entry", "generic/cloud"],
  ]);
  assert.deepEqual(listed("generic/analytics"), [
    ["catalog-folder", "generic/analytics/bi"],
    ["catalog-entry", "generic/analytics/chart"],
  ]);
  assert.deepEqual(listed("generic/analytics/bi"), [
    ["catalog-entry", "generic/analytics/bi/dashboard"],
  ]);
  // The browser lists the same inside the Public Catalog folder.
  assert.deepEqual(
    ui
      .browserItems(
        catalogFolder,
        [catalogFolder],
        undefined,
        nestedCatalog,
        "generic/analytics",
      )
      .map((item) => item.id),
    ["generic/analytics/bi", "generic/analytics/chart"],
  );
  // A group root lists its vendors.
  assert.deepEqual(
    ui.catalogFolderItems(catalog, "vendors").map((item) => item.id),
    ["aws", "azure"],
  );
});

test("a catalog folder's trail runs from its vendor down, and Backspace goes up one", () => {
  const trail = ui.catalogTrail(nestedCatalog, "generic/analytics/bi");
  assert.deepEqual(
    trail.map((step) => [step.id, step.name, step.vendor]),
    [
      ["generic", "Generic", "generic"],
      ["generic/analytics", "Analytics", "generic"],
      ["generic/analytics/bi", "BI", "generic"],
    ],
  );
  assert.deepEqual(ui.catalogTrail(nestedCatalog, null), []);
  assert.deepEqual(
    ui.catalogTrail(catalog, "vendors").map((step) => [step.name, step.vendor]),
    [["Vendors", null]],
  );
  assert.equal(ui.catalogParent("generic/analytics/bi"), "generic/analytics");
  assert.equal(ui.catalogParent("generic"), null);
});

test("a catalog folder opens on the Catalog page at that folder", () => {
  const [analytics] = ui.catalogFolderItems(nestedCatalog, "generic");
  const route = ui.parseRoute(ui.catalogItemHref(analytics));
  assert.equal(route.kind, "home");
  assert.equal(route.browser.collection, "catalog");
  assert.equal(route.browser.vendor, "generic");
  assert.equal(route.browser.folder, "generic/analytics");
});

test("a catalog item opens on the Catalog page: a vendor's collection, an entry's own page", () => {
  const vendorRoute = ui.parseRoute(ui.catalogItemHref(vendorItem));
  assert.equal(vendorRoute.kind, "home");
  assert.equal(vendorRoute.browser.collection, "catalog");
  assert.equal(vendorRoute.browser.vendor, "aws");
  const entryItem = ui.catalogEntryItems(catalog, "aws")[0];
  const entryRoute = ui.parseRoute(ui.catalogItemHref(entryItem));
  assert.equal(entryRoute.kind, "catalog");
  assert.equal(entryRoute.vendor, "aws");
  assert.equal(entryRoute.entry, "lambda");
});

test("a catalog item's only menu entry is Open on the Catalog page", () => {
  const opened = [];
  const entries = ui.catalogMenuEntries("#catalog/aws", {
    openCatalog: (href) => opened.push(href),
  });
  assert.deepEqual(
    entries.map((e) => [e.id, e.label, e.dialog, e.href]),
    [["open-catalog", "Open on the Catalog page", false, "#catalog/aws"]],
  );
  entries[0].run(null);
  assert.deepEqual(opened, ["#catalog/aws"]);
});

test("entering a catalog folder is left by choosing any folder, and is never stored", () => {
  ui.explorerActions.open(catalogFolder.id);
  ui.explorerActions.enterCatalog("aws");
  assert.equal(ui.explorerStore.get().catalogPath, "aws");
  assert.equal(ui.explorerStore.get().selection, null);
  // The same folder (its breadcrumb) leaves the catalog folder too.
  ui.explorerActions.setFolder(catalogFolder.id);
  assert.equal(ui.explorerStore.get().catalogPath, null);
  ui.explorerActions.enterCatalog("aws");
  ui.explorerActions.open("other");
  assert.equal(ui.explorerStore.get().catalogPath, null);
  assert.ok(![...storage.values()].some((value) => value.includes("aws")));
});

// ── Why the explorer closed (M1) ──────────────────────────────────────────────────────────

test("the explorer records whether a route change or the person closed it", () => {
  ui.explorerActions.open();
  ui.explorerActions.close("route");
  assert.equal(ui.explorerCloseReason(), "route");
  ui.explorerActions.open();
  ui.explorerActions.close();
  assert.equal(ui.explorerCloseReason(), "person");
  ui.explorerActions.open();
  ui.explorerActions.toggle();
  assert.equal(ui.explorerCloseReason(), "person");
});

// ── The roving tab stop (m5) ──────────────────────────────────────────────────────────────

test("the tab stop is the selection, else the item focused last, else the first", () => {
  const items = ["a", "b", "c"].map((id) => ({ kind: "folder", id }));
  assert.equal(ui.rovingTabStop(items, "b", "c"), "b");
  // Nothing selected (Escape cleared it): Tab comes back to where the person was.
  assert.equal(ui.rovingTabStop(items, null, "c"), "c");
  // An item no longer listed (moved, deleted, another folder) keeps nothing.
  assert.equal(ui.rovingTabStop(items, "gone", "gone"), "a");
  assert.equal(ui.rovingTabStop([], null, "c"), null);
});

// ── The column view (Task 11, owner 2026-10-17: Finder's column view) ──────────────────────

function columnFixture() {
  const parent = folder({ name: "Personal" });
  const child = folder({ name: "Child", parentId: parent.id });
  const doc = documentBody({ folderId: parent.id, title: "Doc" });
  const items = [
    { kind: "folder", id: child.id, folder: child },
    { kind: "document", id: doc.id, listing: doc, draft: doc },
    {
      kind: "catalog-folder",
      id: "aws",
      catalog: { id: "aws", name: "AWS", vendor: "aws" },
    },
    { kind: "catalog-entry", id: "aws/s3", entry: { name: "aws/s3" } },
  ];
  return { parent, child, items };
}

test("column keys: Up and Down move in the column, Home and End to its ends", () => {
  const { items } = columnFixture();
  const at = (index) => ({ items, index, column: 1 });
  assert.deepEqual(ui.columnKeyAction(press("ArrowDown"), at(0)), {
    kind: "move",
    index: 1,
  });
  assert.deepEqual(ui.columnKeyAction(press("ArrowUp"), at(2)), {
    kind: "move",
    index: 1,
  });
  // The column's ends keep focus where it is.
  assert.equal(ui.columnKeyAction(press("ArrowUp"), at(0)), null);
  assert.equal(ui.columnKeyAction(press("ArrowDown"), at(3)), null);
  assert.deepEqual(ui.columnKeyAction(press("End"), at(0)), {
    kind: "move",
    index: 3,
  });
  assert.deepEqual(ui.columnKeyAction(press("Home"), at(3)), {
    kind: "move",
    index: 0,
  });
});

test("column keys: Right goes into a folder or vendor, Left back to the parent column", () => {
  const { items } = columnFixture();
  const at = (index, column = 1) => ({ items, index, column });
  assert.deepEqual(ui.columnKeyAction(press("ArrowRight"), at(0)), {
    kind: "into",
    item: items[0],
  });
  assert.deepEqual(ui.columnKeyAction(press("ArrowRight"), at(2)), {
    kind: "into",
    item: items[2],
  });
  // A document or catalog entry has no column of its own.
  assert.equal(ui.columnKeyAction(press("ArrowRight"), at(1)), null);
  assert.equal(ui.columnKeyAction(press("ArrowRight"), at(3)), null);
  assert.deepEqual(ui.columnKeyAction(press("ArrowLeft"), at(1)), {
    kind: "out",
  });
  // The area root's column has no parent column.
  assert.equal(ui.columnKeyAction(press("ArrowLeft"), at(1, 0)), null);
});

test("column keys: Enter goes into a folder and opens a document; F2 and Delete as in the list", () => {
  const { items } = columnFixture();
  const at = (index) => ({ items, index, column: 0 });
  assert.deepEqual(ui.columnKeyAction(press("Enter"), at(0)), {
    kind: "into",
    item: items[0],
  });
  assert.deepEqual(ui.columnKeyAction(press("Enter"), at(1)), {
    kind: "open",
    item: items[1],
  });
  assert.deepEqual(ui.columnKeyAction(press("Enter"), at(3)), {
    kind: "open",
    item: items[3],
  });
  assert.deepEqual(ui.columnKeyAction(press("F2"), at(1)), {
    kind: "rename",
    item: items[1],
  });
  assert.deepEqual(ui.columnKeyAction(press("Delete"), at(0)), {
    kind: "trash",
    item: items[0],
  });
  // Backspace and Escape stay the browser's; a modified key is never the column's.
  assert.equal(ui.columnKeyAction(press("Backspace"), at(1)), null);
  assert.equal(ui.columnKeyAction(press("Escape"), at(1)), null);
  assert.equal(
    ui.columnKeyAction(press("ArrowRight", { metaKey: true }), at(0)),
    null,
  );
  assert.equal(
    ui.columnKeyAction(press("ArrowDown", { shiftKey: true }), at(0)),
    null,
  );
});

test("the column view lists one column per level, each selecting the next column's folder", () => {
  const root = folder({ name: "Personal" });
  const middle = folder({ name: "Middle", parentId: root.id });
  const leaf = folder({ name: "Leaf", parentId: middle.id });
  const path = [root, middle, leaf];
  const columns = ui.explorerColumns(path, [], null);
  assert.deepEqual(
    columns.map((c) => [c.folder.id, c.catalogPath, c.selected]),
    [
      [root.id, null, middle.id],
      [middle.id, null, leaf.id],
      [leaf.id, null, null],
    ],
  );
  // The keyboard's row: the current folder's, in the column before the last.
  assert.equal(ui.columnFocusId(columns, null), leaf.id);
  // A selection is the last column's, and the keyboard's.
  const chosen = ui.explorerColumns(path, [], "doc-1");
  assert.equal(chosen.at(-1).selected, "doc-1");
  assert.equal(ui.columnFocusId(chosen, "doc-1"), "doc-1");
  // At the area root with nothing chosen there is no row yet.
  assert.equal(
    ui.columnFocusId(ui.explorerColumns([root], [], null), null),
    null,
  );
});

test("in the Public Catalog folder a shown vendor adds a column of its entries", () => {
  const publicRoot = folder({ name: "Public", slot: "public-root" });
  const catalog = folder({
    name: "Catalog",
    slot: "catalog-root",
  });
  const columns = ui.explorerColumns([publicRoot, catalog], ["aws"], null);
  assert.deepEqual(
    columns.map((c) => [c.folder.id, c.catalogPath, c.selected]),
    [
      [publicRoot.id, null, catalog.id],
      [catalog.id, null, "aws"],
      [catalog.id, "aws", null],
    ],
  );
  assert.equal(ui.columnFocusId(columns, null), "aws");
  // A catalog folder inside a vendor adds one column per step, each selecting the next.
  const nested = ui.explorerColumns(
    [publicRoot, catalog],
    ["generic", "generic/analytics"],
    null,
  );
  assert.deepEqual(
    nested.map((c) => [c.folder.id, c.catalogPath, c.selected]),
    [
      [publicRoot.id, null, catalog.id],
      [catalog.id, null, "generic"],
      [catalog.id, "generic", "generic/analytics"],
      [catalog.id, "generic/analytics", null],
    ],
  );
});

test("the grid draws folders, then files, naming the groups only when it holds both", () => {
  const a = { kind: "folder", id: "a" };
  const b = { kind: "media-folder", id: "b" };
  const c = { kind: "document", id: "c" };
  const d = { kind: "catalog-entry", id: "d" };
  const shape = (groups) =>
    groups.map((g) => [g.key, g.label, g.items.map((i) => i.id)]);
  assert.deepEqual(shape(ui.gridGroups([a, b, c, d])), [
    ["folders", "Folders", ["a", "b"]],
    ["files", "Files", ["c", "d"]],
  ]);
  assert.deepEqual(shape(ui.gridGroups([a, b])), [
    ["folders", null, ["a", "b"]],
  ]);
  assert.deepEqual(shape(ui.gridGroups([c])), [["files", null, ["c"]]]);
  assert.deepEqual(ui.gridGroups([]), []);
});

test("up and down go to the nearest drawn row, to the card closest below or above", () => {
  // Folders: two cards in one row; Files: three cards in the next row, then one in a last row.
  const box = (top, left) => ({ top, left, width: 100 });
  const boxes = [
    box(0, 0),
    box(0, 110),
    box(200, 0),
    box(200, 110),
    box(200, 220),
    box(400.5, 0),
  ];
  assert.equal(ui.gridNeighbour(boxes, 0, "down"), 2);
  assert.equal(ui.gridNeighbour(boxes, 1, "down"), 3);
  // The last card of a longer row goes down to the shorter row's only card.
  assert.equal(ui.gridNeighbour(boxes, 4, "down"), 5);
  // Up from a row longer than the one above lands on its nearest card.
  assert.equal(ui.gridNeighbour(boxes, 4, "up"), 1);
  assert.equal(ui.gridNeighbour(boxes, 5, "up"), 2);
  // No row that way, or no such card: focus stays.
  assert.equal(ui.gridNeighbour(boxes, 0, "up"), null);
  assert.equal(ui.gridNeighbour(boxes, 5, "down"), null);
  assert.equal(ui.gridNeighbour(boxes, 9, "down"), null);
  // A pixel of rounding is the same row.
  assert.equal(ui.gridNeighbour([box(0, 0), box(1, 110)], 0, "down"), null);
});
