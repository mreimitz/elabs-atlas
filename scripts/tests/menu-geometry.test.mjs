// DG-285 (RS-24 "Overlay, menu and focus grammar"): the design system's action menus take
// RS-24's geometry from one shared stylesheet: 240 px wide unless the labels need more, at most
// 320 px and 8 px clear of the window, rows at least 36 px; a menu its caller sized keeps that
// size. Real brand-ui menus are rendered open in JSDOM with `src/shell/menu-geometry.css` and
// the app stylesheet's import of it checked. It would fail if the rule were missing, if it no
// longer matched what the design system renders, or if it overrode a caller's own width.
// Rendered pixels and the 44 px touch rows are measured by the hosted walk.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM(
  "<!doctype html><html><head></head><body></body></html>",
  {
    pretendToBeVisual: true,
    url: "http://localhost/",
  },
);
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
for (const name of ["Event", "CustomEvent", "EventTarget"])
  globalThis[name] = window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;
window.ResizeObserver = NoResizeObserver;
window.HTMLElement.prototype.hasPointerCapture ??= () => false;
window.HTMLElement.prototype.scrollIntoView ??= () => {};
window.DOMRect ??= class {
  constructor(x = 0, y = 0, width = 0, height = 0) {
    Object.assign(this, { x, y, width, height, top: y, left: x });
  }
};

const css = readFileSync(`${root}src/shell/menu-geometry.css`, "utf8");
const style = document.createElement("style");
style.textContent = css;
document.head.append(style);

const m = (
  await runnerImport(`${root}scripts/tests/helpers/menu-geometry-entry.ts`, {
    server: { fs: { strict: false } },
  })
).module;
const { act, createElement: h } = m;

/** Render one open brand-ui dropdown whose content gets `className`, its rows `rowClass`. */
async function openMenu(className, rowClass) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = m.createRoot(host);
  await act(async () =>
    view.render(
      h(
        m.DropdownMenu,
        { open: true, modal: false },
        h(m.DropdownMenuTrigger, null, "Open"),
        h(
          m.DropdownMenuContent,
          { className },
          h(m.DropdownMenuItem, { className: rowClass }, "Rename…"),
          h(
            m.DropdownMenuCheckboxItem,
            { checked: true, className: rowClass },
            "Show grid",
          ),
        ),
      ),
    ),
  );
  const content = document.querySelector("[data-radix-menu-content]");
  assert.ok(content, "the menu is open");
  return {
    content,
    rows: [
      ...content.querySelectorAll(
        '[role="menuitem"], [role="menuitemcheckbox"]',
      ),
    ],
    async close() {
      await act(async () => view.unmount());
      host.remove();
    },
  };
}

test("the app stylesheet carries the menu geometry", () => {
  const app = readFileSync(`${root}src/index.css`, "utf8");
  assert.match(app, /@import "\.\/shell\/menu-geometry\.css";/);
});

test("a design-system menu is 240 to 320 px wide, 8 px clear of the window, rows 36 px", async () => {
  const menu = await openMenu(undefined);
  try {
    const box = window.getComputedStyle(menu.content);
    assert.equal(box.minWidth, "min(240px, calc(100vw - 16px))");
    assert.equal(box.maxWidth, "min(320px, calc(100vw - 16px))");
    assert.equal(menu.rows.length, 2, "an item and a checkbox item");
    for (const row of menu.rows)
      assert.equal(window.getComputedStyle(row).minHeight, "36px");
  } finally {
    await menu.close();
  }
});

test("a menu its caller sized keeps its own size", async () => {
  for (const own of [
    "w-[calc(100vw-2rem)]",
    "max-w-96",
    "min-w-56",
    "max-w-(--radix-dropdown-menu-content-available-width)",
  ]) {
    const menu = await openMenu(own);
    try {
      const box = window.getComputedStyle(menu.content);
      assert.notEqual(
        box.minWidth,
        "min(240px, calc(100vw - 16px))",
        `${own}: its minimum is the caller's`,
      );
      assert.notEqual(
        box.maxWidth,
        "min(320px, calc(100vw - 16px))",
        `${own}: its maximum is the caller's`,
      );
      for (const row of menu.rows)
        assert.equal(
          window.getComputedStyle(row).minHeight,
          "36px",
          `${own}: rows still 36 px`,
        );
    } finally {
      await menu.close();
    }
  }
});

// The DG-284 phone rows (tab switcher, Web section tree) set `min-h-11` (44 px) as a utility;
// the unlayered 36 px rule outranked it and drew them 36 px tall at 390 px (walk on 47633d0f).
test("a row its caller sized keeps its own height", async () => {
  const menu = await openMenu(undefined, "min-h-11 items-start");
  try {
    assert.equal(menu.rows.length, 2, "an item and a checkbox item");
    for (const row of menu.rows)
      assert.notEqual(
        window.getComputedStyle(row).minHeight,
        "36px",
        "its minimum is the caller's",
      );
  } finally {
    await menu.close();
  }
});
