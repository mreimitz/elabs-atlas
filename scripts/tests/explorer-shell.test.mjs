/**
 * DG-153 — the explorer shell and folder browser (concept RS-11 §6.1–6.4, criteria 2–4): the
 * browser's item order and status, the remembered folder falling back to Personal's root, the
 * `Mod+Shift+E` shortcut and its guards, and what the shell and the browser render. Static
 * markup only; the stores are prepared directly with schema-valid fixtures, so no request is
 * made.
 */
// First: the shell's client-only stores render with their client snapshot.
import "./helpers/ssr-client-stores.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  documentBody,
  folder,
  managedSession,
  managedValidator,
  OTHER,
  SUBJECT,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { publishedBody } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const css = readFileSync(`${root}/src/index.css`, "utf8");
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  innerWidth: 1440,
  location: {
    hash: "#home",
    pathname: "/",
    search: "",
    href: "http://x/#home",
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};

/** A key event target inside the elements `within` names (each a selector the keymap checks). */
class FakeElement {
  constructor(within = []) {
    this.within = within;
  }
  closest(selector) {
    const parts = selector.split(",").map((part) => part.trim());
    return parts.some((part) => this.within.includes(part)) ? this : null;
  }
  matches(selector) {
    return this.closest(selector) !== null;
  }
}
globalThis.Element = FakeElement;

const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/explorer-shell-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

function key(code, { target = new FakeElement(), ...mods } = {}) {
  const letter = code.startsWith("Key") ? code.slice(3) : code;
  return {
    code,
    key: mods.shiftKey ? letter : letter.toLowerCase(),
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    defaultPrevented: false,
    target,
    ...mods,
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
}

const modShiftE = (target) =>
  key("KeyE", { metaKey: true, shiftKey: true, target });

beforeEach(() => {
  ui.explorerStore.set({ open: false, folderId: null, selection: null });
  window.location.hash = "#home";
});

// ── The item model ────────────────────────────────────────────────────────────────────────

test("the browser lists subfolders (fixed first, then by name) before documents by title", () => {
  const parent = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const zeta = folder({ name: "zeta", parentId: parent.id });
  const alpha = folder({ name: "Alpha", parentId: parent.id });
  // A fixed folder (Public's, DG-297: Personal has none) sorts before the others.
  const diagrams = folder({
    name: "Assets",
    parentId: parent.id,
    slot: "public-assets",
  });
  const elsewhere = folder({ name: "Aardvark" });
  const late = documentBody({ folderId: parent.id, title: "Zoning" });
  const early = documentBody({ folderId: parent.id, title: "architecture" });
  const docs = {
    status: "ready",
    error: null,
    items: [late, early],
    cursors: { mine: null, "shared-drafts": null, library: null },
  };
  const items = ui.explorerItems(
    parent,
    [parent, zeta, alpha, diagrams, elsewhere],
    docs,
  );
  assert.deepEqual(
    items.map((item) => [item.kind, item.id]),
    [
      ["folder", diagrams.id],
      ["folder", alpha.id],
      ["folder", zeta.id],
      ["document", early.id],
      ["document", late.id],
    ],
  );
  assert.equal(items[3].draft?.id, early.id);
  // A library entry is listed, but it is no draft the person authors.
  const library = publishedBody({ title: "Landscape" }).document;
  const withLibrary = ui.explorerItems(parent, [parent], {
    ...docs,
    items: [{ ...library, folderId: parent.id }],
  });
  assert.equal(withLibrary[0].kind, "document");
  assert.equal(withLibrary[0].draft, null);
});

test("a document is Published when it carries a publication, otherwise a Draft", () => {
  assert.equal(ui.documentStatus({ publicationId: "p" }), "published");
  assert.equal(
    ui.documentStatus({ publicationId: null, publishedAs: "d" }),
    "published",
  );
  assert.equal(
    ui.documentStatus({ publicationId: null, publishedAs: null }),
    "draft",
  );
  assert.equal(ui.documentStatus({}), "draft");
});

test("a remembered folder that is gone falls back to Personal's root (Review Focus 2)", () => {
  const personal = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const team = folder({ name: "Team" });
  const known = [personal, team];
  assert.equal(ui.resolveExplorerFolder("gone", known, personal.id), personal);
  assert.equal(ui.resolveExplorerFolder(null, known, personal.id), personal);
  assert.equal(ui.resolveExplorerFolder(team.id, known, personal.id), team);
  // Before Personal has loaded there is nothing to show yet (no error either).
  assert.equal(ui.resolveExplorerFolder("gone", [team], null), null);
});

test("the breadcrumb runs from the area root down to the folder", () => {
  const top = folder({ name: "Team" });
  const mid = folder({ name: "Platform", parentId: top.id });
  const leaf = folder({ name: "Payments", parentId: mid.id });
  assert.deepEqual(
    ui.explorerBreadcrumb(leaf, [leaf, top, mid]).map((f) => f.name),
    ["Team", "Platform", "Payments"],
  );
});

// ── The shortcut ──────────────────────────────────────────────────────────────────────────

test("Mod+Shift+E opens and closes the explorer and is listed with the shortcuts", () => {
  const open = modShiftE();
  ui.onShellKeyDown(open);
  assert.equal(ui.explorerStore.get().open, true);
  assert.equal(open.defaultPrevented, true);
  ui.onShellKeyDown(key("KeyE", { ctrlKey: true, shiftKey: true }));
  assert.equal(ui.explorerStore.get().open, false);
  const entry = ui.SHORTCUTS.find((shortcut) => shortcut.id === "explorer");
  assert.deepEqual(entry?.keys, ["Mod", "Shift", "E"]);
});

test("Mod+Shift+E in a text field, Monaco or a dialog toggles nothing (Review Focus 5)", () => {
  for (const within of [
    ["textarea"],
    [".monaco-editor"],
    ["input"],
    ["[role=dialog]"],
    ["[role=alertdialog]"],
  ]) {
    const event = modShiftE(new FakeElement(within));
    ui.onShellKeyDown(event);
    assert.equal(ui.explorerStore.get().open, false, within.join());
    assert.equal(event.defaultPrevented, false, within.join());
  }
  // Plain Shift+E (no Mod) is no explorer shortcut either.
  ui.onShellKeyDown(key("KeyE", { shiftKey: true }));
  assert.equal(ui.explorerStore.get().open, false);
});

test("Mod+Shift+E and / still reach into the explorer, itself a dialog (Task 10)", () => {
  ui.explorerStore.set({ open: true });
  const inside = new FakeElement(["[role=dialog]", '[data-slot="explorer"]']);
  const close = modShiftE(inside);
  ui.onShellKeyDown(close);
  assert.equal(ui.explorerStore.get().open, false);
  assert.equal(close.defaultPrevented, true);
  const slash = key("Slash", { target: inside });
  slash.key = "/";
  ui.onShellKeyDown(slash);
  assert.equal(slash.defaultPrevented, true, "/ goes to the tree's search");
});

test("the shell's Escape leaves the explorer to its own frame and the document it covers alone", () => {
  const path = "architecture/payments.yaml";
  window.location.hash = ui.toHash({ kind: "doc", path });
  ui.diagramStore.set({ path, inspectorOpen: true });
  ui.explorerStore.set({ open: true });
  const escape = key("Escape", { key: "Escape" });
  escape.key = "Escape";
  ui.onShellKeyDown(escape);
  assert.equal(ui.explorerStore.get().open, true);
  // The covered document's inspector stays as it was: the key is not the document's.
  assert.equal(ui.diagramStore.get().inspectorOpen, true);
  assert.equal(escape.defaultPrevented, false);
  // With the explorer closed, Escape backs out of the document as before.
  ui.explorerStore.set({ open: false });
  const again = key("Escape");
  again.key = "Escape";
  ui.onShellKeyDown(again);
  assert.equal(ui.diagramStore.get().inspectorOpen, false);
  ui.diagramStore.set({ path: null });
});

test("Escape closes the explorer unless something inside it takes the key first (Task 10)", () => {
  const esc = (mods = {}) => ({
    key: "Escape",
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    defaultPrevented: false,
    ...mods,
  });
  const where = (over = {}) => ({
    inside: true,
    textField: false,
    browserSelection: false,
    ...over,
  });
  assert.equal(ui.explorerEscapeCloses(esc(), where()), true);
  // A menu or dialog opened from the explorer is portalled: its Escape is its own.
  assert.equal(ui.explorerEscapeCloses(esc(), where({ inside: false })), false);
  // A rename field or the search keeps its Escape.
  assert.equal(
    ui.explorerEscapeCloses(esc(), where({ textField: true })),
    false,
  );
  // The browser clears its selection first; the next Escape closes.
  assert.equal(
    ui.explorerEscapeCloses(esc(), where({ browserSelection: true })),
    false,
  );
  assert.equal(
    ui.explorerEscapeCloses(esc({ defaultPrevented: true }), where()),
    false,
  );
  assert.equal(
    ui.explorerEscapeCloses(esc({ shiftKey: true }), where()),
    false,
  );
  assert.equal(ui.explorerEscapeCloses(esc({ key: "Enter" }), where()), false);
});

test("Escape closes the topmost layer only: the Details panel, then the selection, then the explorer (DG-190)", () => {
  const esc = () => ({
    key: "Escape",
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    defaultPrevented: false,
  });
  // The same decision the dialog makes, over the real store: each press acts on one layer.
  const press = () => {
    const { selection, detailHidden } = ui.explorerStore.get();
    const layer = ui.explorerEscapeLayer(esc(), {
      inside: true,
      textField: false,
      browserSelection: selection !== null,
      panelOpen: selection !== null && !detailHidden,
    });
    if (layer === "panel") ui.explorerActions.dismissDetails();
    else if (layer === "keep") ui.explorerActions.select(null);
    return layer;
  };
  ui.explorerActions.setDetailHidden(false);
  ui.explorerActions.select("doc-1");
  assert.equal(press(), "panel");
  assert.equal(ui.explorerStore.get().detailHidden, true);
  assert.equal(
    ui.explorerStore.get().selection,
    "doc-1",
    "the selection is still there",
  );
  assert.equal(press(), "keep");
  assert.equal(ui.explorerStore.get().selection, null);
  assert.equal(press(), "close");
  // The panel's Escape is marked spent, so the browser's own Escape does not clear as well.
  const native = {};
  ui.markPanelEscape(native);
  assert.equal(ui.isPanelEscape(native), true);
  assert.equal(ui.isPanelEscape({}), false);
  ui.explorerActions.setDetailHidden(false);
});

test("an Escape closes the Details panel for now only: it comes back with the next item and the next open (DG-190)", () => {
  const hidden = () => ui.explorerStore.get().detailHidden;
  ui.explorerActions.setDetailHidden(false);
  ui.explorerActions.select("doc-1");
  ui.explorerActions.dismissDetails();
  assert.equal(hidden(), true);
  ui.explorerActions.select(null);
  assert.equal(hidden(), true, "clearing the selection leaves it closed");
  ui.explorerActions.select("doc-2");
  assert.equal(hidden(), false, "the next item selected shows the panel");

  ui.explorerActions.dismissDetails();
  ui.explorerActions.close();
  ui.explorerActions.open();
  assert.equal(hidden(), false, "the next open shows the panel");

  // The split's collapse reports the hidden panel back; that echo is no choice of the person's.
  ui.explorerActions.select("doc-1");
  ui.explorerActions.dismissDetails();
  ui.explorerActions.setDetailHidden(true);
  ui.explorerActions.select("doc-2");
  assert.equal(hidden(), false, "the collapse's echo leaves it closed for now");

  // The split stores the panel's width as it closes; that save keeps the stored choice, so a
  // reload after an Escape shows the panel again.
  ui.explorerActions.dismissDetails();
  ui.explorerActions.setDetailWidth(ui.explorerStore.get().detailWidth + 40);
  assert.equal(
    JSON.parse(storage.get("atlas.explorer.panels.v1")).detailHidden,
    false,
    "an Escape's closing is never stored",
  );
  ui.explorerActions.select("doc-1");

  // The person's own choice to hide the panel stays until they change it.
  ui.explorerActions.setDetailHidden(true);
  ui.explorerActions.select("doc-3");
  assert.equal(hidden(), true);
  ui.explorerActions.close();
  ui.explorerActions.open();
  assert.equal(hidden(), true);
  ui.explorerActions.setDetailHidden(false);
  ui.explorerActions.select(null);
  ui.explorerActions.close();
});

// ── What renders ──────────────────────────────────────────────────────────────────────────

function readerFolder(subOverrides = {}) {
  const personal = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const team = folder({ name: "Team Platform", ownerIds: [OTHER] });
  const sub = folder({
    name: "Payments",
    parentId: team.id,
    ownerIds: [OTHER],
    ...subOverrides,
  });
  const library = {
    ...publishedBody({ title: "Payments landscape" }).document,
    folderId: team.id,
  };
  assert.equal(managedValidator("Folder")(team), true);
  ui.configureManaged({});
  ui.managedNavStore.set({
    personal: {
      status: "ready",
      area: {
        status: "ready",
        root: personal,
        folders: [],
        cursor: null,
        createFolder: async () => personal,
      },
      error: null,
    },
    shared: {
      status: "ready",
      error: null,
      folders: [team, sub],
      cursor: null,
    },
    public: { status: "ready", area: { status: "absent" }, error: null },
    expanded: new Set([team.id]),
    documents: {
      [personal.id]: {
        status: "ready",
        error: null,
        items: [],
        cursors: { mine: null, "shared-drafts": null, library: null },
      },
      [team.id]: {
        status: "ready",
        error: null,
        items: [library],
        cursors: { mine: null, "shared-drafts": null, library: "next" },
      },
    },
  });
  return { personal, team, sub, library };
}

function renderShell(session = managedSession()) {
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: session },
      h(
        ui.ThemeProvider,
        null,
        h(ui.DiagramShell, null, h("p", null, "The workspace page")),
        h(ui.StaticExplorer),
      ),
    ),
  );
}

const count = (html, text) => html.split(text).length - 1;

/** The opening tag of the grid cell (a card) for item `id`, whatever its attributes' order. */
const cellOf = (html, id) =>
  html.match(
    new RegExp(
      `<div(?=[^>]*role="gridcell")(?=[^>]*data-explorer-item="${id}")[^>]*>`,
    ),
  )?.[0];

test("the open explorer is the design system's full-size Dialog; its tree draws Explorer where the sidebar draws Home (owner 2026-10-17)", () => {
  const { team } = readerFolder();
  // The Home tab is open, so the tab strip draws.
  ui.modeStore.set({ openPaths: [ui.HOME_TAB] });
  const closed = renderShell();
  assert.equal(count(closed, 'aria-label="Library tree"'), 1);
  assert.match(closed, /data-slot="diagram-toolbar"/);
  assert.doesNotMatch(closed, /data-slot="explorer"/);
  assert.doesNotMatch(closed, /inert=""/);
  // The sidebar's brand row has no Explorer button; its collapse control ends the row.
  const brand = closed.slice(
    closed.indexOf('data-slot="sidebar-header"'),
    closed.indexOf('data-slot="sidebar-content"'),
  );
  assert.doesNotMatch(brand, /data-explorer-button/);
  assert.match(
    brand,
    /<button(?=[^>]*data-sidebar="trigger")(?=[^>]*class="[^"]*\bms-auto\b)[^>]*>/,
  );
  // Only the collapsed icon rail offers it.
  assert.equal(count(closed, "data-explorer-button"), 1);

  // The Dialog's own frame: its full size, its surface, shadow and motion; nothing hand-rolled.
  for (const cls of ["flex-col", "gap-0", "p-0", "overflow-hidden"])
    assert.ok(ui.EXPLORER_FRAME_CLASS.split(" ").includes(cls), cls);
  for (const own of ["border", "fixed", "shadow", "rounded", "bg-", "inset"])
    assert.ok(
      !ui.EXPLORER_FRAME_CLASS.split(" ").some((cls) => cls.startsWith(own)),
      `no ${own} of its own`,
    );
  assert.match(
    ui.EXPLORER_FRAME_CLASS,
    /\[&>\[data-slot=dialog-close\]\]:hidden/,
    "the Dialog's own close button gives way to the toolbar's",
  );

  ui.explorerStore.set({ open: true, folderId: team.id });
  const html = renderShell();
  const start = html.indexOf('data-slot="explorer"');
  const explorerHtml = html.slice(html.lastIndexOf("<div", start));
  // No header row: the title heads the tree column, where the sidebar shows Home.
  const treeColumn = explorerHtml.indexOf('data-slot="explorer-tree"');
  const title = explorerHtml.search(/<h2[^>]*>Explorer<\/h2>/);
  const tree = explorerHtml.indexOf('aria-label="Library tree"');
  assert.ok(treeColumn > 0 && title > treeColumn && tree > title);
  assert.ok(title < explorerHtml.indexOf('data-slot="explorer-toolbar"'));
  // The tree column is the sidebar's rail without Home, the Explorer item, Reviews and Trash.
  const column = explorerHtml.slice(
    treeColumn,
    explorerHtml.indexOf('aria-label="Resize library tree"'),
  );
  assert.doesNotMatch(column, /href="#home"/);
  assert.doesNotMatch(column, /data-explorer-button/);
  assert.doesNotMatch(column, /data-slot="nav-final"/);
  assert.doesNotMatch(column, />Reviews</);
  assert.doesNotMatch(column, />Trash</);
  // One close button: the toolbar's last control, right after the detail panel switch.
  assert.equal(count(html, "data-explorer-close"), 1);
  const bar = explorerHtml.slice(
    explorerHtml.indexOf('data-slot="explorer-toolbar"'),
  );
  const toggle = bar.indexOf('aria-label="Show details"');
  const close = bar.indexOf("data-explorer-close");
  assert.ok(toggle > 0 && close > toggle);
  assert.doesNotMatch(
    bar.slice(
      bar.indexOf("</button>", toggle),
      bar.lastIndexOf("<button", close),
    ),
    /<button/,
    "nothing between the switch and the close button",
  );
  // The sidebar's tree is not drawn, so exactly one library tree is there, in the explorer.
  assert.equal(count(html, 'aria-label="Library tree"'), 1);
  // The sidebar's body and its account footer behind the dialog are inert and hidden.
  assert.match(
    html,
    /data-slot="sidebar-content"[^>]*inert=""|inert=""[^>]*data-slot="sidebar-content"/,
  );
  assert.match(
    html,
    /data-slot="sidebar-footer"[^>]*inert=""|inert=""[^>]*data-slot="sidebar-footer"/,
  );
  // The organization's mark stays out of the explorer, in every form the pack can draw it
  // (src/shell/brand-mark.tsx: picture, image or initial).
  assert.doesNotMatch(explorerHtml, /data-slot="brand-mark"/);
  assert.doesNotMatch(explorerHtml, /data-settings-account/);
  // The top bar and the page stay mounted, inert and hidden, under the dialog.
  const covered = html.search(/<div inert="" aria-hidden="true"/);
  assert.ok(covered > 0, "the top bar and the page are inert while covered");
  assert.ok(html.indexOf("The workspace page") < start);
  // The toolbar spans the browser and the details (owner 2026-10-17): it is outside the
  // browser/details split, so the details panel ends below it.
  const split = explorerHtml.indexOf('id="explorer-browser-panel"');
  const details = explorerHtml.search(/<aside[^>]*aria-label="Details"/);
  assert.ok(split > explorerHtml.indexOf('data-slot="explorer-toolbar"'));
  assert.ok(details > split);
});

test("a reader's folder lists its library item without authoring actions; more pages load by themselves (Review Focus 4, DG-154)", () => {
  const { team, sub, library } = readerFolder();
  ui.explorerStore.set({ open: true, folderId: team.id, layout: "list" });
  const html = renderShell();
  const browser = html.slice(html.indexOf('data-slot="explorer-browser"'));
  // The rows are a read-only grid, so the selected row (`aria-selected`) is announced.
  assert.match(browser, /<table[^>]*role="grid"[^>]*aria-readonly="true"/);
  assert.doesNotMatch(browser, /role="table"/);
  assert.match(browser, new RegExp(`data-explorer-item="${sub.id}"`));
  assert.match(browser, new RegExp(`data-explorer-item="${library.id}"`));
  assert.ok(
    browser.indexOf(`data-explorer-item="${sub.id}"`) <
      browser.indexOf(`data-explorer-item="${library.id}"`),
  );
  assert.match(browser, />Published</);
  assert.doesNotMatch(browser, /aria-label="Actions for Payments landscape"/);
  // DG-537: the document can be dragged onto a whiteboard; no folder takes it (board-row-drag test).
  const draggable = browser.match(/<[^>]*draggable="true"[^>]*>/g) ?? [];
  assert.equal(draggable.length, 1);
  assert.match(draggable[0], new RegExp(`data-explorer-item="${library.id}"`));
  // DG-154 (RS-11 §7): a folder with more pages loads them by itself, so no button shows below
  // the 1000-document cap; past it the cap notice offers the next page (explorer-group test).
  assert.doesNotMatch(browser, /Load more diagrams/);

  ui.explorerStore.set({ layout: "grid" });
  const grid = renderShell();
  assert.match(
    grid.slice(grid.indexOf('data-slot="explorer-browser"')),
    /role="grid"[^>]*aria-readonly="true"/,
  );
});

test("a folder name opens the explorer; only the chevron expands", () => {
  const { team } = readerFolder();
  const html = renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(
        ui.SidebarProvider,
        { open: true, onOpenChange() {} },
        h(ui.ManagedNavigation),
      ),
    ),
  );
  // The name is its own button (still the drag source and the walk's `data-managed-folder`);
  // the chevron beside it carries the expanded state.
  const name = html.match(
    new RegExp(`<button[^>]*data-managed-folder="${team.id}"[^>]*>`),
  )?.[0];
  assert.ok(name, "the folder name is a button");
  assert.doesNotMatch(name, /aria-expanded/);
  assert.match(
    html,
    /<button[^>]*aria-label="Collapse Team Platform"[^>]*aria-expanded="true"|<button[^>]*aria-expanded="true"[^>]*aria-label="Collapse Team Platform"/,
  );
  // Inside the explorer, the current folder is marked.
  ui.explorerStore.set({ open: true, folderId: team.id });
  const inside = renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(
        ui.SidebarProvider,
        { open: true, onOpenChange() {} },
        h(ui.ManagedNavigation),
      ),
    ),
  );
  assert.match(
    inside.match(
      new RegExp(`<button[^>]*data-managed-folder="${team.id}"[^>]*>`),
    )?.[0] ?? "",
    /aria-current="true"/,
  );
});

test("a folder name shows the folder in the explorer and expands it; the phone sheet closes only when the explorer opens", () => {
  const { team, sub } = readerFolder();
  // Closed explorer, desktop: the click opens it on the folder and expands the folder.
  ui.managedNavStore.set({ expanded: new Set() });
  assert.equal(
    ui.folderNameClick(team.id, { inExplorer: false, isMobile: false }),
    false,
  );
  assert.equal(ui.explorerStore.get().open, true);
  assert.equal(ui.explorerStore.get().folderId, team.id);
  assert.equal(ui.managedNavStore.get().expanded.has(team.id), true);
  // Inside the explorer, the browser moves to the folder; the sheet is not the click's to close.
  assert.equal(
    ui.folderNameClick(sub.id, { inExplorer: true, isMobile: true }),
    false,
  );
  assert.equal(ui.explorerStore.get().open, true);
  assert.equal(ui.explorerStore.get().folderId, sub.id);
  // Closed explorer on a phone: the sheet closes so the explorer it opened shows.
  ui.explorerStore.set({ open: false });
  assert.equal(
    ui.folderNameClick(team.id, { inExplorer: false, isMobile: true }),
    true,
  );
  assert.equal(ui.explorerStore.get().open, true);
  assert.equal(ui.explorerStore.get().folderId, team.id);
});

// ── The browser's keys (Review finding 3) ──────────────────────────────────────────────────

function browserContext(overrides = {}) {
  const parent = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const current = folder({ name: "Diagrams", parentId: parent.id });
  return {
    items: [],
    index: -1,
    fromControl: false,
    layout: "grid",
    columns: () => 3,
    folder: current,
    known: [parent, current],
    parent,
    ...overrides,
  };
}

const press = (name, mods = {}) => ({
  key: name,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...mods,
});

test("Backspace and Escape work in an empty folder; the item keys need items", () => {
  const context = browserContext();
  assert.deepEqual(ui.browserKeyAction(press("Backspace"), context), {
    kind: "parent",
    parent: context.parent,
  });
  assert.deepEqual(ui.browserKeyAction(press("Escape"), context), {
    kind: "clear",
  });
  // From a control of the browser's own (an empty folder's New button), too.
  assert.equal(
    ui.browserKeyAction(press("Backspace"), { ...context, fromControl: true })
      ?.kind,
    "parent",
  );
  for (const name of ["ArrowDown", "ArrowRight", "Home", "End", "Enter"])
    assert.equal(ui.browserKeyAction(press(name), context), null, name);
  // A root folder has no parent; modified keys are never the browser's.
  assert.equal(
    ui.browserKeyAction(press("Backspace"), {
      ...context,
      folder: context.parent,
    }),
    null,
  );
  assert.equal(
    ui.browserKeyAction(press("Backspace", { metaKey: true }), context),
    null,
  );
});

test("arrows move by row in the grid and by one in the list; Enter opens", () => {
  const items = ["a", "b", "c", "d", "e"].map((id) => ({
    kind: "folder",
    id,
  }));
  const grid = browserContext({ items, index: 1 });
  const at = (name, context) => ui.browserKeyAction(press(name), context);
  assert.deepEqual(at("ArrowDown", grid), { kind: "move", index: 4 });
  assert.deepEqual(at("ArrowRight", grid), { kind: "move", index: 2 });
  assert.deepEqual(at("ArrowLeft", grid), { kind: "move", index: 0 });
  // Task 5 edge ruling: nothing straight above (index 1 sits in the first row) keeps focus;
  // the old mapper clamped this to the first item.
  assert.equal(at("ArrowUp", grid), null);
  assert.deepEqual(at("ArrowUp", { ...grid, index: 4 }), {
    kind: "move",
    index: 1,
  });
  assert.deepEqual(at("End", grid), { kind: "move", index: 4 });
  assert.deepEqual(at("Enter", grid), { kind: "open", item: items[1] });
  const list = { ...grid, layout: "list" };
  assert.deepEqual(at("ArrowDown", list), { kind: "move", index: 2 });
  assert.equal(at("ArrowRight", list), null);
  // Focus on the browser itself (no item): the first arrow lands on the first item.
  assert.deepEqual(at("ArrowDown", { ...list, index: -1 }), {
    kind: "move",
    index: 0,
  });
  // A control (Load more) keeps its Enter and arrows.
  assert.equal(at("Enter", { ...grid, index: -1, fromControl: true }), null);
});

// ── Task 5: what screen readers hear, and cues that do not rest on colour ─────────────────────

/** The browser's markup: from its own element to the detail panel. */
const browserOf = (html) => {
  const from = html.indexOf('data-slot="explorer-browser"');
  const to = html.indexOf('data-slot="explorer-details"', from);
  return html.slice(from, to < 0 ? undefined : to);
};

test("one live region says what the folder holds, loading or empty (S1)", () => {
  const { personal, team, sub } = readerFolder();
  ui.explorerStore.set({ open: true, folderId: team.id, layout: "grid" });
  const listed = browserOf(renderShell());
  // Payments and the library item.
  assert.match(
    listed,
    /<p role="status" aria-live="polite" class="sr-only">Contents of Team Platform, 2 items<\/p>/,
  );
  // The listing has a grid to name the folder: the browser itself is no group then.
  assert.doesNotMatch(listed.slice(0, 200), /role="group"/);

  // A folder whose documents are not listed yet: the region says so, the skeleton is silent.
  ui.explorerStore.set({ folderId: sub.id });
  const loading = browserOf(renderShell());
  assert.match(
    loading,
    /<p role="status" aria-live="polite" class="sr-only">Loading…<\/p>/,
  );
  assert.equal(count(loading, 'role="status"'), 1);
  assert.match(loading, /data-slot="explorer-skeleton"/);
  assert.match(
    loading,
    /<div aria-hidden="true" data-slot="explorer-skeleton"/,
  );

  // An empty folder: the region says so and the browser names the folder itself.
  ui.explorerStore.set({ folderId: personal.id });
  const empty = renderShell();
  assert.match(
    empty,
    /data-slot="explorer-browser" tabindex="-1" role="group" aria-label="Contents of Personal"/,
  );
  assert.match(
    browserOf(empty),
    /<p role="status" aria-live="polite" class="sr-only">Nothing here yet<\/p>/,
  );
});

test("a tile is heard by its kind before its name (M2)", () => {
  const { team } = readerFolder();
  ui.explorerStore.set({ open: true, folderId: team.id, layout: "grid" });
  const html = browserOf(renderShell());
  assert.match(html, /<span class="sr-only">Folder, <\/span>Payments/);
  assert.match(
    html,
    /<span class="sr-only">Diagram, <\/span>Payments landscape/,
  );
});

test("a selected tile or row is marked by more than its fill (M3)", () => {
  const { team, sub } = readerFolder();
  ui.explorerStore.set({
    open: true,
    folderId: team.id,
    layout: "grid",
    selection: sub.id,
  });
  const tile = cellOf(browserOf(renderShell()), sub.id);
  assert.ok(tile, "the selected tile renders");
  // Home's card, selected: the page's own rules draw it (the card family's shadow rules would
  // hide a ring utility). Its border turns to the primary token (owner 2026-10-18) and a second
  // line goes round it: a 3:1 cue in both themes (the default pack's primary is 4.4:1 or more against the
  // card and the page), not only a fill.
  assert.match(tile, /data-slot="browser-result"/);
  assert.match(tile, /aria-selected="true"/);
  const selected = css.match(
    /\[data-slot="browser-result"\]\[aria-selected="true"\]:is\(article, div\) \{([^}]*)\}/,
  );
  assert.ok(selected, "the page styles a selected card");
  assert.match(selected[1], /border-color: var\(--primary\)/);
  assert.match(selected[1], /0 0 0 1px var\(--primary\)/);
  ui.explorerStore.set({ layout: "list" });
  const row = browserOf(renderShell()).match(
    new RegExp(`<tr[^>]*class="([^"]*)"[^>]*data-explorer-item="${sub.id}"`),
  );
  assert.ok(row, "the selected row renders");
  assert.match(
    row[1],
    // As the markup escapes it: `[&[aria-selected=true]>td:first-child]`.
    /\[&amp;\[aria-selected=true\]&gt;td:first-child\]:shadow-\[inset_2px_0_0_var\(--foreground\)\]/,
  );
});

test("a project folder's grid cell draws its project card, without a link, and stays the tile's own cell (DG-261)", () => {
  const profile = {
    kind: "project",
    documentId: uuid(),
    name: "Payments",
    slug: "payments",
    iconDocumentId: null,
    iconCatalog: null,
    stage: "building",
    type: "software",
  };
  const { team, sub } = readerFolder({ profile });
  assert.equal(managedValidator("Folder")(sub), true);
  const card = {
    folderId: sub.id,
    documentId: profile.documentId,
    name: "Payments",
    slug: "payments",
    type: "software",
    stage: "building",
    summary: "Card payments for every shop.",
    iconDocumentId: null,
    coverDocumentId: null,
    owner: { id: OTHER, displayName: "Ada Lovelace" },
    contributorCount: 0,
    followerCount: 0,
    tags: ["payments"],
    products: [],
    lastRelease: null,
    lastActivityAt: "2026-10-25T10:00:00Z",
    draft: false,
    publicationId: uuid(),
    etag: '"doc-1"',
    permissions: { setStage: false },
    following: false,
  };
  ui.explorerStore.set({
    open: true,
    folderId: team.id,
    layout: "grid",
    selection: sub.id,
  });
  const cellBody = (html, id) => {
    const tag = cellOf(html, id);
    const start = html.indexOf(tag);
    const next = html.indexOf('role="gridcell"', start + tag.length);
    return html.slice(start, next < 0 ? undefined : next);
  };

  // The view's read has not returned (or found no card): the folder's ordinary tile.
  ui.gridProjectCardsStore.set({ key: null, cards: new Map() });
  const before = browserOf(renderShell());
  assert.match(cellOf(before, sub.id), /data-slot="browser-result"/);
  assert.doesNotMatch(before, /data-slot="project-card"/);

  // Cards read for another view are never drawn here.
  ui.gridProjectCardsStore.set({
    key: "another view",
    cards: new Map([[sub.id, card]]),
  });
  assert.doesNotMatch(browserOf(renderShell()), /data-slot="project-card"/);

  // The view's read returned with the folder's card.
  const key = ui.projectCardsKey(team.id, false, [
    { kind: "folder", id: sub.id, folder: sub },
  ]);
  ui.gridProjectCardsStore.set({ key, cards: new Map([[sub.id, card]]) });
  const html = browserOf(renderShell());
  const cell = cellOf(html, sub.id);
  assert.ok(cell, "the project folder's cell renders");
  // The tile's own cell: a focusable, selected grid cell with the item's id, styled by the card
  // family's rules (M3: selected is more than a fill).
  assert.match(cell, /data-slot="browser-result"/);
  assert.match(cell, /aria-selected="true"/);
  assert.match(cell, /tabindex="0"/);
  assert.match(cell, /data-explorer-kind="folder"/);
  const inside = cellBody(html, sub.id);
  assert.match(inside, /data-slot="project-card"/);
  assert.match(inside, /Card payments for every shop\./);
  // M2: the kind before the name, as on every tile.
  assert.match(inside, /<span class="sr-only">Folder, <\/span>/);
  // No link inside: the cell's click selects, its double-click and Enter open.
  assert.doesNotMatch(inside, /<a[\s>]/);
  assert.doesNotMatch(inside, /data-slot="project-card-open"/);
  // The tile's "…" menu and its right-click menu (the trigger's state) stay.
  assert.match(inside, /data-slot="item-actions"/);
  assert.match(cell, /data-state="closed"/);
  // The selected card's border turns to the primary colour with the cell's selection line.
  assert.match(
    css,
    /\[data-slot="browser-result"\]\[aria-selected="true"\]\s*> \[data-slot="project-card"\] \{\s*border-color: var\(--primary\);/,
  );
  // The other items keep their tiles.
  assert.equal((html.match(/data-slot="project-card"/g) ?? []).length, 1);
  ui.gridProjectCardsStore.set({ key: null, cards: new Map() });
});

test("the skip link names the explorer while it is open (m1)", () => {
  const { team } = readerFolder();
  ui.modeStore.set({ openPaths: [ui.HOME_TAB] });
  assert.match(renderShell(), />Skip to diagram</);
  ui.explorerStore.set({ open: true, folderId: team.id });
  const html = renderShell();
  assert.match(html, />Skip to file explorer</);
  assert.doesNotMatch(html, />Skip to diagram</);
});

test("the explorer's tree and its details each have a resize handle (M4, owner 2026-10-17)", () => {
  const { team } = readerFolder();
  ui.explorerStore.set({ open: true, folderId: team.id });
  const html = renderShell();
  const explorer = html.slice(html.indexOf('data-slot="explorer"'));
  assert.equal(count(explorer, 'role="separator"'), 2);
  const tree = explorer.indexOf('data-slot="explorer-tree"');
  const treeHandle = explorer.indexOf('aria-label="Resize library tree"');
  assert.ok(tree > 0 && treeHandle > tree);
  // The sidebar's own sash is not the tree's any more: no "Home closes the explorer".
  assert.doesNotMatch(explorer, /Home closes the explorer/);
  assert.match(explorer, /aria-label="Resize details"/);
});

test("the detail panel slides in and out as the editor's panel does, and is inert while hidden (owner 2026-10-17)", () => {
  const { team } = readerFolder();
  ui.explorerStore.set({ open: true, folderId: team.id, detailHidden: false });
  const shown = renderShell();
  const panelOf = (html) =>
    html.match(/<div(?=[^>]*id="explorer-detail-panel")[^>]*>/)?.[0] ?? "";
  const panel = panelOf(shown);
  assert.match(panel, /transition-\[flex-grow\]/);
  assert.doesNotMatch(panel, /inert/);
  assert.match(shown, /<aside[^>]*data-slot="explorer-details"/);
  ui.explorerStore.set({ detailHidden: true });
  const hidden = renderShell();
  assert.match(panelOf(hidden), /inert=""/);
  assert.match(panelOf(hidden), /transition-\[flex-grow\]/);
  // Its handle stays in the group, out of the tab order and unseen.
  const handle =
    hidden.match(/<div(?=[^>]*aria-label="Resize details")[^>]*>/)?.[0] ?? "";
  assert.match(handle, /tabindex="-1"/);
  assert.match(handle, /invisible/);
  ui.explorerStore.set({ detailHidden: false });
});

test("a route change hands focus to the tab on screen, the person's close to the Explorer button (M1)", () => {
  const tab = { name: "tab" };
  const workspace = { name: "workspace" };
  const button = { name: "button", getClientRects: () => [{}] };
  const saved = globalThis.document;
  let selectedTab = tab;
  globalThis.document = {
    querySelector: (selector) =>
      selector === '[role="tab"][aria-selected="true"]' ? selectedTab : null,
    querySelectorAll: (selector) =>
      selector === "[data-explorer-button]" ? [button] : [],
    getElementById: (id) => (id === "diagram-workspace" ? workspace : null),
  };
  try {
    assert.equal(ui.explorerCloseFocus("route"), tab);
    selectedTab = null;
    // No tab (the Catalog page in the Home tab has none selected): the workspace.
    assert.equal(ui.explorerCloseFocus("route"), workspace);
    assert.equal(ui.explorerCloseFocus("person"), button);
  } finally {
    globalThis.document = saved;
  }
});

test("chosen from a menu, the explorer remembers that menu's button as it is asked to open, before the menu closes (owner 2026-10-17)", () => {
  const saved = {
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    CSS: globalThis.CSS,
  };
  class FakeElement {}
  const trigger = Object.assign(new FakeElement(), { name: "… button" });
  const menu = { id: "menu-content" };
  const item = Object.assign(new FakeElement(), {
    closest: (selector) => (selector === '[role="menu"]' ? menu : null),
  });
  const body = new FakeElement();
  const page = {
    activeElement: item,
    body,
    querySelector: (selector) =>
      selector === '[aria-controls="menu-content"]' ? trigger : null,
  };
  globalThis.HTMLElement = FakeElement;
  globalThis.CSS = { escape: (value) => value };
  globalThis.document = page;
  ui.explorerActions.close();
  const remembered = [];
  const stop = ui.watchExplorerOpener((from) => remembered.push(from));
  try {
    ui.explorerActions.open();
    // The menu goes in the same render that shows the explorer: read afterwards, nothing is left.
    page.activeElement = body;
    assert.equal(ui.explorerOpener(), null);
    assert.deepEqual(remembered, [trigger]);
    // Asked again while open: nothing new to remember.
    ui.explorerActions.open();
    assert.deepEqual(remembered, [trigger]);
    // The next opening is read afresh.
    ui.explorerActions.close();
    ui.explorerActions.open();
    assert.deepEqual(remembered, [trigger, null]);
  } finally {
    stop();
    ui.explorerActions.close();
    globalThis.document = saved.document;
    globalThis.HTMLElement = saved.HTMLElement;
    globalThis.CSS = saved.CSS;
  }
});

test("closing hands focus back to the control the explorer was opened from, else the Explorer button (M1, owner 2026-10-17)", async () => {
  const settle = () => new Promise((done) => setTimeout(done, 80));
  const focusable = (name, extra = {}) => ({
    name,
    isConnected: true,
    focused: 0,
    focus() {
      this.focused += 1;
    },
    localName: "button",
    getAttribute: () => null,
    closest: () => null,
    getClientRects: () => [{}],
    ...extra,
  });
  const opener = focusable("menu button");
  const button = focusable("button");
  const workspace = focusable("workspace");
  const saved = globalThis.document;
  globalThis.document = {
    querySelector: () => null,
    querySelectorAll: (selector) =>
      selector === "[data-explorer-button]" ? [button] : [],
    getElementById: (id) => (id === "diagram-workspace" ? workspace : null),
  };
  try {
    // The person closes it: focus goes back where they were.
    assert.equal(ui.explorerCloseFocus("person", opener), opener);
    // That control gone, or now behind something inert: the Explorer button on screen.
    assert.equal(
      ui.explorerCloseFocus("person", { ...opener, isConnected: false }),
      button,
    );
    assert.equal(
      ui.explorerCloseFocus("person", { ...opener, closest: () => ({}) }),
      button,
    );
    assert.equal(ui.explorerCloseFocus("person", null), button);

    ui.explorerActions.open();
    ui.explorerActions.close();
    ui.explorerCloseHandoff(true, opener);
    await settle();
    assert.equal(opener.focused, 1);
    assert.equal(button.focused, 0);
    // A document opened from it takes focus to its tab itself: nothing is handed on.
    ui.explorerActions.open();
    ui.explorerActions.close();
    ui.explorerCloseHandoff(false, opener);
    await settle();
    assert.equal(opener.focused, 1);
    assert.equal(workspace.focused, 0);
  } finally {
    globalThis.document = saved;
  }
});

test("closing hands focus to the opener's redrawn copy when the sidebar's tree was drawn again under the explorer (owner 2026-10-17)", () => {
  const label = (value) => (name) => (name === "aria-label" ? value : null);
  const control = (extra) => ({
    localName: "button",
    isConnected: true,
    closest: () => null,
    getClientRects: () => [{}],
    getAttribute: label("Actions for your Personal area"),
    ...extra,
  });
  // The "…" button the explorer was opened from left the page with the tree; the tree is back.
  const gone = control({ isConnected: false });
  const hidden = control({ getClientRects: () => [] });
  const redrawn = control({});
  const button = control({ getAttribute: label("Explorer") });
  const saved = { document: globalThis.document, CSS: globalThis.CSS };
  globalThis.CSS = { escape: (value) => value };
  globalThis.document = {
    querySelectorAll: (selector) =>
      selector === 'button[aria-label="Actions for your Personal area"]'
        ? [hidden, redrawn]
        : selector === "[data-explorer-button]"
          ? [button]
          : [],
  };
  try {
    assert.equal(ui.explorerCloseFocus("person", gone), redrawn);
    // Nothing of that name on screen: the Explorer button.
    assert.equal(
      ui.explorerCloseFocus(
        "person",
        control({ isConnected: false, getAttribute: label("Gone") }),
      ),
      button,
    );
  } finally {
    globalThis.document = saved.document;
    globalThis.CSS = saved.CSS;
  }
});

test("closing hands focus to the redrawn row of the folder it was opened from, a row named by its text (DG-489)", () => {
  const row = (extra) => ({
    localName: "button",
    isConnected: true,
    closest: () => null,
    getClientRects: () => [{}],
    getAttribute: (name) => (name === "data-managed-folder" ? "f-9" : null),
    ...extra,
  });
  // The sidebar row the explorer was opened from left the page with the tree; it is back.
  const gone = row({ isConnected: false });
  const hidden = row({ getClientRects: () => [] });
  const redrawn = row({});
  const button = row({ getAttribute: () => null });
  const saved = { document: globalThis.document, CSS: globalThis.CSS };
  globalThis.CSS = { escape: (value) => value };
  globalThis.document = {
    querySelectorAll: (selector) =>
      selector === 'button[data-managed-folder="f-9"]'
        ? [hidden, redrawn]
        : selector === "[data-explorer-button]"
          ? [button]
          : [],
  };
  try {
    assert.equal(ui.explorerCloseFocus("person", gone), redrawn);
  } finally {
    globalThis.document = saved.document;
    globalThis.CSS = saved.CSS;
  }
});

test("inside a catalog folder the path ends with its trail (Catalog / Vendor / Folder)", () => {
  const { personal, team } = readerFolder();
  const publicRoot = folder({ name: "Public", slot: "public-root" });
  const catalog = folder({
    name: "Catalog",
    slot: "catalog-root",
  });
  ui.managedNavStore.set({
    public: {
      status: "ready",
      area: { status: "ready", root: publicRoot, folders: [], cursor: null },
      error: null,
    },
    catalog: {
      status: "ready",
      area: { status: "ready", root: catalog, folders: [], cursor: null },
      error: null,
    },
  });
  ui.explorerStore.set({ open: true, folderId: catalog.id });
  ui.explorerActions.enterCatalog("aws");
  const html = renderShell();
  const crumbs = html.slice(
    html.indexOf('aria-label="Folder path"'),
    html.indexOf("</nav>", html.indexOf('aria-label="Folder path"')),
  );
  // The Catalog is its own area: the trail starts at it, with no Public above.
  assert.doesNotMatch(crumbs, />Public</);
  // The folder's segment goes back to its own listing; the vendor is the page.
  assert.match(
    crumbs,
    new RegExp(`data-explorer-crumb="${catalog.id}"[^>]*>Catalog<`),
  );
  // Named as its tile is: the catalog's label for the vendor.
  assert.match(crumbs, /aria-current="page"[^>]*>AWS</);
  // Inside a vendor the browser lists the vendor's own catalog folders (the hierarchy is bundled,
  // so they show before the entries load), never the Catalog folder's own contents.
  assert.match(
    browserOf(html),
    /<p role="status" aria-live="polite" class="sr-only">Contents of AWS, \d+ items<\/p>/,
  );
  assert.match(browserOf(html), /title="Compute"/);
  // Deeper (owner decision 2026-10-18): each catalog folder above is a crumb of its own.
  ui.explorerActions.enterCatalog("generic/analytics");
  const deeper = renderShell();
  const deeperCrumbs = deeper.slice(
    deeper.indexOf('aria-label="Folder path"'),
    deeper.indexOf("</nav>", deeper.indexOf('aria-label="Folder path"')),
  );
  assert.match(deeperCrumbs, /data-explorer-crumb="generic"[^>]*>Generic</);
  assert.match(deeperCrumbs, /aria-current="page"[^>]*>Analytics &amp; AI</);
  void personal;
  void team;
});

test("a catalog folder chosen in the explorer's tree opens in the explorer, which stays open (owner 2026-10-18)", () => {
  const saved = globalThis.window;
  globalThis.window = { location: { hash: "#home" } };
  try {
    ui.explorerStore.set({
      open: true,
      folderId: "elsewhere",
      catalogPath: null,
    });
    ui.browseCatalogTree(
      true,
      "catalog-folder",
      "generic/analytics",
      () => "#home&collection=catalog&vendor=generic&folder=generic/analytics",
    );
    // The route is untouched (a route change closes the explorer); the explorer shows the folder.
    assert.equal(globalThis.window.location.hash, "#home");
    assert.equal(ui.explorerStore.get().open, true);
    assert.equal(ui.explorerStore.get().folderId, "catalog-folder");
    assert.equal(ui.explorerStore.get().catalogPath, "generic/analytics");
    // Outside the explorer the tree still opens the Home catalog page.
    ui.explorerStore.set({ open: false, catalogPath: null });
    ui.browseCatalogTree(
      false,
      "catalog-folder",
      "generic",
      () => "#home&collection=catalog&vendor=generic",
    );
    assert.equal(
      globalThis.window.location.hash,
      "#home&collection=catalog&vendor=generic",
    );
    assert.equal(ui.explorerStore.get().catalogPath, null);
  } finally {
    globalThis.window = saved;
  }
});

test("the explorer's tree marks the catalog folder the explorer shows", async () => {
  readerFolder();
  const publicRoot = folder({ name: "Public", slot: "public-root" });
  const catalog = folder({
    name: "Catalog",
    slot: "catalog-root",
  });
  ui.managedNavStore.set({
    public: {
      status: "ready",
      area: { status: "ready", root: publicRoot, folders: [], cursor: null },
      error: null,
    },
    catalog: {
      status: "ready",
      area: { status: "ready", root: catalog, folders: [], cursor: null },
      error: null,
    },
    expanded: new Set([publicRoot.id, catalog.id]),
  });
  ui.explorerStore.set({ open: true, folderId: catalog.id, catalogPath: null });
  ui.explorerActions.enterCatalog("generic/analytics");
  // The tree lists the vendors the catalog has entries for (hosted: the bundled catalog).
  await ui.catalogService.ready();
  // The explorer's tree is the sidebar's own (`RailNav variant="explorer"`).
  const html = renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(
        ui.SidebarProvider,
        { open: true, onOpenChange() {} },
        h(ui.ManagedNavigation),
      ),
    ),
  );
  assert.match(
    html,
    /data-catalog-folder="generic\/analytics"[^>]*aria-current="page"/,
  );
  assert.doesNotMatch(html, /data-catalog-folder="generic"[^>]*aria-current/);
  // The Catalog area's own row is not marked as well: one current row.
  assert.doesNotMatch(html, /id="managed-area-catalog"[^>]*aria-current/);
});

test("a catalog entry shows its own mark on its icon tile and row, and Home's catalog panel when selected (owner 2026-10-18, DG-202)", async () => {
  readerFolder();
  const publicRoot = folder({ name: "Public", slot: "public-root" });
  const catalog = folder({
    name: "Catalog",
    slot: "catalog-root",
  });
  ui.managedNavStore.set({
    public: {
      status: "ready",
      area: { status: "ready", root: publicRoot, folders: [], cursor: null },
      error: null,
    },
    catalog: {
      status: "ready",
      area: { status: "ready", root: catalog, folders: [], cursor: null },
      error: null,
    },
  });
  await ui.catalogService.ready();
  // A real entry filed in one of its vendor's folders, with a description (the bundled catalog).
  const entry = [...ui.catalogService.state().entries.values()].find(
    (candidate) =>
      candidate.vendor !== "lucide" &&
      candidate.folder?.startsWith(`${candidate.vendor}/`) &&
      candidate.description?.trim(),
  );
  assert.ok(entry, "the bundled catalog files an entry in a folder");
  ui.explorerStore.set({
    open: true,
    folderId: catalog.id,
    catalogPath: null,
    selection: null,
    layout: "grid",
  });
  ui.explorerActions.enterCatalog(entry.folder);
  const itemOf = (html) => {
    const from = html.indexOf(`data-explorer-item="${entry.name}"`);
    assert.ok(from >= 0, "the entry is listed");
    return html.slice(from, html.indexOf("data-explorer-item=", from + 1));
  };
  // In the grid a vendor's entries are the icon grid's tiles (DG-202, owner decision
  // 2026-10-27): the entry's own mark, not a glyph or a cover card, its name and catalog name.
  const grid = browserOf(renderShell());
  const tile = itemOf(grid);
  assert.match(
    grid,
    new RegExp(
      `data-icon="${entry.name}"[^>]*data-explorer-item="${entry.name}"`,
    ),
  );
  assert.match(tile, /data-slot="arch-mark"/);
  assert.doesNotMatch(tile, /data-cover=/);
  assert.ok(tile.includes(`>${entry.label}<`), "the entry's name");
  assert.ok(tile.includes(`>${entry.name}<`), "the entry's catalog name");
  // No "Catalog entry" chip.
  assert.doesNotMatch(tile, /data-slot="badge"/);
  // Its list row's icon is the mark too.
  ui.explorerStore.set({ layout: "list" });
  assert.match(itemOf(browserOf(renderShell())), /data-slot="arch-mark"/);
  // Selected, the detail panel is the one Home's catalog draws for it (`BrowserPreview`).
  ui.explorerStore.set({ layout: "grid", selection: entry.name });
  const html = renderShell();
  const details = html.slice(html.indexOf('data-slot="explorer-details"'));
  assert.match(details, /data-slot="entry-view"/);
  assert.match(
    details,
    new RegExp(`data-slot="preview-identity" data-vendor="${entry.vendor}"`),
  );
  assert.match(details, new RegExp(`catalog/${entry.name}`));
  // The way to its Catalog page stays.
  assert.match(
    details,
    /data-detail-action="[^"]+"[^>]*>[\s\S]*Open on the Catalog page/,
  );
  ui.explorerStore.set({ selection: null, catalogPath: null, open: false });
});

test("inside a catalog folder nothing offers New, though the Catalog folder itself does (fix round 1)", () => {
  readerFolder();
  const publicRoot = folder({ name: "Public", slot: "public-root" });
  const catalog = folder({
    name: "Catalog",
    slot: "catalog-root",
  });
  ui.managedNavStore.set({
    public: {
      status: "ready",
      area: { status: "ready", root: publicRoot, folders: [], cursor: null },
      error: null,
    },
    catalog: {
      status: "ready",
      area: { status: "ready", root: catalog, folders: [], cursor: null },
      error: null,
    },
  });
  // An administrator may add to Public: the Catalog folder's toolbar offers New.
  const admin = {
    ...managedSession(),
    deploymentRole: "platform-administrator",
  };
  const toolbarOf = (html) => {
    const from = html.indexOf('data-slot="explorer-toolbar"');
    return html.slice(from, html.indexOf('data-slot="explorer-browser"', from));
  };
  ui.explorerStore.set({
    open: true,
    folderId: catalog.id,
    catalogPath: null,
  });
  assert.match(toolbarOf(renderShell(admin)), />New</);
  // Inside a catalog folder the path names it: no New there (nor in the background menu,
  // which reads the same list).
  ui.explorerActions.enterCatalog("aws");
  assert.doesNotMatch(toolbarOf(renderShell(admin)), />New</);
});

test("a document's Rename or Delete from the explorer hands focus back to its item (fix round 1)", async () => {
  const tile = (id) => ({
    id,
    isConnected: true,
    focused: 0,
    getAttribute: () => null,
    focus() {
      this.focused += 1;
    },
  });
  const settle = () => new Promise((done) => setTimeout(done, 120));
  const document = { id: "doc-1", title: "Payments", folderId: "f-1" };
  // The tree's own return is unchanged: its document rows take nothing back.
  assert.equal(
    ui.treeFocusReturn({ kind: "rename-document", document }),
    undefined,
  );
  // Rename, then Cancel: the tile F2 was pressed on takes focus back.
  const renamed = tile("doc-1");
  ui.rememberMenuTrigger(renamed);
  ui.explorerFocusReturn({ kind: "rename-document", document })(false);
  await settle();
  assert.equal(renamed.focused, 1);
  // Delete, then Cancel: the same.
  const kept = tile("doc-1");
  ui.rememberMenuTrigger(kept);
  ui.explorerFocusReturn({ kind: "delete-document", target: document })(false);
  await settle();
  assert.equal(kept.focused, 1);
  // Delete confirmed: the browser's keyboard item, never the deleted tile still drawn.
  const saved = { document: globalThis.document, CSS: globalThis.CSS };
  const deleted = tile("doc-1");
  const next = tile("doc-2");
  const asked = [];
  globalThis.CSS = { escape: (value) => value };
  globalThis.document = {
    // Nothing drawn beside the deleted tile: no neighbour to take focus.
    querySelectorAll: () => [],
    querySelector(selector) {
      asked.push(selector);
      return selector.includes(':not([data-explorer-item="doc-1"])')
        ? next
        : deleted;
    },
  };
  try {
    ui.rememberMenuTrigger(deleted);
    ui.explorerFocusReturn({ kind: "delete-document", target: document })(true);
    await settle();
  } finally {
    globalThis.document = saved.document;
    globalThis.CSS = saved.CSS;
  }
  assert.equal(deleted.focused, 0);
  assert.equal(next.focused, 1);
  assert.match(asked[0], /explorer-browser/);
});

test("a folder menu's dialog hands focus back to its button, and follows it when a sharing change draws the row again (DG-489)", async () => {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const saved = { document: globalThis.document, CSS: globalThis.CSS };
  const body = { localName: "body", getAttribute: () => null };
  const doc = { activeElement: body, body };
  const menu = () => ({
    isConnected: true,
    focused: 0,
    closest: () => null,
    getClientRects: () => [{}],
    getAttribute: (name) => (name === "data-folder-menu" ? "f-1" : null),
    focus() {
      this.focused += 1;
      doc.activeElement = this;
    },
  });
  const before = menu();
  const after = menu();
  let drawn = [before];
  doc.querySelectorAll = (selector) =>
    selector === 'button[data-folder-menu="f-1"]' ? drawn : [];
  globalThis.CSS = { escape: (value) => value };
  globalThis.document = doc;
  try {
    ui.rememberMenuTrigger(before);
    ui.treeFocusReturn({ kind: "access", target: { id: "f-1" } })();
    await wait(120);
    assert.equal(before.focused, 1, "focus is back on the folder's button");
    // The tree reloads after the save: the focused button leaves the page, a new one is drawn.
    before.isConnected = false;
    drawn = [after];
    doc.activeElement = body;
    await wait(200);
    assert.equal(after.focused, 1, "focus follows to the folder's new button");
    // Moved elsewhere by the person: a later redraw takes nothing.
    const other = { getAttribute: () => null };
    doc.activeElement = other;
    await wait(120);
    after.isConnected = false;
    const again = menu();
    drawn = [again];
    await wait(200);
    assert.equal(again.focused, 0, "the person's own focus stays");
  } finally {
    globalThis.document = saved.document;
    globalThis.CSS = saved.CSS;
  }
});

test("after a confirmed Delete in the explorer focus lands on the next item, else the previous one (Task 5 re-review)", async () => {
  const settle = () => new Promise((done) => setTimeout(done, 120));
  const saved = { document: globalThis.document, CSS: globalThis.CSS };
  /** A browser holding `ids` in order; the first is the roving tab stop. */
  const browser = (ids) => {
    const items = ids.map((id, index) => ({
      id,
      isConnected: true,
      focused: 0,
      tabStop: index === 0,
      getAttribute: (name) => (name === "data-explorer-item" ? id : null),
      focus() {
        this.focused += 1;
      },
    }));
    globalThis.CSS = { escape: (value) => value };
    globalThis.document = {
      querySelectorAll: () => items,
      querySelector(selector) {
        const named = selector.match(/\[data-explorer-item="([^"]+)"\]$/);
        if (selector.includes(':not([data-explorer-item="')) {
          const gone = selector.match(
            /:not\(\[data-explorer-item="([^"]+)"/,
          )[1];
          return items.find((item) => item.tabStop && item.id !== gone) ?? null;
        }
        return named
          ? (items.find((item) => item.id === named[1]) ?? null)
          : null;
      },
    };
    return items;
  };
  const remove = async (id) => {
    ui.rememberMenuTrigger(null);
    ui.explorerFocusReturn({
      kind: "delete-document",
      target: { id, title: id, folderId: "f-1" },
    })(true);
    await settle();
  };
  try {
    // The middle of three: the third takes focus, not the roving tab stop (the first).
    let items = browser(["doc-1", "doc-2", "doc-3"]);
    await remove("doc-2");
    assert.deepEqual(
      items.map((item) => item.focused),
      [0, 0, 1],
    );
    // The last of three: the one before it.
    items = browser(["doc-1", "doc-2", "doc-3"]);
    await remove("doc-3");
    assert.deepEqual(
      items.map((item) => item.focused),
      [0, 1, 0],
    );
  } finally {
    globalThis.document = saved.document;
    globalThis.CSS = saved.CSS;
  }
});

test("after a confirmed folder Delete in the explorer focus lands on the next item, after the dialog's own hand-off (Task 6 fix round 1)", async () => {
  const settle = () => new Promise((done) => setTimeout(done, 120));
  const saved = { document: globalThis.document, CSS: globalThis.CSS };
  const items = ["dir-1", "dir-2", "dir-3"].map((id, index) => ({
    id,
    isConnected: true,
    focused: 0,
    tabStop: index === 0,
    getAttribute: (name) => (name === "data-explorer-item" ? id : null),
    focus() {
      this.focused += 1;
    },
  }));
  // The tree's row of the parent folder: where the delete dialog itself sends focus.
  const parentRow = {
    isConnected: true,
    focused: 0,
    focus() {
      this.focused += 1;
    },
  };
  globalThis.CSS = { escape: (value) => value };
  globalThis.document = {
    querySelectorAll: () => items,
    querySelector(selector) {
      if (selector.includes("data-managed-folder")) return parentRow;
      const named = selector.match(/\[data-explorer-item="([^"]+)"\]$/);
      return named
        ? (items.find((item) => item.id === named[1]) ?? null)
        : null;
    },
  };
  try {
    ui.rememberMenuTrigger(null);
    const closed = ui.explorerFocusReturn({
      kind: "delete-folder",
      target: { id: "dir-2", name: "Two", parentId: "root" },
    });
    // The action host reports the close, then the dialog hands focus to the parent's row.
    closed(true);
    ui.focusSoon(() => parentRow);
    await settle();
    assert.deepEqual(
      items.map((item) => item.focused),
      [0, 0, 1],
      "the next item",
    );
    assert.equal(parentRow.focused, 0, "not the tree's parent row");
    // The tree's own folder menus keep their hand-off: nothing in the explorer's browser.
    const treeClosed = ui.treeFocusReturn({
      kind: "delete-folder",
      target: { id: "dir-2", name: "Two", parentId: "root" },
    });
    treeClosed(true);
    await settle();
    assert.deepEqual(
      items.map((item) => item.focused),
      [0, 0, 1],
    );
  } finally {
    globalThis.document = saved.document;
    globalThis.CSS = saved.CSS;
  }
});

test("an item is dragged only when its menu offers Move, and only a folder takes a drop", () => {
  const { personal } = readerFolder();
  const mine = folder({
    name: "Mine",
    parentId: personal.id,
    ownerIds: [SUBJECT],
  });
  const state = ui.managedNavStore.get();
  ui.managedNavStore.set({
    personal: {
      ...state.personal,
      area: { ...state.personal.area, folders: [mine] },
    },
  });
  ui.explorerStore.set({ open: true, folderId: personal.id, layout: "grid" });
  const html = browserOf(renderShell());
  const tile = cellOf(html, mine.id);
  assert.ok(tile, "the owned folder's tile renders");
  // Its menu offers Move (the person's own folder in Personal): it can be dragged.
  assert.match(tile, /draggable="true"/);
});

// ── The page under the explorer keeps out of its keys (Review finding 1) ───────────────────

/**
 * Run `body` with a page whose workspace is (or is not) `inert` under the explorer. The window
 * listeners read the DOM only through `document`, which this stands in for.
 */
function withWorkspace(inert, body) {
  const saved = {
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
  };
  globalThis.document = {
    body: null,
    activeElement: null,
    getElementById: (id) => (id === "diagram-workspace" ? { inert } : null),
    querySelector: () => null,
  };
  globalThis.HTMLElement ??= FakeElement;
  try {
    return body();
  } finally {
    globalThis.document = saved.document;
    globalThis.HTMLElement = saved.HTMLElement;
  }
}

test("covered by the explorer, the workspace is reported covered", () => {
  assert.equal(
    withWorkspace(true, () => ui.workspaceCovered()),
    true,
  );
  assert.equal(
    withWorkspace(false, () => ui.workspaceCovered()),
    false,
  );
});

test("Escape under the explorer does not back out of a drilled-into view", () => {
  const drilled = ui.toHash({
    kind: "doc",
    path: "architecture/payments.yaml",
    into: ["api"],
  });
  const escape = () => ({
    ...key("Escape"),
    key: "Escape",
    stopPropagation() {},
  });
  window.location.hash = drilled;
  const covered = escape();
  withWorkspace(true, () => ui.onDrillEscape(covered));
  assert.equal(covered.defaultPrevented, false);
  assert.equal(window.location.hash, drilled);
  // Uncovered, the same Escape backs out (the listener is live).
  const shown = escape();
  withWorkspace(false, () => ui.onDrillEscape(shown));
  assert.equal(shown.defaultPrevented, true);
  assert.notEqual(window.location.hash, drilled);
});

test("story keys under the explorer do not step the story it covers", () => {
  const steps = [{}, {}, {}];
  ui.storyStore.set({
    story: { explicit: true, steps, issues: [] },
    index: 0,
    playing: false,
  });
  const end = () => ({ ...key("End"), key: "End", target: null });
  const covered = end();
  assert.equal(
    withWorkspace(true, () => ui.handleStoryKey(covered)),
    false,
  );
  assert.equal(covered.defaultPrevented, false);
  assert.equal(ui.storyStore.get().index, 0);
  const shown = end();
  assert.equal(
    withWorkspace(false, () => ui.handleStoryKey(shown)),
    true,
  );
  assert.equal(ui.storyStore.get().index, 2);
  ui.storyStore.set({ index: null });
});

test("Mod+Z under the explorer does not undo the document it covers", () => {
  const path = "architecture/payments.yaml";
  window.location.hash = ui.toHash({ kind: "doc", path });
  ui.diagramStore.set({ path });
  ui.modeStore.set({ modes: { ...ui.modeStore.get().modes, [path]: "edit" } });
  const undo = () => ({ ...key("KeyZ", { metaKey: true }), target: null });
  try {
    const covered = undo();
    withWorkspace(true, () => ui.onHistoryKeyDown(covered));
    assert.equal(covered.defaultPrevented, false);
    // Uncovered, the same key is the document's undo (the listener is live).
    const shown = undo();
    withWorkspace(false, () => ui.onHistoryKeyDown(shown));
    assert.equal(shown.defaultPrevented, true);
  } finally {
    ui.diagramStore.set({ path: null });
  }
});

test("Mod+Z is left to a view that keeps its own history (a story's) while it claims the keys", () => {
  // DG-365: the diagram listener is bound first (main.tsx); taking the key here left a story's
  // undo with a key already taken, so Cmd+Z did nothing in Slides.
  const path = "architecture/payments.yaml";
  window.location.hash = ui.toHash({ kind: "doc", path });
  ui.diagramStore.set({ path });
  ui.modeStore.set({ modes: { ...ui.modeStore.get().modes, [path]: "edit" } });
  const undo = () => ({ ...key("KeyZ", { metaKey: true }), target: null });
  const release = ui.claimUndoKeys();
  try {
    const claimed = undo();
    withWorkspace(false, () => ui.onHistoryKeyDown(claimed));
    assert.equal(claimed.defaultPrevented, false);
  } finally {
    release();
    release(); // a second release changes nothing
  }
  try {
    const released = undo();
    withWorkspace(false, () => ui.onHistoryKeyDown(released));
    assert.equal(released.defaultPrevented, true);
  } finally {
    ui.diagramStore.set({ path: null });
  }
});

test("Mod+Shift+E while presenting or in the canvas-only preview toggles nothing", () => {
  const path = "architecture/payments.yaml";
  for (const extra of [{ present: true }, { canvasOnly: true }]) {
    window.location.hash = ui.toHash({ kind: "doc", path, ...extra });
    const event = modShiftE();
    ui.onShellKeyDown(event);
    assert.equal(ui.explorerStore.get().open, false, Object.keys(extra)[0]);
    assert.equal(event.defaultPrevented, false, Object.keys(extra)[0]);
  }
});

// ── Home's cards and New button, Finder's columns (Task 11, owner 2026-10-17) ──────────────

const READY_EMPTY = {
  status: "ready",
  error: null,
  items: [],
  cursors: { mine: null, "shared-drafts": null, library: null },
};

/** The `class` value of an opening tag. */
const classOf = (tag) => tag?.match(/ class="([^"]*)"/)?.[1];

/** The opening tag of the column view's row for item `id`. */
const optionOf = (html, id) =>
  html.match(
    new RegExp(
      `<div(?=[^>]*role="option")(?=[^>]*data-explorer-item="${id}")[^>]*>`,
    ),
  )?.[0];

/** `text` matched literally inside a regular expression. */
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const columnsOf = (html) =>
  html.slice(html.indexOf('data-slot="explorer-columns"'));
/** How many of the column view's rows are in the tab order. */
const tabStops = (area) =>
  [...area.matchAll(/<div role="option"[^>]*tabindex="0"/g)].length;

test("the grid draws Home's cover cards, compact, in the compact grid, for folders and documents alike", () => {
  const { team, sub, library } = readerFolder();
  ui.explorerStore.set({ open: true, folderId: team.id, layout: "grid" });
  const html = browserOf(renderShell());
  // Task 16 (owner 2026-10-17): the compact grid, 12.5rem columns, never narrower than one card;
  // owner 2026-10-22: folders and files each start their own row of it, named when both show.
  assert.match(
    html,
    new RegExp(
      `class="min-w-50"><div role="row" data-explorer-group="folders" class="${escape(ui.COVER_GRID_COMPACT_CLASS)} not-first:mt-6"><div role="rowheader"[^>]*>Folders</div>`,
    ),
    "the folder cards sit in the compact grid, under Folders",
  );
  assert.match(
    html,
    new RegExp(
      `<div role="row" data-explorer-group="files" class="${escape(ui.COVER_GRID_COMPACT_CLASS)} not-first:mt-6"><div role="rowheader"[^>]*>Files</div>`,
    ),
    "the document cards sit in the compact grid, under Files",
  );
  assert.ok(!html.includes(ui.COVER_GRID_CLASS), "not in Home's grid");
  assert.match(
    ui.COVER_GRID_COMPACT_CLASS,
    /grid-cols-\[repeat\(auto-fill,minmax\(min\(100%,12\.5rem\),1fr\)\)\] gap-4/,
  );
  const folderCard = cellOf(html, sub.id);
  const documentCard = cellOf(html, library.id);
  assert.ok(folderCard && documentCard, "both cards render");
  for (const card of [folderCard, documentCard]) {
    // Home's `CoverCard` on the design system's interactive card: its corners, shadow and lift.
    assert.match(card, /data-slot="browser-result"/);
    assert.match(card, /data-density="cover"/);
    const classes = classOf(card).split(" ");
    for (const name of [
      "rounded-lg",
      "shadow-card",
      "hover:-translate-y-1",
      "motion-reduce:hover:translate-y-0",
      "h-full",
      "group/resource",
    ])
      assert.ok(classes.includes(name), `a card has ${name}`);
  }
  // Both have the same structure, so the same size: a compact cover slot, then the text.
  const coverSlot = (id) => {
    const from = html.indexOf(`data-explorer-item="${id}"`);
    return html
      .slice(from)
      .match(
        /<div class="h-32 shrink-0 relative">[\s\S]*?<div class="flex min-w-0 flex-1 flex-col gap-2 p-3">/,
      );
  };
  assert.ok(coverSlot(sub.id) && coverSlot(library.id));
  // A file's status lies over its cover's top corner, not in a row above its name (owner
  // 2026-10-22).
  const onCover = coverSlot(library.id)[0].match(
    /<div data-slot="cover-badges" class="[^"]*absolute start-2 top-2[^"]*">([\s\S]*?)<\/div><\/div><div class="flex min-w-0 flex-1 flex-col gap-2 p-3">$/,
  );
  assert.ok(onCover, "the chips sit inside the cover slot");
  assert.match(onCover[1], /data-slot="badge"[^>]*>Published</);
  assert.equal(classOf(folderCard), classOf(documentCard));
});

test("a folder card shows a folder on its cover and how many items it holds", () => {
  const { team, sub, library } = readerFolder();
  const nested = documentBody({ folderId: sub.id, title: "Nested" });
  ui.managedNavStore.set({
    index: { status: "ready", error: null, folders: [] },
    documents: {
      ...ui.managedNavStore.get().documents,
      [sub.id]: { ...READY_EMPTY, items: [nested] },
    },
  });
  ui.explorerStore.set({ open: true, folderId: team.id, layout: "grid" });
  const cardOf = (html) =>
    html.slice(
      html.indexOf(`data-explorer-item="${sub.id}"`),
      html.indexOf(`data-explorer-item="${library.id}"`),
    );
  const card = cardOf(browserOf(renderShell()));
  // The cover: Home's placeholder with a large folder glyph and the count.
  assert.match(
    card,
    /data-slot="browser-cover"[\s\S]*?text-muted-foreground size-16 stroke-\[1\.25\][\s\S]*?>1 item</,
  );
  // Under it: what it is and the count, then its name.
  assert.match(card, />Folder · 1 item</);
  assert.match(card, /<span class="sr-only">Folder, <\/span>Payments/);

  // While the folder's listing is not known, the card says no number.
  const documents = { ...ui.managedNavStore.get().documents };
  delete documents[sub.id];
  ui.managedNavStore.set({ documents });
  const plain = cardOf(browserOf(renderShell()));
  assert.doesNotMatch(plain, /item</);
  assert.match(plain, /lucide-folder text-muted-foreground size-16/);
  assert.match(plain, />Folder</);
  const listed = { ...READY_EMPTY, items: [nested] };
  assert.deepEqual(ui.folderItemCount(sub, [team, sub], listed, true), {
    count: 1,
    more: false,
  });
  // Not while the folders are still being indexed; documents left to page make it "N+".
  assert.equal(ui.folderItemCount(sub, [team, sub], listed, false), null);
  assert.deepEqual(
    ui.folderItemCount(
      sub,
      [team, sub],
      { ...listed, cursors: { ...listed.cursors, mine: "next" } },
      true,
    ),
    { count: 1, more: true },
  );
});

test("the explorer's New button is Home's New button, opening the folder's New menu", () => {
  const { personal } = readerFolder();
  ui.explorerStore.set({ open: true, folderId: personal.id, layout: "grid" });
  const html = renderShell();
  const toolbar = html.slice(
    html.indexOf('data-slot="explorer-toolbar"'),
    html.indexOf('data-slot="explorer-browser"'),
  );
  const explorerNew = toolbar.match(
    /<button(?=[^>]*aria-haspopup="menu")[^>]*>(?:(?!<\/button>)[\s\S])*?>New<svg[^>]*lucide-chevron-down[\s\S]*?<\/button>/,
  );
  assert.ok(
    explorerNew,
    "the toolbar's New opens a menu, with a trailing chevron",
  );
  assert.match(explorerNew[0], /lucide-file-plus/);
  const home = renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(
        ui.SidebarProvider,
        { open: true, onOpenChange() {} },
        h(ui.TooltipProvider, null, h(ui.ManagedHome)),
      ),
    ),
  );
  const homeNew = home.match(
    /<button[^>]*>(?:(?!<\/button>)[\s\S])*?lucide-file-plus[\s\S]*?New asset<\/button>/,
  );
  assert.ok(homeNew, "Home draws its New button");
  // The same variant and size: the same classes, to the letter.
  assert.equal(classOf(explorerNew[0]), classOf(homeNew[0]));
});

test("the New menu's items are the folder menu's own entries (the shared builder)", () => {
  const { personal } = readerFolder();
  let items = [];
  function Probe() {
    items = ui.useNewItems(personal, [personal]);
    return null;
  }
  renderToStaticMarkup(
    h(ui.GateSessionProvider, { value: managedSession() }, h(Probe)),
  );
  assert.deepEqual(
    items.map((item) => item.id),
    [
      "new-diagram",
      "import-file",
      "import-folder",
      "new-folder",
      "new-project",
      "new-product",
      // DG-259: From catalog entry… follows New product… wherever that is offered.
      "new-product-from-catalog",
    ],
  );
  // Each is the builder's `MenuEntry` (its icon component and dialog flag), so the toolbar draws
  // them with the shared `MenuEntryItems` and focus goes back as every other menu's does.
  assert.deepEqual(
    items.map((item) => [typeof item.Icon, item.dialog]),
    [
      ["object", true],
      ["object", false],
      // DG-201: Import folder… opens its dialog.
      ["object", true],
      ["object", true],
      // DG-297: New project… and New product… at the Personal top open their dialogs.
      ["object", true],
      ["object", true],
      // DG-259: From catalog entry… opens the catalog picker.
      ["object", true],
    ],
  );
});

test("the column view lists one column per level, the path selected, with one tab stop", () => {
  const { sub, library } = readerFolder();
  const nested = documentBody({ folderId: sub.id, title: "Nested" });
  ui.managedNavStore.set({
    documents: {
      ...ui.managedNavStore.get().documents,
      [sub.id]: { ...READY_EMPTY, items: [nested] },
    },
  });
  ui.explorerStore.set({
    open: true,
    folderId: sub.id,
    layout: "columns",
    selection: null,
  });
  const html = browserOf(renderShell());
  const area = columnsOf(html);
  assert.match(
    html,
    /role="group" aria-label="Columns: Team Platform \/ Payments" data-slot="explorer-columns"/,
  );
  // One listbox per level, named by its folder and level.
  const boxes = [...area.matchAll(/role="listbox" aria-label="([^"]*)"/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(boxes, [
    "Contents of Team Platform, level 1 of 2",
    "Contents of Payments, level 2 of 2",
  ]);
  // The path: the current folder's row in its parent's column, selected and the tab stop.
  assert.match(optionOf(area, sub.id), /aria-selected="true"/);
  assert.match(optionOf(area, sub.id), /tabindex="0"/);
  assert.match(classOf(optionOf(area, sub.id)), /aria-selected:bg-selection /);
  assert.match(optionOf(area, library.id), /aria-selected="false"/);
  assert.match(optionOf(area, nested.id), /aria-selected="false"/);
  // One tab stop for the whole view.
  assert.equal(tabStops(area), 1);
  // A folder row ends with a chevron; a document row does not.
  const rowOf = (id) => {
    const from = area.indexOf(`data-explorer-item="${id}"`);
    const next = area.indexOf('role="option"', from + 1);
    return area.slice(from, next < 0 ? undefined : next);
  };
  assert.match(rowOf(sub.id), /lucide-chevron-right/);
  assert.doesNotMatch(rowOf(nested.id), /lucide-chevron-right/);

  // A selected document: its row is the keyboard's; the path row stays selected, muted.
  ui.explorerStore.set({ selection: nested.id });
  const chosen = columnsOf(browserOf(renderShell()));
  assert.match(optionOf(chosen, nested.id), /aria-selected="true"/);
  assert.match(optionOf(chosen, nested.id), /tabindex="0"/);
  assert.match(optionOf(chosen, sub.id), /aria-selected="true"/);
  assert.match(optionOf(chosen, sub.id), /tabindex="-1"/);
  assert.doesNotMatch(
    classOf(optionOf(chosen, sub.id)),
    /aria-selected:bg-selection /,
  );
  assert.equal(tabStops(chosen), 1);
});

test("the column view is the toolbar's third layout, and the choice is kept", () => {
  const { team } = readerFolder();
  ui.explorerStore.set({ open: true, folderId: team.id, layout: "grid" });
  assert.match(
    renderShell(),
    /<button[^>]*aria-label="Columns"[^>]*><svg[^>]*lucide-columns-3/,
  );
  ui.explorerActions.setLayout("columns");
  assert.equal(storage.get("atlas.explorer.layout.v1"), '"columns"');
  assert.equal(ui.isExplorerLayout("columns"), true);
  // Old stored values stay valid; anything else is not a layout.
  assert.equal(ui.isExplorerLayout("grid"), true);
  assert.equal(ui.isExplorerLayout("list"), true);
  assert.equal(ui.isExplorerLayout("tiles"), false);
  const columnsButton = renderShell().match(
    /<button(?=[^>]*aria-label="Columns")[^>]*>/,
  )?.[0];
  assert.match(columnsButton, /aria-checked="true"|data-state="on"/);
});

test("a page change heard only after the explorer opened on that page leaves it open; another page closes it", () => {
  const one = ui.toHash({ kind: "doc", path: "architecture/one.yaml" });
  const two = ui.toHash({ kind: "doc", path: "architecture/two.yaml" });
  // A tab chosen a moment before ⌘⇧E: the address is the tab's already, the shell hears it late.
  window.location.hash = one;
  ui.explorerActions.open();
  ui.explorerActions.routeChanged(window.location.hash);
  assert.equal(ui.explorerStore.get().open, true);
  // Back, a link or another tab moves the address on: the explorer closes for that page.
  window.location.hash = two;
  ui.explorerActions.routeChanged(window.location.hash);
  assert.equal(ui.explorerStore.get().open, false);
  assert.equal(ui.explorerCloseReason(), "route");
});

test("a catalog entry opened from the explorer takes focus with its panel; a vendor's page leaves it to the tab", () => {
  // The panel remembers what had focus as it opened: were the explorer to focus the tab first,
  // Escape would close the panel onto the tab and not the workspace.
  assert.equal(
    ui.catalogPageTakesFocus(ui.parseRoute("#catalog/acme/nodegraph")),
    true,
  );
  assert.equal(ui.catalogPageTakesFocus(ui.parseRoute("#catalog/acme")), false);
  assert.equal(ui.catalogPageTakesFocus(ui.parseRoute("#catalog")), false);
  assert.equal(ui.catalogPageTakesFocus(ui.parseRoute("#home")), false);
});
