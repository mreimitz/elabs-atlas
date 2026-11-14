/**
 * DG-153 task 4 — the explorer's item menus and detail card (concept RS-11 §6.5, §6.6):
 *
 * - the tree's and the Home tiles' menus are what they were before the explorer (snapshot taken
 *   before the change) for a Personal owner, a Public reader and a Public administrator;
 * - the explorer's menus add exactly Open to the tree's (DG-315: the tree's row offers Copy,
 *   Suggest changes or Publish, History and Used in where the File menu offers them, as the
 *   explorer does), and a viewer gets no authoring item;
 * - a library entry (a published document the person only reads) offers no authoring item, the
 *   same items in the tree and the explorer (DG-315; before, the tree showed it no menu);
 * - the detail card says a folder's role, access mode and owners, and a document's status and
 *   kind;
 * - the explorer closes when the shell that draws it unmounts;
 * - a right-click or Shift+F10 inside an open item menu leaves the background menu shut.
 *
 * Static markup for the card; the stores are prepared directly, so no request is made.
 */
// First: the client-only stores render with their client snapshot.
import "./helpers/ssr-client-stores.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { act, createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
  await runnerImport(`${root}/scripts/tests/helpers/explorer-menus-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const byName = new Map([
  [fx.personalRoot.id, "Personal"],
  [fx.personalDiagrams.id, "Personal Diagrams"],
  [fx.personalPlain.id, "Projects"],
  [fx.publicRoot.id, "Public"],
  [fx.publicDiagrams.id, "Public Diagrams"],
  [fx.publicPlain.id, "Architecture"],
]);
const parentOf = (doc) => fx.known.find((f) => f.id === doc.folderId);

/** The tree's and tiles' lists, computed as the tree computes them (`FolderNode`). */
function treeAndTile(session) {
  const sets = ui.folderActionSets(session, fx.personalRoot.id);
  const tree = {};
  const tile = {};
  for (const f of fx.known) {
    const own = ui.actionsForFolder(f, fx.known, sets);
    const owned = own.owns ? own.owns(f) : ui.ownsFolder(session, f);
    tree[byName.get(f.id)] = ui
      .folderMenuItems(
        own,
        owned,
        ui.mayBePersonalRoot(f),
        f.slot !== undefined,
      )
      .join(" ");
    tile[byName.get(f.id)] = ui
      .tileMenuItems(session, f, own.personal === true, fx.known)
      .join(" ");
  }
  const docs = {};
  for (const [name, doc] of [
    ["draft", fx.draft],
    ["publishedDraft", fx.publishedDraft],
    ["public", { ...fx.draft, folderId: fx.publicPlain.id }],
  ])
    docs[name] = ui
      .documentMenuItems(ui.actionsForFolder(parentOf(doc), fx.known, sets))
      .join(" ");
  return { tree, tile, docs };
}

// Snapshot of the lists before task 4 (the tree with its default surface, the tiles); DG-181
// added Publish folder to Public… on the Personal folders below the fixed ones.
const PERSONAL_TREE = {
  Personal:
    "new-diagram import-yaml import-folder new-folder new-project new-product new-product-from-catalog share move",
  // DG-297: a former fixed-style folder is an ordinary Personal folder.
  "Personal Diagrams":
    "new-diagram import-yaml import-folder new-folder new-project new-product new-product-from-catalog share rename move publish-folder delete",
  Projects:
    "new-diagram import-yaml import-folder new-folder new-project new-product new-product-from-catalog share rename move publish-folder delete",
};
const PERSONAL_TILE = {
  Personal: "new-folder share move",
  "Personal Diagrams": "new-folder share rename move publish-folder delete",
  Projects: "new-folder share rename move publish-folder delete",
};
const BEFORE = {
  owner: {
    tree: {
      ...PERSONAL_TREE,
      Public: "access",
      "Public Diagrams": "access",
      Architecture: "access",
    },
    tile: {
      ...PERSONAL_TILE,
      Public: "access",
      "Public Diagrams": "access",
      Architecture: "access",
    },
    docs: {
      draft: "copy-link access rename move delete",
      publishedDraft: "copy-link access rename move delete",
      public: "copy-link access",
    },
  },
  admin: {
    tree: {
      ...PERSONAL_TREE,
      Public: "new-diagram import-yaml import-folder new-folder access",
      "Public Diagrams":
        "new-diagram import-yaml import-folder new-folder access",
      Architecture:
        "new-diagram import-yaml import-folder new-folder access rename move delete",
    },
    tile: {
      ...PERSONAL_TILE,
      Public: "new-folder access",
      "Public Diagrams": "new-folder access",
      Architecture: "new-folder access rename move delete",
    },
    docs: {
      draft: "copy-link access rename move delete",
      publishedDraft: "copy-link access rename move delete",
      public: "copy-link access rename move delete",
    },
  },
};
// The reader owns none of Personal's folders, so those offer no share, rename, move or delete.
BEFORE.reader = {
  tree: {
    Personal:
      "new-diagram import-yaml import-folder new-folder new-project new-product new-product-from-catalog access",
    "Personal Diagrams":
      "new-diagram import-yaml import-folder new-folder new-project new-product new-product-from-catalog access",
    Projects:
      "new-diagram import-yaml import-folder new-folder new-project new-product new-product-from-catalog access",
    Public: "access",
    "Public Diagrams": "access",
    Architecture: "access",
  },
  tile: {
    Personal: "new-folder access",
    "Personal Diagrams": "new-folder access",
    Projects: "new-folder access",
    Public: "access",
    "Public Diagrams": "access",
    Architecture: "access",
  },
  docs: BEFORE.owner.docs,
};

test("the tree's and the tiles' menus are unchanged for an owner, a reader and an administrator", () => {
  for (const [name, session] of Object.entries(fx.sessions))
    assert.deepEqual(treeAndTile(session), BEFORE[name], name);
});

test("the explorer adds Open to the tree's items, nothing else (DG-315)", () => {
  for (const [name, session] of Object.entries(fx.sessions)) {
    const sets = ui.folderActionSets(session, fx.personalRoot.id);
    for (const f of fx.known) {
      const tree = ui.folderMenu(session, f, fx.known, sets, "tree").items;
      const explorer = ui.folderMenu(session, f, fx.known, sets).items;
      // A folder gains only Open.
      assert.deepEqual(explorer, ["open", ...tree], `${name} ${f.name}`);
    }
    for (const doc of [fx.draft, fx.publishedDraft]) {
      const tree = ui.documentMenu(session, doc, doc, fx.known, sets, "tree");
      const explorer = ui.documentMenu(session, doc, doc, fx.known, sets);
      assert.deepEqual(
        explorer.items,
        ["open", ...tree.items],
        `${name} ${doc.title}`,
      );
    }
  }
  const owner = fx.sessions.owner;
  const sets = ui.folderActionSets(owner, fx.personalRoot.id);
  const items = (doc) =>
    ui.documentMenu(owner, doc, doc, fx.known, sets).items.join(" ");
  // A private draft never published: no copy (nothing published to copy), Publish to Public
  // (it is in Personal and has no lineage), History, Used in. Only its owner reads the folder,
  // so no Publish… in place (owner 2026-11-05).
  assert.equal(
    items(fx.draft),
    "open copy-link access rename move publish history used-in delete",
  );
  // A draft with a publication: Make a copy too (so labelled in Personal).
  assert.equal(
    items(fx.publishedDraft),
    "open copy-link access rename move copy publish history used-in delete",
  );
  // The owner's draft in Public: never Publish to Public, and no Publish… either (saves there
  // publish themselves, owner 2026-11-05); its copy is labelled Copy to Personal.
  assert.equal(
    items({ ...fx.publishedDraft, folderId: fx.publicPlain.id }),
    "open copy-link access copy history used-in",
  );
  // The Personal root offers what the Personal row offers (never Share or Move), New project…
  // and New product… included (DG-297: the server accepts the own Personal root as parent).
  assert.equal(
    ui.folderMenu(owner, fx.personalRoot, fx.known, sets).items.join(" "),
    "open new-diagram import-yaml import-folder new-folder new-project new-product new-product-from-catalog",
  );
});

test("a viewer gets no rename, move, delete, sharing or new item", () => {
  const authoring = [
    "new-diagram",
    "import-yaml",
    "import-folder",
    "new-folder",
    "share",
    "rename",
    "move",
    "delete",
    "copy",
    "submit",
    "publish",
    "history",
  ];
  const session = fx.viewer;
  const sets = ui.folderActionSets(session, fx.personalRoot.id);
  const shared = [...fx.known, fx.sharedFolder];
  for (const f of [fx.sharedFolder, fx.publicRoot, fx.publicPlain]) {
    const items = ui.folderMenu(session, f, shared, sets).items;
    for (const item of authoring)
      assert.ok(!items.includes(item), `${f.name}: ${item}`);
    assert.deepEqual(items, ["open", "access"], f.name);
  }
  const doc = { ...fx.draft, folderId: fx.sharedFolder.id, ownerId: "x" };
  const items = ui.documentMenu(session, doc, doc, shared, sets).items;
  for (const item of authoring) assert.ok(!items.includes(item), item);
  assert.deepEqual(items, ["open", "copy-link", "access", "used-in"]);
  // The Public reader's explorer offers no authoring item in Public either.
  const reader = fx.sessions.reader;
  const readerSets = ui.folderActionSets(reader, fx.personalRoot.id);
  for (const f of [fx.publicRoot, fx.publicDiagrams, fx.publicPlain])
    assert.deepEqual(
      ui.folderMenu(reader, f, fx.known, readerSets).items,
      ["open", "access"],
      f.name,
    );
});

test("a library entry offers no authoring item, the same in the tree and the explorer", () => {
  for (const [name, session] of Object.entries(fx.sessions)) {
    const sets = ui.folderActionSets(session, fx.personalRoot.id);
    const tree = ui.documentMenu(
      session,
      fx.library,
      null,
      fx.known,
      sets,
      "tree",
    );
    // DG-315: Copy link, Copy to Personal (copy.create is offered), the reader's Suggest
    // changes… (it is in Public) and Used in; before, the tree showed it no menu.
    assert.deepEqual(
      tree.items,
      ["copy-link", "copy", "submit", "used-in"],
      name,
    );
    const explorer = ui.documentMenu(session, fx.library, null, fx.known, sets);
    assert.deepEqual(explorer.items, ["open", ...tree.items], name);
    const item = {
      kind: "document",
      id: fx.library.id,
      listing: fx.library,
      draft: null,
    };
    assert.deepEqual(
      ui.explorerMenuItems(session, item, fx.known, sets),
      ["open", "copy-link", "copy", "submit", "used-in"],
      name,
    );
  }
});

test("Shift+F10 and the context-menu key open the focused item's right-click menu", () => {
  // Node has no MouseEvent; the handler builds one as the browser's own right-click.
  const hadMouseEvent = "MouseEvent" in globalThis;
  if (!hadMouseEvent)
    globalThis.MouseEvent = class {
      constructor(type, init) {
        Object.assign(this, init, { type });
      }
    };
  try {
    const sent = [];
    const element = {
      getBoundingClientRect: () => ({ left: 100, bottom: 240, width: 200 }),
      dispatchEvent: (event) => sent.push(event),
    };
    const press = (key, keys = {}) => {
      const event = {
        key,
        shiftKey: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        defaultPrevented: false,
        ...keys,
        target: element,
        currentTarget: element,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      ui.openMenuFromKeys(event);
      return event;
    };
    const shiftF10 = press("F10", { shiftKey: true });
    assert.equal(shiftF10.defaultPrevented, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].type, "contextmenu");
    assert.equal(sent[0].bubbles, true);
    assert.equal(sent[0].cancelable, true);
    assert.deepEqual([sent[0].clientX, sent[0].clientY], [124, 240]);
    press("ContextMenu");
    assert.equal(sent.length, 2);
    // F10 alone, a modified Shift+F10 and a key an inner trigger already took open nothing.
    assert.equal(press("F10").defaultPrevented, false);
    press("F10", { shiftKey: true, metaKey: true });
    press("F10", { shiftKey: true, defaultPrevented: true });
    press("Enter");
    assert.equal(sent.length, 2);
  } finally {
    if (!hadMouseEvent) delete globalThis.MouseEvent;
  }
});

test("a right-click or Shift+F10 inside an open item menu leaves the background menu shut", () => {
  // An open item menu is a portal: its events reach the background's handlers through React,
  // with a target outside the background's element.
  const hadNode = "Node" in globalThis;
  const hadMouseEvent = "MouseEvent" in globalThis;
  if (!hadNode) globalThis.Node = class {};
  if (!hadMouseEvent)
    globalThis.MouseEvent = class {
      constructor(type, init) {
        Object.assign(this, init, { type });
      }
    };
  try {
    const sent = [];
    const element = () =>
      Object.assign(new globalThis.Node(), {
        getBoundingClientRect: () => ({ left: 0, bottom: 0, width: 0 }),
        dispatchEvent: (event) => sent.push(event),
      });
    const row = element();
    const menuItem = element();
    const background = Object.assign(element(), {
      contains: (node) => node === background || node === row,
    });
    const event = (target, extra = {}) => ({
      key: "F10",
      shiftKey: true,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      defaultPrevented: false,
      ...extra,
      target,
      currentTarget: background,
      preventDefault() {
        this.defaultPrevented = true;
      },
    });
    const { onKeyDown, onContextMenu } = ui.backgroundMenuHandlers;

    // In the open item menu: Shift+F10 sends nothing, and a right-click is marked handled, so
    // the background trigger (which opens only for an event not prevented) stays shut.
    const keys = event(menuItem);
    onKeyDown(keys);
    assert.equal(
      sent.length,
      0,
      "no right-click is sent for a key in the item menu",
    );
    assert.equal(keys.defaultPrevented, false, "the menu keeps its own key");
    const click = event(menuItem);
    onContextMenu(click);
    assert.equal(
      click.defaultPrevented,
      true,
      "the background menu does not open",
    );

    // In the background itself both still open its menu.
    const own = event(background);
    onKeyDown(own);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].type, "contextmenu");
    const ownClick = event(row);
    onContextMenu(ownClick);
    assert.equal(ownClick.defaultPrevented, false, "the background menu opens");
  } finally {
    if (!hadNode) delete globalThis.Node;
    if (!hadMouseEvent) delete globalThis.MouseEvent;
  }
});

// ── The detail card ─────────────────────────────────────────────────────────────────────

function prepareStores() {
  ui.configureManaged({});
  ui.managedNavStore.set({
    personal: {
      status: "ready",
      area: {
        status: "ready",
        root: fx.personalRoot,
        folders: [fx.personalDiagrams, fx.personalPlain],
        cursor: null,
        createFolder: async () => fx.personalRoot,
      },
      error: null,
    },
    shared: {
      status: "ready",
      error: null,
      folders: [fx.sharedFolder],
      cursor: null,
    },
    public: { status: "ready", area: { status: "absent" }, error: null },
    expanded: new Set(),
    documents: {
      [fx.personalPlain.id]: {
        status: "ready",
        error: null,
        items: [fx.draft],
        cursors: { mine: null, "shared-drafts": null, library: null },
      },
      [fx.sharedFolder.id]: {
        status: "ready",
        error: null,
        items: [{ ...fx.library, folderId: fx.sharedFolder.id }],
        cursors: { mine: null, "shared-drafts": null, library: "next" },
      },
    },
  });
}

function renderDetails(folder, selection, session = fx.sessions.owner) {
  ui.explorerStore.set({ open: true, folderId: folder.id, selection });
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: session },
      h(ui.ExplorerPanel, { folder }),
    ),
  );
}

/** A person's picture, which shows their initials until it loads: not part of a value's text. */
const AVATAR =
  /<span[^>]*data-slot="person-avatar"[^>]*>(?:<span[^>]*>[^<]*<\/span>)*<\/span>/g;

/** The value the card gives for `term` (its `<dt>`), as text. */
function fact(html, term) {
  const match = html.match(
    new RegExp(`<dt[^>]*>${term}</dt><dd[^>]*>(.*?)</dd>`),
  );
  return match ? match[1].replace(AVATAR, "").replace(/<[^>]+>/g, "") : null;
}

/** The card's actions: its main button, then its "…" menu's entries (owner 2026-10-22). */
function detailActions(html) {
  return [
    ...[...html.matchAll(/data-detail-action="([^"]+)"/g)].map((m) => m[1]),
    ...[...html.matchAll(/data-menu-items="([^"]*)"/g)].flatMap((m) =>
      m[1].split(" ").filter(Boolean),
    ),
  ];
}

/** The people the card names, as `[name, role]`, owner first. */
function people(html) {
  return [
    ...html
      .replace(AVATAR, "")
      .matchAll(/<li data-slot="detail-person"[^>]*>(.*?)<\/li>/g),
  ].map((m) => {
    const texts = [...m[1].matchAll(/>([^<>]+)</g)].map((t) => t[1]);
    return [texts[0], texts.at(-1)];
  });
}

test("a folder's card says its role, access mode and owners", () => {
  prepareStores();
  // The person's own folder: they own it.
  const own = renderDetails(fx.personalRoot, fx.personalPlain.id);
  assert.match(own, /data-detail-kind="folder"/);
  assert.equal(fact(own, "Your role"), "Owner");
  assert.equal(fact(own, "Access"), "Inherited from the folder above");
  assert.equal(fact(own, "Owners"), "You");
  assert.equal(fact(own, "Area"), "Personal");
  assert.equal(fact(own, "Location"), "Personal / Projects");
  assert.equal(fact(own, "Contents"), "0 folders, 1 document");
  // Its actions, from the same entries as its menu (never Open or Import YAML): Share as its
  // button, the rest in its "…" menu.
  assert.deepEqual(detailActions(own), [
    "share",
    "rename",
    "move",
    "new-diagram",
    "new-folder",
    "delete",
  ]);
  assert.match(own, /data-detail-action="share"/);
  assert.match(
    own,
    /aria-label="More actions for [^"]+" data-slot="item-actions"/,
  );
  // A colleague's restricted folder, shared with the person: its named owner.
  const shared = renderDetails(fx.sharedFolder, null);
  assert.equal(fact(shared, "Owners"), "Alex Owner");
  assert.equal(fact(shared, "Access"), "Restricted");
  assert.equal(fact(shared, "Area"), "Shared with me");
  assert.equal(fact(shared, "Contents"), "0 folders, 1+ documents");
  // Who has access loads in the dialog's own read-only body.
  assert.match(shared, /Checking access/);
});

test("a document's card says its status and kind; a library entry its publication", () => {
  prepareStores();
  const html = renderDetails(fx.personalPlain, fx.draft.id);
  assert.match(html, /data-detail-kind="document"/);
  assert.equal(fact(html, "Status"), "Draft");
  assert.equal(fact(html, "Kind"), ui.kindLabel("diagram"));
  // Who owns it comes first, under People; its other contributors load with its versions.
  assert.deepEqual(people(html), [["You", "Owner"]]);
  assert.match(html, /data-detail-section="people"/);
  assert.equal(fact(html, "Visibility"), "Private draft");
  assert.equal(fact(html, "Location"), "Personal / Projects");
  // The read-only history summary (loading here), and no Restore anywhere.
  assert.match(html, /data-detail-section="history"/);
  assert.match(html, /Loading versions/);
  assert.doesNotMatch(html, /Restore/);
  assert.match(html, /data-detail-action="open"/);
  assert.deepEqual(detailActions(html), [
    "open",
    "rename",
    "move",
    "publish",
    "share",
    "access",
    "delete",
  ]);

  const library = renderDetails(fx.sharedFolder, fx.library.id);
  assert.equal(fact(library, "Status"), "Published");
  assert.equal(
    fact(library, "Publication"),
    `Version ${fx.library.publicationNumber}`,
  );
  assert.doesNotMatch(library, /data-detail-section="history"/);
  // Reading only: Open and Make a copy; Used in is a section.
  assert.deepEqual(detailActions(library), ["open", "copy"]);
  assert.match(library, /data-detail-section="used-in"/);
});

test("with nothing selected the card describes the current folder", () => {
  assert.equal(ui.detailItem(null, [], null), null);
  const item = ui.detailItem(fx.personalPlain, [], "gone");
  assert.equal(item.kind, "folder");
  assert.equal(item.id, fx.personalPlain.id);
});

// ── The shell's explorer ─────────────────────────────────────────────────────────────────

test("the explorer closes when the shell that draws it unmounts, and not before", async () => {
  // A client root on a stand-in container: only the effect and its cleanup run.
  const noop = () => {};
  const doc = {
    nodeType: 9,
    addEventListener: noop,
    removeEventListener: noop,
    activeElement: null,
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const hadWindow = "window" in globalThis;
  if (!hadWindow)
    globalThis.window = {
      addEventListener: noop,
      removeEventListener: noop,
      HTMLIFrameElement: class {},
    };
  const container = {
    nodeType: 1,
    tagName: "DIV",
    nodeName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    ownerDocument: doc,
    addEventListener: noop,
    removeEventListener: noop,
  };
  const { createRoot } = await import("react-dom/client");
  ui.explorerActions.open(fx.personalPlain.id);
  function Shell() {
    ui.useCloseExplorerOnUnmount();
    return null;
  }
  const rootNode = createRoot(container);
  await act(() => rootNode.render(h(Shell)));
  // Mounted (and re-rendered): the explorer stays open.
  await act(() => rootNode.render(h(Shell)));
  assert.equal(ui.explorerStore.get().open, true);
  // Another tab's document: its page (a shell of its own) takes the old one's place in one
  // commit, a moment after the person opened the explorer. It stays open.
  await act(() => rootNode.render(h(Shell, { key: "another document" })));
  assert.equal(ui.explorerStore.get().open, true);
  await act(() => rootNode.unmount());
  assert.equal(ui.explorerStore.get().open, false);
});

test("Show in Explorer opens the explorer on the row's folder, with the document selected (owner 2026-10-17)", () => {
  ui.explorerActions.close();
  let shown = 0;
  const folder = ui.showInExplorerEntry(fx.personalPlain.id);
  assert.equal(folder.id, "show-in-explorer");
  assert.equal(folder.label, "Show in Explorer");
  assert.equal(folder.dialog, false);
  folder.run(null);
  assert.equal(ui.explorerStore.get().open, true);
  assert.equal(ui.explorerStore.get().folderId, fx.personalPlain.id);
  ui.explorerActions.close();
  const doc = ui.showInExplorerEntry(fx.personalPlain.id, "doc-1", () => {
    shown += 1;
  });
  doc.run(null);
  assert.equal(ui.explorerStore.get().open, true);
  assert.equal(ui.explorerStore.get().folderId, fx.personalPlain.id);
  assert.equal(ui.explorerStore.get().selection, "doc-1");
  assert.equal(shown, 1);
  ui.explorerActions.close();
});

test("a document's contributors: everyone but its owner who saved a version, most versions first", () => {
  const owner = "owner-id";
  const self = "self-id";
  const rev = (actorId, displayName) => ({
    actorId,
    author: displayName ? { id: actorId, displayName } : undefined,
  });
  assert.deepEqual(
    ui.contributorsOf(
      [
        rev(owner, "Olga Owner"),
        rev("ada", "Ada Lovelace"),
        rev(self),
        rev(self),
        rev("ada", "Ada Lovelace"),
        rev(self),
        rev("bob"),
      ],
      owner,
      self,
    ),
    [
      { subjectId: self, name: "You", versions: 3 },
      { subjectId: "ada", name: "Ada Lovelace", versions: 2 },
      { subjectId: "bob", name: "Another author", versions: 1 },
    ],
  );
  // The owner alone: no contributors.
  assert.deepEqual(ui.contributorsOf([rev(owner)], owner, self), []);
});
