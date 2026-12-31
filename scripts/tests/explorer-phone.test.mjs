/**
 * DG-153 task 6 — the explorer on a phone (concept RS-11 §6.8) and its keyboard documentation:
 *
 * - on a phone the explorer is one column: the toolbar and the browser in list view, with
 *   Folders and Details buttons for the two sheets, and no tree panel, no detail panel and no
 *   sash; a desktop window keeps all three columns;
 * - the shortcut list in Settings names the explorer's shortcut;
 * - `docs/keyboard.md` names the explorer's shortcut, the sash keys, the browser's keys and the
 *   tab order the explorer really has;
 * - a long press on a touch screen opens the menu of what was pressed, never also the
 *   background menu.
 *
 * Static markup only; the stores are prepared directly with schema-valid fixtures, so no
 * request is made.
 */
// First: the shell's client-only stores render with their client snapshot.
import "./helpers/ssr-client-stores.mjs";
// And the phone breakpoint reads the window's width as the test sets it.
import "./helpers/ssr-client-snapshot.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  folder,
  managedSession,
  OTHER,
  SUBJECT,
} from "./helpers/managed-ui-fixtures.mjs";
import { publishedBody } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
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

const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/explorer-phone-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const PHONE = 390;
const DESKTOP = 1440;

beforeEach(() => {
  window.innerWidth = DESKTOP;
  window.location.hash = "#home";
  ui.explorerStore.set({
    open: false,
    folderId: null,
    selection: null,
    catalogPath: null,
    layout: "grid",
    detailHidden: false,
  });
});

function readerFolder() {
  const personal = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const team = folder({ name: "Team Platform", ownerIds: [OTHER] });
  const sub = folder({
    name: "Payments",
    parentId: team.id,
    ownerIds: [OTHER],
  });
  const library = {
    ...publishedBody({ title: "Payments landscape" }).document,
    folderId: team.id,
  };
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
        cursors: { mine: null, "shared-drafts": null, library: null },
      },
    },
  });
  return { personal, team, sub, library };
}

function renderShell() {
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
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

/** The explorer's own markup: from its dialog to the end of the page. */
const explorerOf = (html) => html.slice(html.indexOf('data-slot="explorer"'));

// ── The layout ────────────────────────────────────────────────────────────────────────────

test("on a phone the explorer is one column: toolbar and list, no tree, no detail panel, no sash", () => {
  const { team } = readerFolder();
  ui.modeStore.set({ openPaths: [ui.HOME_TAB] });
  window.innerWidth = PHONE;
  // The person's stored choice is the grid; the phone shows the list without changing it.
  ui.explorerStore.set({ open: true, folderId: team.id, layout: "grid" });
  const html = renderShell();
  const explorer = explorerOf(html);
  assert.ok(explorer.length > 0 && html.includes('data-slot="explorer"'));
  assert.doesNotMatch(explorer, /role="separator"/);
  assert.doesNotMatch(explorer, /data-slot="explorer-tree"/);
  assert.doesNotMatch(explorer, /data-slot="explorer-details"/);
  assert.doesNotMatch(explorer, /aria-label="Resize/);
  // The two sheets are opened from the toolbar.
  const toolbar = explorer.slice(
    explorer.indexOf('data-slot="explorer-toolbar"'),
    explorer.indexOf('data-slot="explorer-browser"'),
  );
  assert.match(toolbar, /data-explorer-folders=""[^>]*><svg.*?<\/svg>Folders</);
  assert.match(
    toolbar,
    /data-explorer-details-button=""[^>]*><svg.*?<\/svg>Details</,
  );
  assert.match(toolbar, /aria-haspopup="dialog"/);
  // The browser is the list, whatever the stored layout; there is no grid/list switch.
  assert.match(explorer, /<table[^>]*role="grid"/);
  assert.doesNotMatch(explorer, /role="gridcell"/);
  assert.doesNotMatch(toolbar, /aria-label="View"/);
  assert.equal(ui.explorerStore.get().layout, "grid");
  // The one close button ends the toolbar's first row, after Details (owner 2026-10-17).
  assert.equal(count(explorer, "data-explorer-close"), 1);
  assert.ok(
    toolbar.indexOf("data-explorer-close") >
      toolbar.indexOf("data-explorer-details-button"),
  );
  // The dialog's title is there for assistive technology only; no tree column draws it.
  assert.match(
    explorer,
    /<h2[^>]*class="[^"]*sr-only[^"]*"[^>]*>Explorer<\/h2>/,
  );
});

test("a desktop window draws the tree inside the explorer, with its handle, and the detail panel (Task 10)", () => {
  const { team } = readerFolder();
  ui.modeStore.set({ openPaths: [ui.HOME_TAB] });
  ui.explorerStore.set({ open: true, folderId: team.id, layout: "grid" });
  const html = renderShell();
  const explorer = explorerOf(html);
  // The tree is the explorer's own column, the only library tree on the page.
  assert.equal(count(html, 'aria-label="Library tree"'), 1);
  assert.match(explorer, /data-slot="explorer-tree"/);
  assert.ok(
    explorer.indexOf('data-slot="explorer-tree"') <
      explorer.indexOf('aria-label="Library tree"'),
  );
  assert.match(explorer, /aria-label="Resize library tree"/);
  assert.match(explorer, /<aside[^>]*data-slot="explorer-details"/);
  assert.match(explorer, /aria-label="Resize details"/);
  assert.match(explorer, /role="gridcell"/);
  // No phone Folders button (the grid's "Folders" group heading is not one).
  assert.doesNotMatch(explorer, /data-explorer-folders=/);
});

test("on a phone the list leaves out the Kind and Owner columns and says them under the name", () => {
  const { team } = readerFolder();
  window.innerWidth = PHONE;
  ui.explorerStore.set({ open: true, folderId: team.id });
  const explorer = explorerOf(renderShell());
  const head = explorer.slice(
    explorer.indexOf("<thead"),
    explorer.indexOf("</thead>"),
  );
  assert.match(head, />Name</);
  assert.match(head, />Status</);
  assert.doesNotMatch(head, />Kind</);
  assert.doesNotMatch(head, />Owner</);
  // The kind is still said, under the name.
  assert.match(explorer, />Diagram( · [^<]*)?</);
});

test("on a phone every row with a menu has its own “…” button, the fallback to a long press (DG-154)", () => {
  const { team, sub, library } = readerFolder();
  window.innerWidth = PHONE;
  ui.explorerStore.set({ open: true, folderId: team.id });
  const explorer = explorerOf(renderShell());
  const body = explorer.slice(explorer.indexOf("<tbody"));
  for (const name of [sub.name, library.title])
    assert.match(
      body,
      new RegExp(`aria-label="More actions for ${name}"`),
      `${name} has its menu button`,
    );
  // The long press opens the same menu: each row is its context menu's trigger.
  assert.ok(
    [...body.matchAll(/<tr[^>]*data-explorer-item=/g)].length >= 2,
    "the rows are the items",
  );
});

test("on a phone the list row shows the owner beside their picture, as the desktop Owner column does", () => {
  const { team, library } = readerFolder();
  /** The table row of the library document, from its opening tag to its end. */
  const rowOf = (html) => {
    const item = html.indexOf(`data-explorer-item="${library.id}"`);
    assert.ok(item >= 0, "the document has a row");
    const open = html.lastIndexOf("<tr", item);
    return html.slice(open, html.indexOf("</tr>", open));
  };
  /**
   * The shared face (`PersonFace`, its fallback and initials inside) and the text written after it (in
   * the desktop column, inside the span that cuts a long name, DG-436).
   */
  const AVATAR =
    /(<span[^>]*data-slot="person-avatar"[^>]*><span[^>]*data-slot="avatar-fallback"[^>]*><span[^>]*>[^<]*<\/span><\/span><\/span>)(?:<span class="max-w-40 truncate"[^>]*>)?([^<]*)/;
  // The desktop list's Owner column: the 20 px face, then the owner's name.
  ui.explorerStore.set({ open: true, folderId: team.id, layout: "list" });
  const desktop = AVATAR.exec(rowOf(explorerOf(renderShell())));
  assert.ok(desktop, "the desktop row draws the owner's avatar");
  const [, avatar, owner] = desktop;
  assert.match(avatar, /data-face-size="xs"/);
  // The name is written beside it: decoration.
  assert.match(avatar, /^<span [^>]*aria-hidden="true"/);
  assert.equal(owner, "Bea Author");
  // The phone row has no Owner column: the line under the name says the owner, beside the very
  // same avatar, and names them once.
  window.innerWidth = PHONE;
  const row = rowOf(explorerOf(renderShell()));
  const phone = AVATAR.exec(row);
  assert.ok(phone, "the phone row draws the owner's avatar");
  assert.equal(phone[1], avatar, "the same avatar as the desktop column");
  assert.equal(phone[2], owner, "the owner's name follows the avatar");
  assert.equal(count(row, owner), 1);
  // Still one line under the name: the kind, then the owner.
  assert.match(
    row,
    />Diagram · <span[^>]*><span[^>]*data-slot="person-avatar"/,
  );
});

// ── The keyboard documentation ────────────────────────────────────────────────────────────

test("the Settings shortcut list names the explorer's shortcut", () => {
  const listed = Object.values(ui.SHORTCUT_GROUPS).flat();
  assert.ok(listed.includes("explorer"));
  const shortcut = ui.SHORTCUTS.find((s) => s.id === "explorer");
  assert.deepEqual(shortcut?.keys, ["Mod", "Shift", "E"]);
  // Every id a group names exists in the keymap, so no row silently drops.
  for (const id of listed)
    assert.ok(
      ui.SHORTCUTS.some((s) => s.id === id),
      `${id} is a shortcut`,
    );
});

test("docs/keyboard.md documents the explorer's keys and its real tab order", () => {
  const docs = readFileSync(`${root}docs/keyboard.md`, "utf8");
  assert.match(docs, /`Mod` `Shift` `E`/);
  // The tree sash and the sidebar sash.
  assert.match(docs, /`Home`[^\n]*collapse/i);
  assert.match(docs, /`End`[^\n]*widest/i);
  assert.match(docs, /16 px/);
  // The browser's keys.
  for (const key of ["`Enter`", "`F2`", "`Delete`", "`Backspace`", "`Esc`"])
    assert.ok(docs.includes(key), `${key} is documented`);
  // DOM order: the tree, then the toolbar, then the browser, then the details.
  const order = (
    docs.match(/\*\*Tab order\.\*\*([\s\S]*?)On a phone/)?.[1] ?? ""
  ).replace(/\s+/g, " ");
  assert.ok(order.length > 0, "the tab order is documented");
  const at = (word) => order.toLowerCase().indexOf(word);
  assert.ok(at("tree") >= 0, "the tab order starts at the tree");
  assert.ok(at("tree") < at("toolbar"));
  assert.ok(at("toolbar") < at("browser"));
  assert.ok(at("browser") < at("details"));
});

// ── Long press on a touch screen ──────────────────────────────────────────────────────────

test("a long press inside an item's menu or on an item never also opens the background menu", () => {
  const hadNode = "Node" in globalThis;
  const hadElement = "Element" in globalThis;
  if (!hadNode) globalThis.Node = class {};
  if (!hadElement) globalThis.Element = class extends globalThis.Node {};
  try {
    // An element may carry `item: true` (it is, or is inside, an item).
    const element = (item = false) =>
      Object.assign(new globalThis.Element(), {
        closest: (selector) =>
          item && selector === "[data-explorer-item]" ? {} : null,
      });
    const row = element(true);
    const background = element();
    const menuEntry = element();
    const container = Object.assign(element(), {
      contains: (node) =>
        node === container || node === row || node === background,
    });
    const press = (target, pointerType = "touch") => ({
      pointerType,
      defaultPrevented: false,
      target,
      currentTarget: container,
      preventDefault() {
        this.defaultPrevented = true;
      },
    });
    const { onPointerDown } = ui.backgroundMenuHandlers;
    // In the open item menu (a portal outside the browser): the background stays shut.
    const inMenu = press(menuEntry);
    onPointerDown(inMenu);
    assert.equal(inMenu.defaultPrevented, true, "the item menu's press");
    // On an item: the item's own menu opens, not the background's as well.
    const onItem = press(row);
    onPointerDown(onItem);
    assert.equal(onItem.defaultPrevented, true, "an item's press");
    // On the empty background: the background menu may open.
    const onBackground = press(background);
    onPointerDown(onBackground);
    assert.equal(onBackground.defaultPrevented, false, "the background press");
    // A mouse press has no long press: left alone.
    const mouse = press(menuEntry, "mouse");
    onPointerDown(mouse);
    assert.equal(mouse.defaultPrevented, false, "a mouse press");
  } finally {
    if (!hadElement) delete globalThis.Element;
    if (!hadNode) delete globalThis.Node;
  }
});

// ── Focus when a phone sheet closes ───────────────────────────────────────────────────────

test("a closing phone sheet hands focus back, but not once the explorer itself is closing (fix round 1)", async () => {
  const settle = () => new Promise((done) => setTimeout(done, 80));
  const saved = globalThis.document;
  const browser = {
    isConnected: true,
    focused: 0,
    focus() {
      this.focused += 1;
    },
  };
  globalThis.document = { querySelector: () => browser };
  const opener = () => ({
    isConnected: true,
    focused: 0,
    focus() {
      this.focused += 1;
    },
  });
  try {
    // The sheet closed alone: the button that opened it takes focus back.
    let button = opener();
    ui.phoneSheetHandoff({
      explorerOpen: true,
      folderChosen: false,
      opener: button,
    });
    await settle();
    assert.equal(button.focused, 1, "the opener");
    assert.equal(browser.focused, 0);
    // A folder was chosen: the browser.
    button = opener();
    ui.phoneSheetHandoff({
      explorerOpen: true,
      folderChosen: true,
      opener: button,
    });
    await settle();
    assert.equal(button.focused, 0);
    assert.equal(browser.focused, 1, "the browser");
    // The explorer closed on a route change (a document opened from the sheet): the sheet
    // unmounts with it and must not start a hand-off, which would cancel the tab's.
    button = opener();
    ui.phoneSheetHandoff({
      explorerOpen: false,
      folderChosen: false,
      opener: button,
    });
    ui.phoneSheetHandoff({
      explorerOpen: false,
      folderChosen: true,
      opener: null,
    });
    await settle();
    assert.equal(button.focused, 0, "no opener focus");
    assert.equal(browser.focused, 1, "no browser focus");
  } finally {
    globalThis.document = saved;
  }
});

test("a stored column view shows the list on a phone, and the columns on a desktop (Task 11)", () => {
  const { team } = readerFolder();
  ui.explorerStore.set({ open: true, folderId: team.id, layout: "columns" });
  // A desktop window draws the columns the person chose.
  const desktop = explorerOf(renderShell());
  assert.match(desktop, /data-slot="explorer-columns"/);
  assert.match(desktop, /role="listbox"/);
  // A phone has no room for them: the list, and no layout choice to offer.
  window.innerWidth = PHONE;
  const phone = explorerOf(renderShell());
  assert.doesNotMatch(phone, /data-slot="explorer-columns"/);
  assert.doesNotMatch(phone, /role="listbox"/);
  assert.match(phone, /<table[^>]*role="grid"/);
  assert.doesNotMatch(phone, /aria-label="Columns"/);
  // The stored choice is left for the desktop.
  assert.equal(ui.explorerStore.get().layout, "columns");
});
