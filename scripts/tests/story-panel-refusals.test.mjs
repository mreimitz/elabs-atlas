/**
 * Design polish 2026-11-07 (story panel): a refused edit in a panel form is one destructive
 * Alert (role "alert"), a long panel title is cut to one line with the full title in a tooltip,
 * and the layout picker lists generated names. Mounted in a DOM; no browser, no server.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
// Node has its own Event classes; the dialogs dispatch theirs on jsdom nodes.
for (const name of ["Event", "CustomEvent", "KeyboardEvent", "FocusEvent"])
  globalThis[name] = window[name];
globalThis.localStorage = window.localStorage;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.CSS = { escape: (value) => value, supports: () => false };
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
// The compare's code view asks for it once its slides load; jsdom has no editing commands.
window.document.queryCommandSupported ??= () => false;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const server = await ssrTestServer(root, {
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
      load: (id) => (id === "\0no-css" ? "export default {}" : null),
    },
  ],
});
after(() => server.close());
const ui = await server.ssrLoadModule(
  `${root}scripts/tests/helpers/story-panel-refusals-entry.ts`,
);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  act(() => reactRoot.render(h(TooltipProvider, null, element)));
  return {
    host,
    unmount() {
      act(() => reactRoot.unmount());
      host.remove();
    },
  };
}

const SLIDE =
  "--- {#s-a layout=freeform}\n:::box{#b-1 x=5 y w=20 h=20}\nBody\n:::\n";

test("a refused fix in the Validation tab is one destructive Alert under its entry", () => {
  const refusal = {
    reason: "no-change",
    message: "The fix changes nothing here.",
  };
  const { host, unmount } = mount(
    h(ui.ValidationTab, {
      source: SLIDE,
      manifest: null,
      slideId: "s-a",
      selection: null,
      editable: true,
      onSourceEdit() {},
      onSelectionChange() {},
      diagnostics: [
        {
          code: "L-003",
          severity: "warn",
          message: "A region is gone.",
          slideId: "s-a",
          fix: { label: "Fix it", apply: () => ({ refusal }) },
        },
      ],
    }),
  );
  try {
    act(() => host.querySelector('[data-slot="validation-fix"]').click());
    const alert = host.querySelector('[data-slot="validation-refusal"]');
    assert.ok(alert, "the refusal is shown");
    assert.equal(alert.getAttribute("role"), "alert");
    assert.match(alert.className, /destructive/);
    assert.equal(alert.textContent, refusal.message);
    assert.equal(host.querySelectorAll('[role="status"]').length, 0);
  } finally {
    unmount();
  }
});

test("a refused geometry edit is one destructive Alert, with no second announcement", () => {
  // The box's y is a bare attribute with no value: the field reads, and writing y is refused by the source editor.
  const source =
    "--- {#s-a layout=freeform}\n:::box{#b-1 x=5 y w=20 h=20}\nBody\n:::\n";
  const edits = [];
  const { host, unmount } = mount(
    h(ui.GeometryFields, {
      source,
      slideId: "s-a",
      manifest: {},
      selection: { slideId: "s-a", kind: "box", nodeId: "b-1" },
      editable: true,
      onSourceEdit: (text) => edits.push(text),
    }),
  );
  try {
    const input = host.querySelector('[data-geometry-field="y"]');
    assert.ok(input, "the Y field");
    const set = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    act(() => {
      set.call(input, "12");
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    act(() => {
      input.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    assert.deepEqual(edits, [], "a refused edit writes nothing");
    const alert = host.querySelector('[data-slot="story-geometry-refusal"]');
    assert.ok(alert, "the refusal is shown");
    assert.equal(alert.getAttribute("role"), "alert");
    assert.match(alert.className, /destructive/);
    assert.equal(host.querySelectorAll('[role="status"]').length, 0);
  } finally {
    unmount();
  }
});

test("a box diagnostic sits in the destructive Alert, in plain words with no code", () => {
  const { host, unmount } = mount(
    h(ui.SlideTabSections, {
      source: SLIDE,
      slideId: "s-a",
      manifest: {},
      selection: { slideId: "s-a", kind: "box", nodeId: "b-1" },
      editable: true,
      onSourceEdit() {},
      onSelectionChange() {},
      diagnostics: [
        {
          code: "L-005",
          severity: "error",
          message: "Y of box b-1 needs a number from 0 to 100.",
          slideId: "s-a",
          element: "b-1",
        },
      ],
    }),
  );
  try {
    const alert = host.querySelector('[data-slot="story-slide-tab-error"]');
    assert.ok(alert, "the diagnostic is inside an Alert");
    assert.equal(alert.getAttribute("role"), "alert");
    assert.match(alert.className, /destructive/);
    assert.match(
      alert.textContent,
      /A box's position or size is missing or out of range\./,
    );
    assert.doesNotMatch(host.textContent, /L-005|needs a number/);
    assert.ok(
      host.querySelector('[data-slot="story-slide-tab-show-source"]'),
      "Show in Source is offered",
    );
  } finally {
    unmount();
  }
});

test("one bare y on a box gives exactly one Alert once its refusal shows, in capitalised words", () => {
  const edits = [];
  const { host, unmount } = mount(
    h(ui.SlideTabSections, {
      source: SLIDE,
      slideId: "s-a",
      manifest: {},
      selection: { slideId: "s-a", kind: "box", nodeId: "b-1" },
      editable: true,
      onSourceEdit: (text) => edits.push(text),
      onSelectionChange() {},
      diagnostics: [
        {
          code: "L-005",
          severity: "error",
          message: "Y of box b-1 needs a number from 0 to 100.",
          slideId: "s-a",
          element: "b-1",
        },
      ],
    }),
  );
  try {
    assert.equal(host.querySelectorAll('[role="alert"]').length, 1);
    const input = host.querySelector('[data-geometry-field="y"]');
    const set = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    act(() => {
      set.call(input, "12");
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    act(() => {
      input.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    assert.deepEqual(edits, []);
    const alerts = [...host.querySelectorAll('[role="alert"]')];
    assert.equal(alerts.length, 1, "one problem, one Alert");
    assert.equal(alerts[0].textContent, "Y of box b-1 has no value.");
  } finally {
    unmount();
  }
});

test("a long panel title is one truncated line with the full title as its tooltip label", () => {
  const title =
    "A very long slide title that cannot fit the fixed height of the panel header";
  const { host, unmount } = mount(h(ui.PanelTitle, { title }));
  try {
    const span = host.querySelector('[data-slot="panel-title"]');
    assert.ok(span);
    assert.match(span.className, /\btruncate\b/);
    assert.match(span.className, /\bmin-w-0\b/);
    assert.equal(span.getAttribute("aria-label"), title);
    assert.equal(span.textContent, title);
  } finally {
    unmount();
  }
});

test("layout names are generated from the id", () => {
  assert.equal(
    ui.layoutDisplayName("title-content-light"),
    "Title content light",
  );
  assert.equal(ui.layoutDisplayName("title-2-content"), "Title 2 content");
  assert.equal(ui.layoutDisplayName("appendix"), "Appendix");
  assert.equal(ui.layoutDisplayName("two_col--wide"), "Two col wide");
  assert.equal(ui.layoutDisplayName(""), "");
});
