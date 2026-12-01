/**
 * DG-187 milestones 2-5 — every surface draws its menu through the shared builders:
 *
 * - each surface's entry ids pass `menuOrderProblems` (no reorder, no undefined entry);
 * - one diagram keeps the same relative order on the Home card, the Explorer row and the title
 *   menu, and offers Copy link on all four item surfaces;
 * - a document's title menu has no Import file / Replace content…, and Replace from Markdown…
 *   stays held back;
 * - a catalog folder offers no New diagram or Import file on any folder surface;
 * - a folder surface never shows two entries with one label (New folder / New media folder are
 *   never offered together);
 * - the Personal root's right-click and "…" menus are built from one list.
 */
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
  await runnerImport(`${root}/scripts/tests/helpers/surface-menus-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const ids = (entries) => entries.map((entry) => entry.id);
const FOLDER_SURFACES = ["sidebar", "explorer", "new-menu"];

const catalogRoot = {
  ...fx.publicPlain,
  id: "cat-root",
  parentId: null,
  slot: "catalog-root",
  name: "Catalog",
};
const vendor = {
  ...fx.publicPlain,
  id: "cat-vendor",
  parentId: "cat-root",
  slot: undefined,
  name: "AWS",
};
const withCatalog = [...fx.known, catalogRoot, vendor];

function folderIds(session, folder, surface, known) {
  const sets = ui.folderActionSets(session, fx.personalRoot.id);
  const { actions, items } = ui.folderMenu(
    session,
    folder,
    known,
    sets,
    "explorer",
  );
  return ids(ui.folderSurfaceEntries(surface, folder, actions, items, known));
}

test("every folder surface's ids keep the definition order for every session and folder", () => {
  for (const [name, session] of Object.entries(fx.sessions))
    for (const folder of withCatalog)
      for (const surface of FOLDER_SURFACES)
        assert.deepEqual(
          ui.menuOrderProblems(
            "folder",
            folderIds(session, folder, surface, withCatalog),
          ),
          [],
          `${name} ${folder.name} ${surface}`,
        );
});

test("a catalog folder offers no New diagram or Import file on any folder surface", () => {
  const admin = fx.sessions.admin;
  for (const folder of [catalogRoot, vendor])
    for (const surface of FOLDER_SURFACES) {
      const list = folderIds(admin, folder, surface, withCatalog);
      assert.ok(!list.includes("new-diagram"), `${folder.name} ${surface}`);
      assert.ok(!list.includes("import-file"), `${folder.name} ${surface}`);
    }
  // The same session keeps them in an ordinary Public folder it may create in.
  assert.ok(
    folderIds(admin, fx.publicPlain, "explorer", withCatalog).includes(
      "new-diagram",
    ),
  );
});

test("no folder surface shows two entries with one label, and New folder never meets New media folder", () => {
  for (const [name, session] of Object.entries(fx.sessions))
    for (const folder of withCatalog) {
      const sets = ui.folderActionSets(session, fx.personalRoot.id);
      const { actions, items } = ui.folderMenu(
        session,
        folder,
        withCatalog,
        sets,
        "explorer",
      );
      for (const surface of FOLDER_SURFACES) {
        const entries = ui.folderSurfaceEntries(
          surface,
          folder,
          actions,
          items,
          withCatalog,
        );
        const labels = entries.map((entry) => entry.label);
        assert.equal(
          new Set(labels).size,
          labels.length,
          `${name} ${folder.name} ${surface}`,
        );
        assert.ok(
          !(
            ids(entries).includes("new-folder") &&
            ids(entries).includes("new-media-folder")
          ),
          `${name} ${folder.name} ${surface}`,
        );
      }
    }
  // The explorer's New menu offers one of the two, by where it is. Inside a catalog folder only
  // the catalog's own items; at the catalog's top level they follow the folder's (owner
  // 2026-10-28: the button stays, and offers the catalog's uploads).
  const items = { media: ["m"], folder: ["f"], catalog: ["c"] };
  assert.deepEqual(
    ui.chooseNewItems({ media: true, catalogShown: false }, items),
    ["m"],
  );
  assert.deepEqual(
    ui.chooseNewItems({ media: false, catalogShown: false }, items),
    ["f", "c"],
  );
  assert.deepEqual(
    ui.chooseNewItems({ media: false, catalogShown: true }, items),
    ["c"],
  );
});

test("the catalog offers New folder and Upload icon where it can hold them, to the people who may", () => {
  const all = { folders: true, images: true };
  const at = (path, vendor, rights = all) =>
    ui.catalogNewItemIds({ path, vendor }, rights);
  assert.deepEqual(at(null, null), ["upload-icon"]);
  assert.deepEqual(at("acme", "acme"), ["new-catalog-folder", "upload-icon"]);
  assert.deepEqual(at("acme/analytics", "acme"), [
    "new-catalog-folder",
    "upload-icon",
  ]);
  assert.deepEqual(at("custom", "custom"), ["upload-icon"]);
  for (const [path, vendor] of [
    ["acme-group", null],
    ["design", "design"],
    ["lucide", "lucide"],
  ])
    assert.deepEqual(at(path, vendor), [], path);
  assert.deepEqual(at("acme", "acme", { folders: true, images: false }), [
    "new-catalog-folder",
  ]);
  assert.deepEqual(at(null, null, { folders: true, images: false }), []);
  assert.deepEqual(at("acme", "acme", { folders: false, images: false }), []);
});

test("one diagram keeps its relative order across the Home card, the Explorer row and the title menu, with Copy link on all four item surfaces", () => {
  const owner = fx.sessions.owner;
  const sets = ui.folderActionSets(owner, fx.personalRoot.id);
  const doc = fx.draft;
  const menu = (surface) => {
    const { actions, items } = ui.documentMenu(
      owner,
      doc,
      doc,
      fx.known,
      sets,
      surface === "tree" ? "tree" : undefined,
    );
    return ids(
      ui.documentSurfaceEntries(
        ui.itemSurfaceOf(surface),
        doc,
        doc,
        actions,
        items,
      ),
    );
  };
  // The Home card draws the explorer's own list (useItemEntries).
  const home = menu("explorer");
  const explorer = menu("explorer");
  const tree = menu("tree");
  const title = ids(
    ui.managedFileMenuEntries({
      document: { kind: doc.kind, publicationId: null },
      head: { valid: true },
      settled: true,
      permissions: ui.documentPermissions(owner, {
        kind: doc.kind,
        publicationId: null,
      }),
    }),
  );
  for (const [name, list] of Object.entries({ home, explorer, tree, title })) {
    assert.ok(list.includes("copy-link"), name);
    assert.deepEqual(ui.menuOrderProblems("item", list), [], name);
  }
  const shared = (a, b) => a.filter((id) => b.includes(id));
  assert.deepEqual(shared(home, title), shared(title, home));
  assert.deepEqual(shared(explorer, title), shared(title, explorer));
});

test("a document's title menu has Replace from Markdown…, no Import file or Replace content…; a diagram's follows Export", () => {
  const owner = fx.sessions.owner;
  const entries = (kind) =>
    ids(
      ui.managedFileMenuEntries({
        document: { kind, publicationId: null },
        // A head always carries its text (DG-199 reads it for Properties…).
        head: { valid: true, yaml: "" },
        settled: true,
        permissions: ui.documentPermissions(owner, {
          kind,
          publicationId: null,
        }),
      }),
    );
  const doc = entries("doc");
  for (const id of ["import", "import-file", "replace-content"])
    assert.ok(!doc.includes(id), id);
  // DG-201: a document's counterpart of Replace content….
  assert.ok(doc.includes("replace-markdown"));
  const diagram = entries("diagram");
  assert.equal(
    diagram.indexOf("replace-content"),
    diagram.indexOf("export") + 1,
  );
  assert.ok(!diagram.includes("replace-markdown"), "a document's only");
  assert.ok(!diagram.includes("import"));
});

test("the export action is offered to diagrams, components and catalog entries, not documents", () => {
  const def = ui.ITEM_ACTIONS.find((d) => d.id === "export");
  assert.deepEqual([...def.kinds].sort(), [
    "catalog-entry",
    "component",
    "diagram",
  ]);
});

// The Personal root's right-click and "…" menus are compared on the rendered sidebar
// (managed-ui-render.test.mjs, "the Personal row's right-click menu lists its … menu's entries").

const titleIds = (kind, textChangeable) =>
  ids(
    ui.managedFileMenuEntries(
      {
        document: { kind, publicationId: null },
        head: { valid: true },
        settled: true,
        permissions: ui.documentPermissions(fx.sessions.owner, {
          kind,
          publicationId: null,
        }),
      },
      textChangeable,
    ),
  );

test("Replace content… is offered exactly where the open text may change: not in the visual lens or mid-switch", () => {
  const before = ui.lensStore.get();
  try {
    ui.lensStore.set({ target: "technical", position: 0 });
    assert.ok(titleIds("diagram").includes("replace-content"), "technical");
    ui.lensStore.set({ target: "visual", position: 1 });
    assert.ok(!titleIds("diagram").includes("replace-content"), "visual");
    ui.lensStore.set({ target: "technical", position: 0.5 });
    assert.ok(!titleIds("diagram").includes("replace-content"), "mid-switch");
    // Only Replace content goes: the rest of the menu is the same.
    ui.lensStore.set({ target: "technical", position: 0 });
    assert.deepEqual(
      titleIds("diagram", false),
      titleIds("diagram").filter((id) => id !== "replace-content"),
    );
  } finally {
    ui.lensStore.set(before);
  }
});

test("Replace content… is not offered on a drilled-into part, even in the technical lens", () => {
  const before = ui.lensStore.get();
  const hadWindow = "window" in globalThis;
  globalThis.window ??= {
    location: { hash: "", pathname: "/", search: "" },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    history: { replaceState() {} },
  };
  const hash = globalThis.window.location.hash;
  const doc = "11111111-1111-4111-8111-111111111111";
  // `#m/doc/<id>` is a document route only once the managed routes are on (default: off).
  ui.setManagedRoutes(true);
  try {
    ui.lensStore.set({ target: "technical", position: 0 });
    globalThis.window.location.hash = `#m/doc/${doc}`;
    assert.ok(titleIds("diagram").includes("replace-content"), "plain route");
    globalThis.window.location.hash = `#m/doc/${doc}&into=edge.core`;
    assert.ok(!titleIds("diagram").includes("replace-content"), "into");
  } finally {
    ui.setManagedRoutes(false);
    globalThis.window.location.hash = hash;
    if (!hadWindow) delete globalThis.window;
    ui.lensStore.set(before);
  }
});

/** A picked file as `readYamlFile` reads it: a size and its bytes. */
const picked = (text, name = "cart.yaml") => {
  const bytes =
    typeof text === "string" ? new TextEncoder().encode(text) : text;
  return {
    name,
    size: bytes.length,
    arrayBuffer: async () => bytes.buffer.slice(0),
  };
};

/** The page the stores read, and the open managed document `d1`, in edit mode. */
function openManaged(mode) {
  globalThis.window ??= {
    location: { hash: "#m/doc/d1", pathname: "/", search: "" },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    history: { replaceState() {} },
  };
  const key = ui.managedPath("d1");
  ui.diagramStore.set({ path: key });
  ui.modeStore.set({ modes: { [key]: mode }, locks: {} });
  ui.lensStore.set({ target: "technical", position: 0 });
  return key;
}

test("a confirmed Replace content writes the text, and fails loudly where the text cannot change", async () => {
  const before = ui.lensStore.get();
  const original = ui.diagramStore.get().text;
  const path = ui.diagramStore.get().path;
  const modes = ui.modeStore.get();
  try {
    openManaged("edit");
    const written = `${original}\n# replaced 1\n`;
    await ui.replaceContentApply(
      { kind: "diagram", id: "d1" },
      picked(written),
    )();
    assert.equal(ui.diagramStore.get().text, written);
    // The visual lens: nothing is written and the request does not succeed.
    ui.lensStore.set({ target: "visual", position: 1 });
    const refused = `${original}\n# replaced 2\n`;
    await assert.rejects(
      ui.replaceContentApply({ kind: "diagram", id: "d1" }, picked(refused))(),
      (error) =>
        error.message === ui.REPLACE_CONTENT_LABELS.notWritable("cart.yaml"),
    );
    assert.equal(ui.diagramStore.get().text, written);
  } finally {
    ui.lensStore.set(before);
    ui.modeStore.set({ modes: modes.modes, locks: modes.locks });
    ui.diagramStore.set({ text: original, path });
  }
});

test("Replace content reads the file with the import checks: too large or not UTF-8 writes nothing", async () => {
  const original = ui.diagramStore.get().text;
  const path = ui.diagramStore.get().path;
  const modes = ui.modeStore.get();
  try {
    openManaged("edit");
    const run = (file) =>
      ui.replaceContentApply({ kind: "diagram", id: "d1" }, file)();
    const big = picked("a");
    big.size = 1_000_001;
    await assert.rejects(run(big), /larger than/);
    await assert.rejects(
      run(picked(new Uint8Array([0xff, 0xfe, 0x41]))),
      /encoded data|not valid|invalid/i,
    );
    assert.equal(ui.diagramStore.get().text, original);
  } finally {
    ui.modeStore.set({ modes: modes.modes, locks: modes.locks });
    ui.diagramStore.set({ text: original, path });
  }
});

test("Replace content writes only into the document whose menu offered it", async () => {
  const original = ui.diagramStore.get().text;
  const path = ui.diagramStore.get().path;
  const modes = ui.modeStore.get();
  try {
    openManaged("edit");
    await assert.rejects(
      ui.replaceContentApply(
        { kind: "diagram", id: "other" },
        picked(`${original}\n# elsewhere\n`),
      )(),
      (error) =>
        error.message === ui.REPLACE_CONTENT_LABELS.notWritable("cart.yaml"),
    );
    assert.equal(ui.diagramStore.get().text, original);
  } finally {
    ui.modeStore.set({ modes: modes.modes, locks: modes.locks });
    ui.diagramStore.set({ text: original, path });
  }
});

test("Replace content switches a viewed document to edit mode, and writes nothing where a lock refuses", async () => {
  const original = ui.diagramStore.get().text;
  const path = ui.diagramStore.get().path;
  const modes = ui.modeStore.get();
  try {
    const key = openManaged("view");
    const written = `${original}\n# from view\n`;
    await ui.replaceContentApply(
      { kind: "diagram", id: "d1" },
      picked(written),
    )();
    assert.equal(ui.currentMode(), "edit");
    assert.equal(ui.diagramStore.get().text, written);
    // A lock that keeps the document in view refuses the switch: nothing is written.
    ui.diagramStore.set({ text: original });
    ui.modeStore.set({
      modes: { [key]: "view" },
      locks: { [key]: { mode: "view", reason: "test" } },
    });
    await assert.rejects(
      ui.replaceContentApply(
        { kind: "diagram", id: "d1" },
        picked(`${original}\n# locked\n`),
      )(),
      (error) =>
        error.message === ui.REPLACE_CONTENT_LABELS.notWritable("cart.yaml"),
    );
    assert.equal(ui.diagramStore.get().text, original);
  } finally {
    ui.modeStore.set({ modes: modes.modes, locks: modes.locks });
    ui.diagramStore.set({ text: original, path });
  }
});

test("the File menu's Rename hands focus back to the File menu when its dialog closes", async () => {
  const document = {
    id: "d1",
    kind: "diagram",
    title: "Cart",
    publicationId: null,
  };
  const entries = ui.managedFileMenuEntries(
    {
      document,
      head: { valid: true },
      settled: true,
      permissions: ui.documentPermissions(fx.sessions.owner, document),
    },
    true,
  );
  try {
    entries.find((entry) => entry.id === "rename").run(null);
    const { request } = ui.actionHostState();
    assert.equal(request.kind, "rename-document");
    assert.equal(typeof request.onClosed, "function");
  } finally {
    ui.closeAction();
  }
});

test("slot lookups over one known-folders array build the id map once", () => {
  const known = [fx.personalRoot, fx.personalPlain, ...fx.known];
  let maps = 0;
  const counted = Object.assign([...known], {
    map(...args) {
      maps += 1;
      return Array.prototype.map.apply(this, args);
    },
  });
  for (const folder of counted) {
    ui.inCatalogTree(folder, counted);
    ui.nearestSlot(folder.id, counted);
  }
  assert.equal(maps, 1);
});

// DG-489: Home's folder tile menu went with its Folders band. What this checked of it is shared
// with the sidebar row's menu, whose own item (Show in Explorer) sits beside the New group.
test("a sidebar folder menu is Show in Explorer then the shared sidebar builder's entries, and its New entries sit in a submenu beside it", () => {
  const owner = fx.sessions.owner;
  const sets = ui.folderActionSets(owner, fx.personalRoot.id);
  const { actions, items } = ui.folderMenu(
    owner,
    fx.personalPlain,
    fx.known,
    sets,
    "tree",
  );
  const show = ui.showInExplorerEntry(fx.personalPlain.id);
  const entries = ui.sidebarFolderEntries(
    fx.personalPlain,
    actions,
    true,
    show,
    fx.known,
  );
  const shared = ui.folderSurfaceEntries(
    "sidebar",
    fx.personalPlain,
    actions,
    items,
    fx.known,
  );
  assert.deepEqual(ids(entries), ["show-in-explorer", ...ids(shared)]);
  const own = ids(entries).slice(1);
  assert.deepEqual(
    own,
    own
      .slice()
      .sort(
        (a, b) =>
          ui.FOLDER_ACTIONS.findIndex((e) => e.id === a) -
          ui.FOLDER_ACTIONS.findIndex((e) => e.id === b),
      ),
  );
  const newOnly = entries.filter((entry) => entry.group === "new");
  assert.ok(newOnly.length > 0);
  // Alone, New-only entries stay flat; beside Show in Explorer they are one Sub.
  assert.deepEqual(ui.submenuParts(newOnly), [{ entries: newOnly }]);
  const beside = ui.submenuParts(entries).filter((part) => part.submenu);
  assert.equal(beside.length, 1);
  assert.equal(beside[0].submenu.label, "New");
  assert.deepEqual(ids(beside[0].entries), ids(newOnly));
  for (const as of ["dropdown", "context"]) {
    const Sub = as === "dropdown" ? ui.DropdownMenuSub : ui.ContextMenuSub;
    const out = ui.MenuEntryItems({
      entries,
      as,
      trigger: () => null,
    });
    assert.ok(
      [].concat(out).some((node) => node?.type === Sub),
      as,
    );
  }
});

test("a folder menu draws its New group as one submenu in its place; a New-only menu stays flat", () => {
  const owner = fx.sessions.owner;
  const sets = ui.folderActionSets(owner, fx.personalRoot.id);
  const { actions, items } = ui.folderMenu(
    owner,
    fx.personalPlain,
    fx.known,
    sets,
    "tree",
  );
  const entries = ui.folderSurfaceEntries(
    "sidebar",
    fx.personalPlain,
    actions,
    items,
    fx.known,
  );
  const parts = ui.submenuParts(entries);
  const sub = parts.filter((part) => part.submenu);
  assert.equal(sub.length, 1);
  assert.equal(sub[0].submenu.label, "New");
  // DG-201: Import folder… follows Import file… in the New submenu.
  assert.ok(ids(sub[0].entries).includes("import-folder"));
  assert.deepEqual(
    ids(sub[0].entries),
    ids(entries).filter((id) =>
      [
        "new-diagram",
        "import-file",
        "import-folder",
        "new-folder",
        // DG-297: an ordinary Personal folder takes a project or a product folder.
        "new-project",
        "new-product",
        // DG-259: From catalog entry… follows New product… wherever that is offered.
        "new-product-from-catalog",
      ].includes(id),
    ),
  );
  // Own actions, then New, then Access, then Delete: the flattened parts keep the list's order.
  assert.deepEqual(ids(parts.flatMap((part) => part.entries)), ids(entries));
  const at = parts.findIndex((part) => part.submenu);
  assert.ok(
    parts
      .slice(0, at)
      .every((part) => part.entries.every((e) => e.group === "own")),
  );
  assert.ok(
    parts
      .slice(at + 1)
      .every((part) =>
        part.entries.every((e) => e.group !== "new" && e.group !== "own"),
      ),
  );
  // The explorer's New button: only New entries, drawn flat.
  const newMenu = ui.folderSurfaceEntries(
    "new-menu",
    fx.personalPlain,
    actions,
    items,
    fx.known,
  );
  assert.ok(newMenu.length > 0);
  assert.deepEqual(ui.submenuParts(newMenu), [{ entries: newMenu }]);
});

/**
 * What `MenuEntryItems` returns, as a tree of elements: each Sub with the entry ids in its
 * content, and the entry ids drawn outside any Sub, in order. Walks elements, renders nothing.
 */
function drawn(as, entries) {
  const Sub = as === "dropdown" ? ui.DropdownMenuSub : ui.ContextMenuSub;
  const Content =
    as === "dropdown" ? ui.DropdownMenuSubContent : ui.ContextMenuSubContent;
  const Item = as === "dropdown" ? ui.DropdownMenuItem : ui.ContextMenuItem;
  // DG-493: Pin to Home is drawn by its own component, which draws the Item once it knows the pins.
  const isPinItem = (n) => Boolean(n.props?.entry?.pin);
  const out = { subs: [], flat: [], order: [] };
  const entryIds = (node) => {
    const found = [];
    const walk = (n) => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== "object") return;
      if (n.type === Item || isPinItem(n))
        found.push(n.props["data-menu-entry"]);
      else if (n.props?.children !== undefined) walk(n.props.children);
    };
    walk(node);
    return found;
  };
  const visit = (n) => {
    if (Array.isArray(n)) return n.forEach(visit);
    if (!n || typeof n !== "object") return;
    if (n.type === Sub) {
      const parts = [].concat(n.props.children);
      const content = parts.find((c) => c?.type === Content);
      assert.ok(content, "a Sub holds a SubContent");
      const inside = entryIds(content.props.children);
      out.subs.push(inside);
      out.order.push(...inside);
    } else if (n.type === Item || isPinItem(n)) {
      out.flat.push(n.props["data-menu-entry"]);
      out.order.push(n.props["data-menu-entry"]);
    } else if (n.props?.children !== undefined) visit(n.props.children);
  };
  visit(ui.MenuEntryItems({ entries, as, trigger: () => null }));
  return out;
}

test("MenuEntryItems draws a folder's New group inside exactly one Sub, in order, in the dropdown and the right-click menu", () => {
  const owner = fx.sessions.owner;
  const sets = ui.folderActionSets(owner, fx.personalRoot.id);
  const { actions, items } = ui.folderMenu(
    owner,
    fx.personalPlain,
    fx.known,
    sets,
    "tree",
  );
  const entries = ui.folderSurfaceEntries(
    "sidebar",
    fx.personalPlain,
    actions,
    items,
    fx.known,
  );
  const newIds = ids(entries.filter((entry) => entry.group === "new"));
  assert.ok(newIds.length > 1);
  for (const as of ["dropdown", "context"]) {
    const out = drawn(as, entries);
    assert.equal(out.subs.length, 1, as);
    assert.deepEqual(out.subs[0], newIds, as);
    assert.ok(!out.flat.some((id) => newIds.includes(id)), as);
    // Every entry is drawn once, in the list's order.
    assert.deepEqual(out.order, ids(entries), as);
  }
  // The explorer's New button: no Sub at all.
  const newMenu = ui.folderSurfaceEntries(
    "new-menu",
    fx.personalPlain,
    actions,
    items,
    fx.known,
  );
  for (const as of ["dropdown", "context"]) {
    const out = drawn(as, newMenu);
    assert.equal(out.subs.length, 0, as);
    assert.deepEqual(out.flat, ids(newMenu), as);
  }
});

test("nearestSlot: the first fixed folder going up, itself included", () => {
  const folders = [
    { id: "a", parentId: null, slot: "personal-root" },
    { id: "b", parentId: "a", slot: "personal-catalog" },
    { id: "c", parentId: "b" },
    { id: "d", parentId: "a" },
    { id: "loop1", parentId: "loop2" },
    { id: "loop2", parentId: "loop1" },
  ];
  assert.equal(ui.nearestSlot("b", folders), "personal-catalog");
  assert.equal(ui.nearestSlot("c", folders), "personal-catalog");
  assert.equal(ui.nearestSlot("d", folders), "personal-root");
  assert.equal(ui.nearestSlot("nope", folders), undefined);
  assert.equal(ui.nearestSlot("loop1", folders), undefined);
});

test("Components and Templates folders carry their own New label", () => {
  const sets = ui.folderActionSets(fx.sessions.admin, fx.personalRoot.id);
  const { actions, items } = ui.folderMenu(
    fx.sessions.admin,
    fx.publicPlain,
    fx.known,
    sets,
    "explorer",
  );
  const offers = ui.folderOffers(
    fx.publicPlain,
    { ...actions, newLabel: "New component…" },
    items,
    fx.known,
  );
  assert.equal(offers["new-diagram"]?.label, "New component…");
  const entries = ui.folderActionEntries("explorer", {}, offers);
  assert.equal(
    entries.find((e) => e.id === "new-diagram")?.label,
    "New component…",
  );
});

test("replacementFits refuses text over the kind's source limit", () => {
  assert.equal(ui.replacementFits("diagram", "a: 1\n"), true);
  assert.equal(
    ui.replacementFits("diagram", "x".repeat(50 * 1024 * 1024)),
    false,
  );
  assert.match(ui.REPLACE_CONTENT_LABELS.confirm, /Replace content/);
});
