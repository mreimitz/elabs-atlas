/**
 * DG-186's Escape contract in the fixed toolbar's More menu: Escape closes the topmost layer
 * only. With a group's submenu open, the first Escape closes that submenu and leaves More's
 * menu open; the second closes More's menu. Radix's submenu closes the whole menu on Escape, so
 * the second Escape fell to the page and left edit mode, or not, by how fast the menu unmounted
 * (the hosted walk's touch round, toolbarsWalk). Two quick Escapes, before the submenu has
 * gone, still close both menus.
 *
 * A real brand-ui DropdownMenu in jsdom; jsdom draws nothing, so the toolbar's measures are
 * answered here (three groups, room for one: two fold into More).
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
globalThis.CustomEvent = window.CustomEvent;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.CSS ??= { escape: (value) => String(value) };
class StillResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = window.ResizeObserver = StillResizeObserver;

// Each group draws 100 px wide; the row has 200 px: one group fits, the others fold.
Object.defineProperty(window.HTMLElement.prototype, "offsetWidth", {
  configurable: true,
  get() {
    return this.hasAttribute("data-toolbar-group") ? 100 : 0;
  },
});
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", {
  configurable: true,
  get() {
    return this.getAttribute("data-slot") === "atlas-toolbar" ? 200 : 0;
  },
});

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const { FixedToolbar } = (
  await runnerImport(`${root}/src/document-editor/toolbar/fixed-toolbar.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const mounted = [];
after(() => {
  for (const { reactRoot, host } of mounted) {
    act(() => reactRoot.unmount());
    host.remove();
  }
  window.close();
});

const Icon = () => null;
const group = (id, label) => ({
  id,
  label,
  tools: [
    {
      id: `${id}-tool`,
      label: `${label} tool`,
      icon: Icon,
      kind: "button",
      run() {},
    },
  ],
});

async function mountToolbar() {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  mounted.push({ reactRoot, host });
  await act(async () =>
    reactRoot.render(
      h(FixedToolbar, {
        groups: [
          group("text", "Text"),
          group("insert", "Insert"),
          group("lists", "Lists"),
        ],
        context: {},
        label: "Document",
      }),
    ),
  );
  await settle();
  const more = host.querySelector('[data-tool="more"]');
  assert.ok(more, "the narrow row folds groups into More");
  return more;
}

const key = (target, name) =>
  act(async () => {
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
      }),
    );
  });

const menus = () => [...document.querySelectorAll('[role="menu"]')];

/** Opens More and its Insert submenu; focus is left on Insert's row, as after a tap. */
async function openInsert() {
  const more = await mountToolbar();
  more.focus();
  await key(more, "Enter");
  await settle();
  const insert = [...document.querySelectorAll('[role="menuitem"]')].find(
    (item) => item.textContent === "Insert",
  );
  assert.ok(insert, "More's menu lists the folded Insert group");
  insert.focus();
  await key(insert, "ArrowRight");
  await settle();
  insert.focus();
  await settle();
  assert.equal(menus().length, 2, "More's menu and Insert's submenu are open");
  assert.equal(document.activeElement, insert);
  return insert;
}

test("More menu: the first Escape closes the open submenu only, the second More's menu", async () => {
  const insert = await openInsert();
  await key(document.activeElement, "Escape");
  await settle();
  assert.equal(
    menus().length,
    1,
    "Insert's submenu closed, More's menu stays open",
  );
  assert.equal(insert.getAttribute("data-state"), "closed");
  assert.ok(
    menus()[0].contains(document.activeElement),
    "focus stays in More's menu",
  );
  await key(document.activeElement, "Escape");
  await settle();
  assert.equal(menus().length, 0, "the second Escape closed More's menu");
});

test("More menu: two quick Escapes, before the submenu has gone, close both menus", async () => {
  await openInsert();
  const target = document.activeElement;
  // One act: React draws nothing between the two keys, so the submenu still hears the second.
  await act(async () => {
    for (let i = 0; i < 2; i++)
      target.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
  });
  await settle();
  assert.equal(menus().length, 0, "both menus closed");
});
