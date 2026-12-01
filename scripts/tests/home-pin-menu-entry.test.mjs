/**
 * DG-493: one "Pin to Home" entry in the shared menu entries, so every menu has it.
 *
 * - the Explorer, the sidebar tree and Home's cards offer it for a listed document, and the
 *   Explorer and the sidebar for a folder, from the one builder each (no surface adds it);
 * - a folder that is an area root or in the catalog, the File menu and the New menu have none;
 * - on the real menu under jsdom: it says "Unpin from Home" for a pinned item, is unavailable
 *   while the pins are unknown, and at eight pins is unavailable with its tooltip's reason;
 *   choosing it sends the whole new list, and a ninth pin sends nothing.
 */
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
  globalThis.HTMLInputElement ??= window.HTMLInputElement;
  globalThis.localStorage ??= {
    getItem: () => null,
    setItem() {},
    removeItem() {},
  };
  React = await import("react");
  client = await import("react-dom/client");
  ui = (
    await runnerImport(`${root}scripts/tests/helpers/home-pins-entry.ts`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
});

after(() => window?.close());

const ids = (entries) => entries.map((entry) => entry.id);
const row = (n, type = "document") => ({
  type,
  id: `id-${n}`,
  title: `T${n}`,
  kind: type === "folder" ? "folder" : "doc",
  place: "Public",
});

test("every listed document's menu has the one entry, on the Explorer, the tree and Home's cards", () => {
  for (const surface of ["explorer", "tree-row", "home-card"]) {
    const entries = ui.documentSurfaceEntries(surface, fx.draft, fx.draft, {}, [
      "open",
      "copy-link",
    ]);
    const pins = entries.filter((entry) => entry.id === "pin");
    assert.equal(pins.length, 1, surface);
    assert.deepEqual(pins[0].pin, { type: "document", id: fx.draft.id });
    assert.equal(pins[0].label, "Pin to Home");
  }
  // The File menu of the open page and the library entry's menu are not left out by accident:
  // the title menu hides it, a library entry keeps it.
  assert.ok(
    !ids(
      ui.documentSurfaceEntries("title", fx.draft, fx.draft, {}, ["copy-link"]),
    ).includes("pin"),
  );
  assert.ok(
    ids(
      ui.documentSurfaceEntries("explorer", fx.library, null, {}, ["open"]),
    ).includes("pin"),
  );
});

test("a folder's menu has the entry, except an area root, and never in the New menu", () => {
  for (const surface of ["sidebar", "explorer"]) {
    const entries = ui.folderSurfaceEntries(
      surface,
      fx.personalPlain,
      {},
      ["new-folder"],
      fx.known,
    );
    const pin = entries.find((entry) => entry.id === "pin");
    assert.deepEqual(pin?.pin, { type: "folder", id: fx.personalPlain.id });
  }
  for (const rootFolder of [fx.personalRoot, fx.publicRoot])
    assert.ok(
      !ids(
        ui.folderSurfaceEntries(
          "explorer",
          rootFolder,
          {},
          ["new-folder"],
          fx.known,
        ),
      ).includes("pin"),
      rootFolder.name,
    );
  assert.ok(
    !ids(
      ui.folderSurfaceEntries(
        "new-menu",
        fx.personalPlain,
        {},
        ["new-folder"],
        fx.known,
      ),
    ).includes("pin"),
  );
});

// ── The drawn menu ──────────────────────────────────────────────────────────────────────

beforeEach(() => {
  document.body.replaceChildren();
  ui.pinsStore.set({ status: "idle", items: [] });
});

function drawMenu(entries) {
  const container = document.createElement("div");
  document.body.append(container);
  const rootNode = client.createRoot(container);
  React.act(() =>
    rootNode.render(
      React.createElement(
        ui.TooltipProvider,
        null,
        React.createElement(
          ui.DropdownMenu,
          { open: true },
          React.createElement(ui.DropdownMenuTrigger, null, "…"),
          React.createElement(
            ui.DropdownMenuContent,
            null,
            React.createElement(ui.MenuEntryItems, {
              entries,
              as: "dropdown",
              trigger: () => null,
            }),
          ),
        ),
      ),
    ),
  );
  return () => React.act(() => rootNode.unmount());
}

const entryNode = () => document.querySelector('[data-menu-entry="pin"]');
const entries = () =>
  ui.documentSurfaceEntries("explorer", fx.draft, fx.draft, {}, ["open"]);
const target = { type: "document", id: fx.draft.id };

test("the entry says Unpin from Home for a pinned item, and Pin to Home otherwise", () => {
  ui.pinsStore.set({
    status: "ready",
    items: [{ ...row(1), id: fx.draft.id }],
  });
  const undo = drawMenu(entries());
  assert.equal(entryNode().textContent.trim(), "Unpin from Home");
  assert.equal(entryNode().getAttribute("aria-disabled"), null);
  undo();
  ui.pinsStore.set({ status: "ready", items: [row(2)] });
  const again = drawMenu(entries());
  assert.equal(entryNode().textContent.trim(), "Pin to Home");
  again();
});

test("while the pins are unknown the entry is unavailable", () => {
  ui.pinsStore.set({ status: "loading", items: [] });
  const undo = drawMenu(entries());
  assert.equal(entryNode().getAttribute("aria-disabled"), "true");
  undo();
});

test("at eight pins an unpinned item's entry is unavailable and its wrapper carries the reason", () => {
  ui.pinsStore.set({
    status: "ready",
    items: Array.from({ length: 8 }, (_, i) => row(i + 1)),
  });
  const undo = drawMenu(entries());
  assert.equal(entryNode().getAttribute("aria-disabled"), "true");
  assert.equal(
    entryNode().parentElement.getAttribute("data-menu-entry-reason"),
    "pin-full",
  );
  undo();
  // An item already pinned among the eight can still be unpinned.
  ui.pinsStore.set({
    status: "ready",
    items: [
      { ...row(1), id: target.id },
      ...Array.from({ length: 7 }, (_, i) => row(i + 2)),
    ],
  });
  const pinned = drawMenu(entries());
  assert.equal(entryNode().getAttribute("aria-disabled"), null);
  assert.equal(entryNode().textContent.trim(), "Unpin from Home");
  pinned();
});

test("choosing the entry sends the whole new list, and a ninth pin sends nothing", async () => {
  const sent = [];
  ui.configureManaged({
    client: {
      setMyPins: async (list) => {
        sent.push(list);
        return { items: list.map((ref, i) => row(i + 1, ref.type)) };
      },
    },
  });
  ui.pinsStore.set({ status: "ready", items: [row(1)] });
  await ui.pinsActions.toggle(target);
  assert.deepEqual(sent, [[{ type: "document", id: "id-1" }, target]]);
  assert.equal(ui.pinsStore.get().items.length, 2);
  ui.pinsStore.set({
    status: "ready",
    items: Array.from({ length: 8 }, (_, i) => row(i + 1)),
  });
  await ui.pinsActions.toggle(target);
  assert.equal(sent.length, 1);
});
