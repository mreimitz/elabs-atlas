/**
 * DG-187 — one item-actions and one folder-actions definition (milestones 1 and 3, builder half):
 *
 * - the item menu's groups are Open, Edit, Share, Place, Destructive, in that order, with one
 *   label and one icon per action; Replace content… follows Export and precedes Move to Trash;
 *   Replace from Markdown… (DG-201) is a document's only, a diagram keeping Replace content…;
 * - the folder menu's groups are the folder's own actions, the New submenu, Access, Delete; a
 *   catalog folder offers no New diagram, Import file or Import folder… (DG-201);
 * - every surface only hides entries: whatever it offers, the builder's list keeps the
 *   definition's order and never holds an entry the definition does not define, and
 *   `menuOrderProblems` names a reordered list or an undefined entry;
 * - the existing lists (`folderSurfaceEntries`, `documentSurfaceEntries`) take their words and icons
 *   from the definitions.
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

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};

const ui = (
  await runnerImport(
    `${root}/scripts/tests/helpers/shared-action-menus-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;

const ITEM_ORDER = [
  // Open
  "open",
  "show-in-explorer",
  "open-catalog",
  "copy-link",
  "copy-markdown",
  // DG-493: Pin to Home / Unpin from Home.
  "pin",
  // Edit
  "rename",
  "properties",
  "copy",
  // DG-259: a catalog entry's product.
  "create-product",
  "export",
  "replace-content",
  "replace-markdown",
  // Share
  "access",
  "submit",
  "publish",
  // DG-588: a published table comes back to its author's own (page menu only).
  "take-back",
  "publications",
  // DG-494: administrators only, in a Public publication's menu.
  "feature-home",
  "unfeature-home",
  "watch",
  "mute",
  // Place
  "move",
  // DG-574: a chart that belongs to a document.
  "move-to-library",
  // DG-587: a table standing alone gets a second table and a workbook around both.
  "table-beside",
  // DG-587: a table or workbook kept as a template for later ones.
  "save-template",
  // DG-543: a whiteboard merges into another (page menus only).
  "merge",
  "history",
  "used-in",
  // Destructive
  "delete",
];

const FOLDER_ORDER = [
  // The folder's own actions
  "open",
  "show-in-explorer",
  "open-catalog",
  // DG-493: Pin to Home / Unpin from Home.
  "pin",
  "rename",
  "move",
  // New submenu
  "new-diagram",
  "import-file",
  "import-folder",
  "new-folder",
  "new-project",
  // DG-256: Product (RS-22 §5).
  "new-product",
  // DG-259: a product from a catalog entry.
  "new-product-from-catalog",
  "upload-pictures",
  "new-media-folder",
  // Access
  "share",
  "access",
  "publish-folder",
  // Delete
  "delete",
];

const ITEM_SURFACES = ["home-card", "explorer", "tree-row", "title"];
const FOLDER_SURFACES = ["sidebar", "explorer", "new-menu"];

const run = () => undefined;
/** An offer for every id: the surface could run anything. */
const offerAll = (ids) => Object.fromEntries(ids.map((id) => [id, { run }]));
const ids = (entries) => entries.map((entry) => entry.id);

/** Every subset of `all` that leaves out one entry, two neighbours, or all but one. */
function offerSubsets(all) {
  const subsets = [all];
  for (let i = 0; i < all.length; i += 1) {
    subsets.push(all.filter((_, j) => j !== i));
    subsets.push(all.filter((_, j) => j !== i && j !== i + 1));
    subsets.push([all[i]]);
  }
  // A few spread-out ones, deterministic.
  for (let step = 2; step <= 5; step += 1)
    for (let start = 0; start < step; start += 1)
      subsets.push(all.filter((_, j) => j % step === start));
  return subsets;
}

/** `list` keeps `order`'s order and holds nothing `order` lacks. */
function assertSubsequence(list, order, label) {
  let at = -1;
  for (const id of list) {
    const next = order.indexOf(id);
    assert.ok(next >= 0, `${label}: ${id} is not defined`);
    assert.ok(
      next > at,
      `${label}: ${id} is out of order in ${list.join(" ")}`,
    );
    at = next;
  }
}

test("the item menu has the groups Open, Edit, Share, Place, Destructive, in that order", () => {
  assert.deepEqual(
    [...ui.ITEM_ACTION_GROUPS],
    ["open", "edit", "share", "place", "destructive"],
  );
  assert.deepEqual(ids(ui.ITEM_ACTIONS), ITEM_ORDER);
  // Groups never interleave: each group's entries sit together, in the groups' order.
  const groupAt = ui.ITEM_ACTIONS.map((entry) =>
    ui.ITEM_ACTION_GROUPS.indexOf(entry.group),
  );
  assert.ok(groupAt.every((at) => at >= 0));
  assert.deepEqual(
    groupAt,
    [...groupAt].sort((a, b) => a - b),
  );
  assert.equal(ui.ITEM_ACTIONS.at(-1).group, "destructive");
  assert.equal(ui.ITEM_ACTIONS.at(-1).id, "delete");
});

test("one label and one icon per item action", () => {
  for (const entry of ui.ITEM_ACTIONS) {
    assert.equal(typeof entry.label, "string", entry.id);
    assert.ok(entry.label.length > 0, entry.id);
    assert.ok(
      entry.Icon === "kind" ||
        typeof entry.Icon === "object" ||
        typeof entry.Icon === "function",
      `${entry.id} has an icon`,
    );
  }
  // Only Open takes the item's own kind icon.
  assert.deepEqual(
    ui.ITEM_ACTIONS.filter((entry) => entry.Icon === "kind").map((e) => e.id),
    ["open"],
  );
  for (const kind of ui.DOCUMENT_KINDS)
    assert.equal(ui.itemActionIcon("open", kind), ui.kindListIcon(kind));
  // No two actions share a label (Rename… of an item and of a folder are separate menus).
  const labels = ui.ITEM_ACTIONS.map((entry) => entry.label);
  assert.equal(new Set(labels).size, labels.length, labels.join(", "));
});

test("Replace content… follows Export and precedes Move to Trash; no Import file on an item", () => {
  const order = ids(ui.ITEM_ACTIONS);
  const replace = order.indexOf("replace-content");
  assert.ok(replace > order.indexOf("export"));
  assert.ok(replace < order.indexOf("delete"));
  const byId = new Map(ui.ITEM_ACTIONS.map((entry) => [entry.id, entry]));
  assert.equal(byId.get("replace-content").label, "Replace content…");
  assert.equal(byId.get("replace-markdown").label, "Replace from Markdown…");
  assert.equal(byId.get("delete").label, "Move to Trash…");
  assert.ok(!ui.ITEM_ACTIONS.some((entry) => /Import file/.test(entry.label)));
  // A diagram's title menu offers Replace content…; a document's never does.
  const all = offerAll(ITEM_ORDER);
  assert.ok(
    ids(ui.itemActionEntries("title", { kind: "diagram" }, all)).includes(
      "replace-content",
    ),
  );
  assert.ok(
    ids(ui.itemActionEntries("title", { kind: "component" }, all)).includes(
      "replace-content",
    ),
  );
  for (const kind of ["doc", "image", "catalog-entry"])
    assert.ok(
      !ids(ui.itemActionEntries("title", { kind }, all)).includes(
        "replace-content",
      ),
      kind,
    );
});

test("Replace from Markdown… shows for a document wherever it is offered, never for another kind (DG-201)", () => {
  for (const surface of ITEM_SURFACES)
    for (const kind of ui.DOCUMENT_KINDS) {
      const list = ids(
        ui.itemActionEntries(surface, { kind }, offerAll(ITEM_ORDER)),
      );
      assert.equal(
        list.includes("replace-markdown"),
        kind === "doc" &&
          !ui.ITEM_SURFACE_HIDES[surface].includes("replace-markdown"),
        `${surface} ${kind}`,
      );
    }
  // The title menu: a document has Replace from Markdown… after Export; a diagram keeps
  // Replace content… there instead.
  const doc = ids(
    ui.itemActionEntries("title", { kind: "doc" }, offerAll(ITEM_ORDER)),
  );
  assert.ok(doc.indexOf("replace-markdown") > doc.indexOf("export"));
  assert.ok(!doc.includes("replace-content"));
  const diagram = ids(
    ui.itemActionEntries("title", { kind: "diagram" }, offerAll(ITEM_ORDER)),
  );
  assert.ok(diagram.includes("replace-content"));
  assert.ok(!diagram.includes("replace-markdown"));
  // Unoffered, it is not shown: the document page offers it only with edit rights.
  assert.ok(
    !ids(
      ui.itemActionEntries(
        "title",
        { kind: "doc" },
        offerAll(["export", "delete"]),
      ),
    ).includes("replace-markdown"),
  );
});

test("every item surface only hides entries: order kept, nothing added", () => {
  for (const surface of ITEM_SURFACES)
    for (const kind of ui.DOCUMENT_KINDS)
      for (const subset of offerSubsets(ITEM_ORDER)) {
        const label = `${surface} ${kind} [${subset.join(" ")}]`;
        const entries = ui.itemActionEntries(
          surface,
          { kind },
          offerAll(subset),
        );
        assertSubsequence(ids(entries), ITEM_ORDER, label);
        assert.deepEqual(ui.menuOrderProblems("item", ids(entries)), [], label);
        // Nothing appears that the surface did not offer.
        for (const entry of entries)
          assert.ok(subset.includes(entry.id), label);
        // Same words, icon and group as the definition, whatever the surface.
        for (const entry of entries) {
          const definition = ui.ITEM_ACTIONS.find((d) => d.id === entry.id);
          assert.equal(entry.label, definition.label, label);
          assert.equal(entry.group, definition.group, label);
          assert.equal(entry.Icon, ui.itemActionIcon(entry.id, kind), label);
        }
      }
});

test("a surface cannot add an entry the item definition lacks", () => {
  const entries = ui.itemActionEntries(
    "explorer",
    { kind: "diagram" },
    {
      ...offerAll(["open", "delete"]),
      "import-file": { run },
      frobnicate: { run },
    },
  );
  assert.deepEqual(ids(entries), ["open", "delete"]);
});

test("the four item surfaces keep Copy link, Make a copy and Rename; each hides only its context", () => {
  // Home card, Explorer row, diagram title, document title (the title is one surface).
  for (const surface of ["home-card", "explorer", "title"])
    for (const id of ["copy-link", "copy", "rename"])
      assert.ok(
        !ui.ITEM_SURFACE_HIDES[surface].includes(id),
        `${surface} ${id}`,
      );
  // Shared actions are the same on every surface that offers them, in the same relative order.
  const all = offerAll(ITEM_ORDER);
  const lists = Object.fromEntries(
    ITEM_SURFACES.map((surface) => [
      surface,
      ids(ui.itemActionEntries(surface, { kind: "diagram" }, all)),
    ]),
  );
  for (const a of ITEM_SURFACES)
    for (const b of ITEM_SURFACES) {
      const shared = lists[a].filter((id) => lists[b].includes(id));
      assert.deepEqual(
        lists[b].filter((id) => shared.includes(id)),
        shared,
        `${a} / ${b}`,
      );
    }
  // The page is already open: its title menu has no Open.
  assert.ok(!lists.title.includes("open"));
  // Entries that act on the open page stay on its title menu.
  for (const id of ["properties", "export", "replace-content", "publications"])
    for (const surface of ["home-card", "explorer", "tree-row"])
      assert.ok(!lists[surface].includes(id), `${surface} ${id}`);
  assert.deepEqual(lists.title, [
    "copy-link",
    "rename",
    "properties",
    "copy",
    "export",
    "replace-content",
    "access",
    "submit",
    "publish",
    "publications",
    "feature-home",
    "unfeature-home",
    "watch",
    "mute",
    "move",
    "history",
    "used-in",
    "delete",
  ]);
});

test("the folder menu has its own actions, then New, then Access, then Delete", () => {
  assert.deepEqual(
    [...ui.FOLDER_ACTION_GROUPS],
    ["own", "new", "access", "destructive"],
  );
  assert.deepEqual(ids(ui.FOLDER_ACTIONS), FOLDER_ORDER);
  const groupAt = ui.FOLDER_ACTIONS.map((entry) =>
    ui.FOLDER_ACTION_GROUPS.indexOf(entry.group),
  );
  assert.ok(groupAt.every((at) => at >= 0));
  assert.deepEqual(
    groupAt,
    [...groupAt].sort((a, b) => a - b),
  );
  assert.equal(ui.FOLDER_SUBMENUS.new, "New");
  for (const entry of ui.FOLDER_ACTIONS) {
    assert.ok(entry.label.length > 0, entry.id);
    assert.ok(entry.Icon, entry.id);
  }
});

test("every folder surface only hides entries: order kept, nothing added", () => {
  for (const surface of FOLDER_SURFACES)
    for (const catalog of [false, true])
      for (const subset of offerSubsets(FOLDER_ORDER)) {
        const label = `${surface} catalog=${catalog} [${subset.join(" ")}]`;
        const entries = ui.folderActionEntries(
          surface,
          { catalog },
          offerAll(subset),
        );
        assertSubsequence(ids(entries), FOLDER_ORDER, label);
        assert.deepEqual(
          ui.menuOrderProblems("folder", ids(entries)),
          [],
          label,
        );
        for (const entry of entries) {
          assert.ok(subset.includes(entry.id), label);
          const definition = ui.FOLDER_ACTIONS.find((d) => d.id === entry.id);
          assert.equal(entry.label, definition.label, label);
          assert.equal(entry.Icon, definition.Icon, label);
          assert.equal(entry.group, definition.group, label);
        }
      }
  const entries = ui.folderActionEntries(
    "sidebar",
    {},
    { ...offerAll(["new-folder"]), "new-component": { run }, create: { run } },
  );
  assert.deepEqual(ids(entries), ["new-folder"]);
});

test("a catalog folder offers catalog actions, never New diagram or Import file", () => {
  for (const surface of FOLDER_SURFACES) {
    const list = ids(
      ui.folderActionEntries(
        surface,
        { catalog: true },
        offerAll(FOLDER_ORDER),
      ),
    );
    assert.ok(!list.includes("new-diagram"), surface);
    assert.ok(!list.includes("import-file"), surface);
    assert.ok(!list.includes("import-folder"), surface);
    assert.ok(list.includes("new-folder"), surface);
  }
  // The same folder outside a catalog keeps them.
  assert.ok(
    ids(ui.folderActionEntries("sidebar", {}, offerAll(FOLDER_ORDER))).includes(
      "new-diagram",
    ),
  );
  // Whether a folder is a catalog folder: its nearest fixed folder says.
  const folders = [
    { id: "p", parentId: null, slot: undefined },
    { id: "pc", parentId: "p", slot: undefined },
    { id: "vendor", parentId: "pc", slot: undefined },
    { id: "pub", parentId: null, slot: "public-root" },
    { id: "puc", parentId: null, slot: "catalog-root" },
    { id: "pud", parentId: "pub", slot: "public-assets" },
    { id: "plain", parentId: "pud", slot: undefined },
  ];
  const catalog = (id) => ui.inCatalogTree({ id }, folders);
  // DG-297: Personal has no Catalog folder; a folder named so is ordinary.
  assert.equal(catalog("pc"), false);
  assert.equal(catalog("vendor"), false);
  assert.equal(catalog("puc"), true);
  assert.equal(catalog("pud"), false);
  assert.equal(catalog("plain"), false);
  assert.equal(catalog("p"), false);
  assert.equal(catalog("unknown"), false);
});

test("the New menu is the New submenu alone, with the folder's own New label", () => {
  const entries = ui.folderActionEntries(
    "new-menu",
    { newLabel: "New component…" },
    offerAll(FOLDER_ORDER),
  );
  assert.deepEqual(ids(entries), [
    "new-diagram",
    "import-file",
    "import-folder",
    "new-folder",
    "new-project",
    "new-product",
    "new-product-from-catalog",
    "upload-pictures",
    "new-media-folder",
  ]);
  assert.equal(entries[0].label, "New component…");
  // Grouped for drawing: the own actions, the New submenu, Access, Delete.
  const all = ui.folderActionEntries("explorer", {}, offerAll(FOLDER_ORDER));
  const groups = ui.groupActionEntries(all, ui.FOLDER_ACTION_GROUPS);
  assert.deepEqual(
    groups.map((part) => part.group),
    ["own", "new", "access", "destructive"],
  );
  assert.deepEqual(
    ids(groups[0].entries),
    // The explorer hides only Show in Explorer: it is already open.
    ["open", "open-catalog", "pin", "rename", "move"],
  );
  assert.deepEqual(ids(groups[1].entries), [
    "new-diagram",
    "import-file",
    "import-folder",
    "new-folder",
    "new-project",
    "new-product",
    "new-product-from-catalog",
    "upload-pictures",
    "new-media-folder",
  ]);
  assert.deepEqual(ids(groups[2].entries), [
    "share",
    "access",
    "publish-folder",
  ]);
  assert.deepEqual(ids(groups.at(-1).entries), ["delete"]);
});

test("menuOrderProblems names a reordered list and an entry the definition lacks", () => {
  assert.deepEqual(
    ui.menuOrderProblems("item", ["open", "copy-link", "delete"]),
    [],
  );
  assert.equal(ui.menuOrderProblems("item", ["delete", "open"]).length, 1);
  assert.equal(ui.menuOrderProblems("item", ["access", "rename"]).length, 1);
  assert.equal(ui.menuOrderProblems("item", ["open", "open"]).length, 1);
  assert.match(
    ui.menuOrderProblems("item", ["open", "import-file"])[0],
    /import-file: not defined/,
  );
  assert.equal(ui.menuOrderProblems("folder", ["delete", "rename"]).length, 1);
  assert.equal(
    ui.menuOrderProblems("folder", ["new-diagram", "rename"]).length,
    1,
  );
  assert.match(
    ui.menuOrderProblems("folder", ["create"])[0],
    /create: not defined/,
  );
});

test("the tree's and the explorer's gated lists, built through the definitions, only hide", () => {
  for (const [name, session] of Object.entries(fx.sessions)) {
    const sets = ui.folderActionSets(session, fx.personalRoot.id);
    for (const folder of fx.known) {
      for (const [surface, menuSurface] of [
        ["sidebar", "tree"],
        ["explorer", "explorer"],
      ]) {
        const { actions, items } = ui.folderMenu(
          session,
          folder,
          fx.known,
          sets,
          menuSurface,
        );
        const offers = ui.folderOffers(folder, actions, items, fx.known);
        const built = ids(
          ui.folderActionEntries(
            surface,
            { newLabel: actions.newLabel },
            offers,
          ),
        );
        const label = `${name} ${folder.name} ${surface}`;
        assert.deepEqual(ui.menuOrderProblems("folder", built), [], label);
        // The gating decides the set, the definition the order; the explorer's own Open stays
        // off the sidebar, where Show in Explorer opens the folder.
        // DG-493: Pin to Home is added to every folder but an area root, whatever the gating.
        assert.deepEqual(
          built.filter((id) => id !== "pin").sort(),
          items
            .filter((id) => !(surface === "sidebar" && id === "open"))
            .sort(),
          label,
        );
        if (folder.parentId === null)
          assert.ok(!built.includes("pin"), `${label} pin`);
      }
    }
    for (const doc of [fx.draft, fx.publishedDraft]) {
      const { actions, items } = ui.documentMenu(
        session,
        doc,
        doc,
        fx.known,
        sets,
      );
      const built = ids(
        ui.itemActionEntries(
          "explorer",
          doc,
          ui.documentOffers(doc, doc, actions, items),
        ),
      );
      const label = `${name} ${doc.title}`;
      assert.deepEqual(ui.menuOrderProblems("item", built), [], label);
      // DG-493: every listed document may be pinned, whatever the gating.
      assert.deepEqual(
        built.filter((id) => id !== "pin").sort(),
        [...items].sort(),
        label,
      );
      assert.ok(built.includes("pin"), `${label} pin`);
    }
  }
  // The Personal root: never shared, renamed, moved or deleted.
  const owner = fx.sessions.owner;
  const sets = ui.folderActionSets(owner, fx.personalRoot.id);
  const { actions, items } = ui.folderMenu(
    owner,
    fx.personalRoot,
    fx.known,
    sets,
    "tree",
  );
  const built = ids(
    ui.folderActionEntries(
      "sidebar",
      {},
      ui.folderOffers(fx.personalRoot, actions, items, fx.known),
    ),
  );
  for (const id of ["share", "rename", "delete", "publish-folder"])
    assert.ok(!built.includes(id), id);
});

test("the surface builders take their words and icons from the definitions", () => {
  const owner = fx.sessions.owner;
  const sets = ui.folderActionSets(owner, fx.personalRoot.id);
  const { actions, items } = ui.folderMenu(
    owner,
    fx.personalPlain,
    fx.known,
    sets,
    "explorer",
  );
  const entries = ui.folderSurfaceEntries(
    "explorer",
    fx.personalPlain,
    actions,
    items,
    fx.known,
  );
  assert.deepEqual(ui.menuOrderProblems("folder", ids(entries)), []);
  // Nothing offered is dropped: the explorer hides none of what the folder offers.
  const sorted = (list) => [...list].sort();
  assert.deepEqual(sorted(ids(entries)), sorted([...items, "pin"]));
  for (const entry of entries) {
    const definition = ui.FOLDER_ACTIONS.find((d) => d.id === entry.id);
    assert.equal(entry.label, definition.label, entry.id);
    assert.equal(entry.Icon, definition.Icon, entry.id);
    assert.equal(entry.dialog, definition.dialog, entry.id);
  }
  const doc = ui.documentMenu(owner, fx.draft, fx.draft, fx.known, sets);
  const docEntries = ui.documentSurfaceEntries(
    "explorer",
    fx.draft,
    fx.draft,
    doc.actions,
    doc.items,
  );
  assert.deepEqual(ui.menuOrderProblems("item", ids(docEntries)), []);
  assert.deepEqual(sorted(ids(docEntries)), sorted([...doc.items, "pin"]));
  for (const entry of docEntries) {
    const definition = ui.ITEM_ACTIONS.find((d) => d.id === entry.id);
    assert.equal(entry.label, definition.label, entry.id);
    assert.equal(entry.Icon, ui.itemActionIcon(entry.id, fx.draft.kind));
    assert.equal(entry.dialog, definition.dialog, entry.id);
  }
  const [catalog] = ui.catalogMenuEntries("#catalog/aws");
  assert.equal(catalog.id, "open-catalog");
  assert.equal(catalog.href, "#catalog/aws");
  assert.equal(
    catalog.label,
    ui.ITEM_ACTIONS.find((d) => d.id === "open-catalog").label,
  );
});

test("Watch and Mute join the tree's and the explorer's item menus once the state is known (DG-210)", () => {
  const owner = fx.sessions.owner;
  const sets = ui.folderActionSets(owner, fx.personalRoot.id);
  for (const [surface, menuSurface] of [
    ["tree-row", "tree"],
    ["explorer", "explorer"],
  ]) {
    for (const [doc, draft] of [
      [fx.draft, fx.draft],
      [fx.library, null],
    ]) {
      // DG-315: the tree offers a library entry the explorer's items (Watch and Mute included).
      const label = `${surface} ${doc.title}`;
      const build = (watch) => {
        const { actions, items } = ui.documentMenu(
          owner,
          doc,
          draft,
          fx.known,
          sets,
          menuSurface,
          watch,
        );
        return ui.documentSurfaceEntries(
          surface,
          doc,
          draft,
          actions,
          items,
          {},
          watch,
        );
      };
      // Unknown: neither, since each toggles a state the menu cannot yet name.
      const unknown = ids(build(null));
      assert.ok(!unknown.includes("watch") && !unknown.includes("mute"), label);
      for (const [state, words] of [
        ["default", ["Watch", "Mute"]],
        ["watch", ["Unwatch", "Mute"]],
        ["mute", ["Watch", "Unmute"]],
      ]) {
        const entries = build(state);
        assert.deepEqual(ui.menuOrderProblems("item", ids(entries)), [], label);
        const watch = entries.find((entry) => entry.id === "watch");
        const mute = entries.find((entry) => entry.id === "mute");
        assert.deepEqual(
          [watch?.label, mute?.label],
          words,
          `${label} ${state}`,
        );
        // Nothing else changes: the known state only adds the two entries.
        assert.deepEqual(
          ids(entries).filter((id) => id !== "watch" && id !== "mute"),
          unknown,
          label,
        );
      }
    }
  }
});
