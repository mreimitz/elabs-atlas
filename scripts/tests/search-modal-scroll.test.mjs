// DG-517 (RS-38 contract 4 section 9): ArrowDown and ArrowUp keep the selected row fully visible
// in the search window's list (nearest edge, no smooth scroll); the pointer's selection never
// scrolls it. jsdom has no layout, so the list reports a 200 px window onto 40 px rows and the
// rows report their place from the list's `scrollTop`. The window is the shipped `SearchModal`
// with the Recent list it opens with (no request).
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
for (const key of ["window", "document"]) globalThis[key] = window[key];
for (const key of [
  "HTMLElement",
  "Element",
  "Node",
  "Event",
  "CustomEvent",
  "FocusEvent",
  "PointerEvent",
  "KeyboardEvent",
  "MouseEvent",
  "SVGElement",
  "getComputedStyle",
  "localStorage",
  "customElements",
  "CSSStyleSheet",
  "DOMRect",
  "MutationObserver",
])
  globalThis[key] = window[key];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
globalThis.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
window.Element.prototype.scrollIntoView = function () {};
window.HTMLElement.prototype.hasPointerCapture = () => false;

const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/search-modal-scroll-entry.ts`,
    {
      server: { fs: { strict: false } },
    },
  )
).module;
const { act, createElement: h, createRoot } = ui;

const ROW = 40;
const HEADING = 32;
const WINDOW = 200;
const rect = (top, height) => ({
  x: 0,
  y: top,
  top,
  bottom: top + height,
  left: 0,
  right: 300,
  width: 300,
  height,
  toJSON() {},
});
const item = (n) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  kind: "doc",
  title: `Asset ${n}`,
  folderId: null,
  place: "Personal",
  lastAction: "opened",
  openedAt: Date.now() - n * 1000,
  unseen: false,
  unpublishedChanges: false,
  changedSinceVisit: false,
});

const host = document.createElement("div");
document.body.append(host);
const view = createRoot(host);
let list = null;

async function open() {
  ui.recentStore.set({
    status: "ready",
    stale: false,
    items: Array.from({ length: 12 }, (_, i) => item(i + 1)),
  });
  await act(async () =>
    view.render(
      h(
        ui.GateSessionProvider,
        { value: { capabilities: {}, subject: { id: "u" } } },
        h(ui.TooltipProvider, null, h(ui.SearchModal, { onOpenSettings() {} })),
      ),
    ),
  );
  await act(async () => ui.modeActions.setPaletteOpen(true));
  await act(async () => {});
  list = document.querySelector("[data-search-list]");
  assert.ok(list, "the list is drawn");
  list.scrollTop = 0;
  list.getBoundingClientRect = () => rect(0, WINDOW);
  // The list's layout: 4 px of top padding, then each group's 32 px heading and its 40 px rows.
  const options = [...list.querySelectorAll("[role=option]")];
  assert.ok(options.length > 5, `rows beyond the window: ${options.length}`);
  let y = 4;
  for (const group of list.querySelectorAll("[cmdk-group]")) {
    const heading = group.querySelector("[cmdk-group-heading]");
    const at = y;
    heading.getBoundingClientRect = () => rect(at - list.scrollTop, HEADING);
    y += HEADING;
    for (const row of group.querySelectorAll("[role=option]")) {
      const rowAt = y;
      row.getBoundingClientRect = () => rect(rowAt - list.scrollTop, ROW);
      y += ROW;
    }
  }
  return options;
}
const selectedRow = () =>
  list.querySelector("[role=option][aria-selected=true]");
const inView = (row) => {
  const box = row.getBoundingClientRect();
  return box.top >= 0 && box.bottom <= WINDOW;
};
const press = (key) =>
  act(async () => {
    document.activeElement.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      }),
    );
  });

after(() => act(async () => view.unmount()));

test("ArrowDown past the last visible row scrolls it into view; ArrowUp brings it back", async () => {
  const options = await open();
  assert.equal(selectedRow(), options[0], "the first row starts selected");
  for (let i = 1; i <= 8; i++) {
    await press("ArrowDown");
    assert.equal(selectedRow(), options[i], `row ${i} is selected`);
    assert.ok(inView(selectedRow()), `row ${i} is fully visible`);
  }
  assert.ok(list.scrollTop > 0, "the list scrolled");
  for (let i = 7; i >= 0; i--) {
    await press("ArrowUp");
    assert.ok(inView(selectedRow()), `row ${i} is fully visible going up`);
  }
  assert.equal(list.scrollTop, 0, "the first group's heading shows again");
  const heading = list.querySelector("[cmdk-group-heading]");
  assert.equal(heading.getBoundingClientRect().top, 4, "heading in view");
});

test("a row the pointer selects does not scroll the list", async () => {
  const options = await open();
  list.scrollTop = 0;
  const far = options[6];
  await act(async () => {
    far.dispatchEvent(
      new window.Event("pointermove", { bubbles: true, cancelable: true }),
    );
  });
  assert.equal(selectedRow(), far, "the pointer selected the row");
  assert.equal(list.scrollTop, 0, "hover leaves the scroll alone");
});
