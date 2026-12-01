/**
 * DG-210 — an item menu's first open already lists Watch and Mute, on the real menus under jsdom:
 *
 * - a right-click (Shift+F10 sends the same event) on a document whose Watch state is not yet
 *   known holds the menu until the read answers, then opens it once, where it was asked for,
 *   with Watch and Mute in it;
 * - the "…" menu (Home's cards, the explorer's tiles and rows) waits the same way;
 * - the sidebar tree's document row waits the same way, for its right-click and its "…" menu;
 * - a read that fails still opens the menu, without Watch and Mute, as before;
 * - once the state is known, the menu opens at once and nothing is read again.
 */
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import * as fx from "./helpers/explorer-menus-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

let window;
let React;
let client;
let ui;

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMRect ??= window.DOMRect;
  // Radix's focus scope asks whether the element it focuses is a field.
  globalThis.HTMLInputElement ??= window.HTMLInputElement;
  globalThis.localStorage ??= {
    getItem: () => null,
    setItem() {},
    removeItem() {},
  };
  React = await import("react");
  client = await import("react-dom/client");
  ui = (
    await runnerImport(
      `${root}scripts/tests/helpers/explorer-watch-menu-entry.ts`,
      { root, configFile: false, logLevel: "error" },
    )
  ).module;
});

after(() => window?.close());

/** A library entry: its menu offers Open and Copy link, and Watch and Mute once known. */
const item = {
  kind: "document",
  id: fx.library.id,
  listing: fx.library,
  draft: null,
};

/** A client whose Watch reads wait until the test answers them. */
function pendingWatch() {
  const asked = [];
  const answers = [];
  ui.configureManaged({
    client: {
      documentWatch: (id) => {
        asked.push(id);
        return new Promise((resolve, reject) =>
          answers.push({ resolve, reject }),
        );
      },
      // DG-493: the menus' Pin to Home entry reads the pins when a menu opens; this test is
      // about Watch, so the read never answers.
      getMyPins: () => new Promise(() => {}),
    },
  });
  return { asked, answers };
}

const wait = (ms = 0) =>
  React.act(() => new Promise((resolve) => setTimeout(resolve, ms)));

function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const rootNode = client.createRoot(container);
  React.act(() => rootNode.render(element));
  return {
    container,
    unmount() {
      React.act(() => rootNode.unmount());
      container.remove();
    },
  };
}

const menus = () => document.querySelectorAll('[role="menu"]');
const labels = () =>
  [...document.querySelectorAll('[role="menuitem"]')].map((node) =>
    node.textContent.trim(),
  );
const WATCH_WORDS = ["Watch", "Unwatch", "Mute", "Unmute"];
/** The menu's Watch and Mute entries, in its order. */
const watchLabels = () =>
  labels().filter((label) => WATCH_WORDS.includes(label));

const rightClick = (target) =>
  React.act(() => {
    target.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: 40,
        clientY: 60,
      }),
    );
  });

beforeEach(() => {
  ui.resetDocumentWatch();
  document.body.replaceChildren();
});

test("a right-click waits for the Watch state, then opens once with Watch and Mute", async () => {
  const { asked, answers } = pendingWatch();
  const view = mount(
    React.createElement(
      ui.ItemContextMenu,
      { item },
      React.createElement("div", { tabIndex: 0 }, "Landscape"),
    ),
  );
  const tile = view.container.firstElementChild;
  await rightClick(tile);
  assert.deepEqual(asked, [fx.library.id], "the state is read as it opens");
  assert.equal(menus().length, 0, "no menu while the state is being read");
  // A second right-click while it waits asks nothing more and opens nothing more.
  await rightClick(tile);
  assert.equal(asked.length, 1);
  answers[0].resolve({ state: "default" });
  await wait();
  assert.equal(menus().length, 1, "the menu opens once the state is known");
  assert.deepEqual(watchLabels(), ["Watch", "Mute"]);
  view.unmount();
});

test("a known state opens the right-click menu at once, without reading again", async () => {
  const { asked, answers } = pendingWatch();
  const view = mount(
    React.createElement(
      ui.ItemContextMenu,
      { item },
      React.createElement("div", { tabIndex: 0 }, "Landscape"),
    ),
  );
  const tile = view.container.firstElementChild;
  await rightClick(tile);
  answers[0].resolve({ state: "mute" });
  await wait();
  await React.act(() => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  view.unmount();
  const again = mount(
    React.createElement(
      ui.ItemContextMenu,
      { item },
      React.createElement("div", { tabIndex: 0 }, "Landscape"),
    ),
  );
  await rightClick(again.container.firstElementChild);
  assert.equal(menus().length, 1, "opened without waiting");
  assert.equal(asked.length, 1, "nothing read again");
  assert.deepEqual(watchLabels(), ["Watch", "Unmute"]);
  again.unmount();
});

test("a failed read still opens the right-click menu, without Watch and Mute", async () => {
  const { answers } = pendingWatch();
  const view = mount(
    React.createElement(
      ui.ItemContextMenu,
      { item },
      React.createElement("div", { tabIndex: 0 }, "Landscape"),
    ),
  );
  await rightClick(view.container.firstElementChild);
  answers[0].reject(new Error("offline"));
  await wait();
  assert.equal(menus().length, 1);
  assert.deepEqual(watchLabels(), []);
  assert.ok(labels().includes("Open"));
  view.unmount();
});

test("the … menu waits for the Watch state, then opens with Watch and Mute", async () => {
  const { asked, answers } = pendingWatch();
  // As Home's card and the explorer's tiles draw it: the item's entries, read on opening.
  function Card() {
    const entries = ui.useItemEntries(item);
    return React.createElement(ui.ItemActionsMenu, {
      name: "Landscape",
      entries,
      onOpen: () => ui.readItemWatch(item),
    });
  }
  const view = mount(React.createElement(Card));
  const button = view.container.querySelector('[data-slot="item-actions"]');
  await React.act(() => {
    button.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  assert.deepEqual(asked, [fx.library.id]);
  assert.equal(menus().length, 0, "no menu while the state is being read");
  answers[0].resolve({ state: "watch" });
  await wait();
  assert.equal(menus().length, 1);
  assert.deepEqual(watchLabels(), ["Unwatch", "Mute"]);
  view.unmount();
});

test("the wait is bounded: a read that never answers opens the menu without Watch", async () => {
  pendingWatch();
  const view = mount(
    React.createElement(
      ui.ItemContextMenu,
      { item },
      React.createElement("div", { tabIndex: 0 }, "Landscape"),
    ),
  );
  await rightClick(view.container.firstElementChild);
  assert.equal(menus().length, 0);
  await wait(ui.WATCH_MENU_WAIT_MS + 50);
  assert.equal(menus().length, 1);
  assert.deepEqual(watchLabels(), []);
  assert.ok(labels().includes("Open"));
  view.unmount();
});

/**
 * A sidebar tree document row as the tree draws it: the tree's own entries for it (Make a copy,
 * and Watch and Mute once known), its right-click menu and its "…" menu, both waiting on the
 * row's read.
 */
function TreeRow() {
  const watch = ui.useDocumentWatchStates()[fx.library.id] ?? null;
  const entries = ui.documentSurfaceEntries(
    "tree-row",
    fx.library,
    null,
    {},
    ["copy", "watch", "mute"],
    {},
    watch,
  );
  const readWatch = () => ui.documentWatchBeforeOpen(fx.library.id);
  const h = React.createElement;
  return h(
    ui.RowContextMenu,
    { entries, onOpen: readWatch },
    h(
      "div",
      null,
      h("a", { href: "#doc" }, "Landscape"),
      h(
        ui.RowActionsMenu,
        { onOpen: readWatch },
        h(
          ui.DropdownMenuTrigger,
          { asChild: true },
          h("button", { type: "button", "data-row-actions": "" }, "…"),
        ),
        h(
          ui.DropdownMenuContent,
          null,
          h(ui.MenuEntryItems, {
            as: "dropdown",
            entries,
            trigger: () => null,
          }),
        ),
      ),
    ),
  );
}

test("a sidebar tree row's right-click waits for the Watch state, then opens once with Watch and Mute", async () => {
  const { asked, answers } = pendingWatch();
  const view = mount(React.createElement(TreeRow));
  const name = view.container.querySelector("a");
  await rightClick(name);
  assert.deepEqual(asked, [fx.library.id], "the state is read as it opens");
  assert.equal(menus().length, 0, "no menu while the state is being read");
  await rightClick(name);
  assert.equal(asked.length, 1);
  answers[0].resolve({ state: "default" });
  await wait();
  assert.equal(menus().length, 1, "the menu opens once the state is known");
  assert.deepEqual(watchLabels(), ["Watch", "Mute"]);
  view.unmount();
});

test("a sidebar tree row's … menu waits for the Watch state, then opens with Watch and Mute", async () => {
  const { asked, answers } = pendingWatch();
  const view = mount(React.createElement(TreeRow));
  const button = view.container.querySelector("[data-row-actions]");
  await React.act(() => {
    button.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  assert.deepEqual(asked, [fx.library.id]);
  assert.equal(menus().length, 0, "no menu while the state is being read");
  answers[0].resolve({ state: "mute" });
  await wait();
  assert.equal(menus().length, 1);
  assert.deepEqual(watchLabels(), ["Watch", "Unmute"]);
  view.unmount();
});
