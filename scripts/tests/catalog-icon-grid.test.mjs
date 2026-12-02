/**
 * DG-202: the reference picker's icon grid (owner 2026-10-27), rendered from the real component.
 * Its sections share one listbox with one tab stop (the chosen tile, else the first); Right, Left,
 * Home and End move along the tiles and choose as they go, Enter uses the chosen tile, a click
 * chooses and a double-click uses. A section draws at most its limit of tiles and says so.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const { IconGrid, ICON_GRID_LIMIT } = (
  await runnerImport(`${root}/src/catalog/icon-grid.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const entry = (n) => ({ name: `v/icon-${n}`, label: `Icon ${n}`, icon: "" });
const host = document.createElement("div");
document.body.append(host);
const tree = createRoot(host);
after(() => tree.unmount());

const selected = [];
const activated = [];
let chosen = null;
const render = (sections) =>
  act(async () => {
    tree.render(
      h(IconGrid, {
        label: "Icons",
        sections,
        selected: chosen,
        onSelect: (e) => {
          selected.push(e.name);
          chosen = e.name;
        },
        onActivate: (e) => activated.push(e.name),
      }),
    );
  });
const SECTIONS = [
  { id: "recent", label: "Recent", entries: [entry(2)] },
  { id: "all", label: "Icons", entries: [1, 2, 3].map(entry) },
];
const tiles = () => [...host.querySelectorAll('[role="option"]')];
const stops = () =>
  tiles()
    .filter((tile) => tile.tabIndex === 0)
    .map(
      (tile) =>
        `${tile.closest("[data-icon-section]").dataset.iconSection}:${tile.dataset.icon}`,
    );
const key = (k) =>
  act(async () => {
    document.activeElement.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: k, bubbles: true }),
    );
  });

test("one listbox, Recent first, one tab stop; the keys move and choose, Enter uses", async () => {
  await render(SECTIONS);
  assert.equal(host.querySelectorAll('[role="listbox"]').length, 1);
  assert.deepEqual(
    [...host.querySelectorAll("[data-icon-section]")].map(
      (s) => s.dataset.iconSection,
    ),
    ["recent", "all"],
  );
  assert.deepEqual(stops(), ["recent:v/icon-2"], "the first tile");
  tiles()[0].focus();
  await key("ArrowRight");
  assert.deepEqual(selected, ["v/icon-1"]);
  assert.equal(document.activeElement.dataset.icon, "v/icon-1");
  await render(SECTIONS);
  assert.deepEqual(stops(), ["all:v/icon-1"]);
  assert.equal(
    tiles().filter((t) => t.getAttribute("aria-selected") === "true").length,
    1,
  );
  await key("End");
  assert.equal(document.activeElement.dataset.icon, "v/icon-3");
  await key("ArrowRight");
  assert.equal(
    document.activeElement.dataset.icon,
    "v/icon-3",
    "stays at the end",
  );
  await key("Home");
  assert.equal(document.activeElement.dataset.icon, "v/icon-2");
  await key("ArrowLeft");
  assert.equal(
    document.activeElement.dataset.icon,
    "v/icon-2",
    "stays at the start",
  );
  await key("Enter");
  assert.deepEqual(activated, ["v/icon-2"]);
});

test("a click chooses, a double-click uses", async () => {
  selected.length = 0;
  activated.length = 0;
  await render(SECTIONS);
  const third = tiles().find((t) => t.dataset.icon === "v/icon-3");
  await act(async () => {
    third.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  assert.deepEqual(selected, ["v/icon-3"]);
  await act(async () => {
    third.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
  });
  assert.deepEqual(activated, ["v/icon-3"]);
});

test("a section draws at most its limit and says how many it holds", async () => {
  const many = Array.from({ length: ICON_GRID_LIMIT + 5 }, (_, n) => entry(n));
  await render([{ id: "all", label: "Icons", entries: many }]);
  assert.equal(tiles().length, ICON_GRID_LIMIT);
  assert.match(
    host.textContent,
    new RegExp(`Showing ${ICON_GRID_LIMIT} of ${ICON_GRID_LIMIT + 5}`),
  );
  await render([{ id: "recent", label: "Recent", entries: [] }]);
  assert.equal(
    host.querySelectorAll("[data-icon-section]").length,
    0,
    "an empty section is not drawn",
  );
});

test("DG-516: the search modal's grid names each tile by its label, and a click uses it", async () => {
  selected.length = 0;
  activated.length = 0;
  chosen = null;
  const draw = () =>
    act(async () => {
      tree.render(
        h(IconGrid, {
          label: "Icons",
          sections: SECTIONS,
          selected: chosen,
          onSelect: (e) => {
            selected.push(e.name);
            chosen = e.name;
          },
          onActivate: (e) => activated.push(e.name),
          named: true,
          activateOnClick: true,
        }),
      );
    });
  await draw();
  // Each tile's accessible name is its label alone.
  assert.deepEqual(
    tiles().map((tile) => tile.getAttribute("aria-label")),
    ["Icon 2", "Icon 1", "Icon 2", "Icon 3"],
  );
  // The keys still move along the tiles and Enter uses the one the selection is on.
  tiles()[0].focus();
  await key("ArrowRight");
  await draw();
  assert.equal(document.activeElement.dataset.icon, "v/icon-1");
  assert.equal(document.activeElement.getAttribute("aria-label"), "Icon 1");
  await key("Enter");
  assert.deepEqual(activated, ["v/icon-1"]);
  // A click uses the tile at once (a row click in the modal chooses it); no double-click.
  const third = tiles().find((t) => t.dataset.icon === "v/icon-3");
  await act(async () => {
    third.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  assert.deepEqual(activated, ["v/icon-1", "v/icon-3"]);
  assert.deepEqual(selected, ["v/icon-1"], "the click chose nothing more");
  await act(async () => {
    third.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
  });
  assert.deepEqual(activated, ["v/icon-1", "v/icon-3"]);
});

test("without `named`, a tile carries no name of its own", async () => {
  await render(SECTIONS);
  assert.ok(tiles().every((tile) => !tile.hasAttribute("aria-label")));
});
