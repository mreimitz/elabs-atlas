// DG-365: the story panel's wiring: Show in Source reveals the problem's line (Validation and
// Slide tabs), and a layout with no place for the text offers a switch to one that has. Mounted
// in a DOM; no browser.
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
const read = (path) => readFileSync(`${root}${path}`, "utf8");
const { default: contract } =
  await import("../../tests/fixtures/presentation-contract/corporate.mjs");
const { setLayout } = await server.ssrLoadModule(
  `${root}src/story/slide-source-edit.ts`,
);
const model = await server.ssrLoadModule(
  `${root}src/story-editor/validation-model.ts`,
);
const { StoryPanel } = await server.ssrLoadModule(
  `${root}src/story-editor/story-panel.tsx`,
);
const { storyEditorActions } = await server.ssrLoadModule(
  `${root}src/story-editor/store.ts`,
);
const { editorModeStore } = await server.ssrLoadModule(
  `${root}src/document-editor/editor-mode-store.ts`,
);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TooltipProvider } = await import("@elabs-ai/components-ui");
const base = read("tests/fixtures/stories-rework/base.md");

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

const PATH = "story-panel-wiring.md";
function panel(source, slideId, layout, extra = {}) {
  const diagnostics = model.editorDiagnostics({ source, contract });
  return h(StoryPanel, {
    path: PATH,
    title: "Slide",
    layout,
    contract,
    diagnostics,
    overlay: false,
    source,
    slideId,
    manifest: null,
    canvas: null,
    scale: 1,
    selection: null,
    editable: true,
    onSourceEdit() {},
    onSelectionChange() {},
    ...extra,
  });
}

// Show in Source reveals the problem's line, then the view becomes Source.
test("Show in Source in the Validation tab and in the Slide tab reveals the problem's line and opens Source", () => {
  // s-value names a layout the design does not have (L-002): a problem with no fix.
  const source = base.replace(
    "--- {#s-value layout=title-content}",
    "--- {#s-value layout=nope}",
  );
  const l002 = model
    .editorDiagnostics({ source, contract })
    .find((d) => d.code === "L-002");
  assert.ok(l002 && l002.line, "the problem has a line");
  // The Slide tab lists the problems of the selected area: a text too long in the title.
  const onTitle = {
    code: "L-004",
    severity: "error",
    message: "Region title has 120 characters; the budget is 80.",
    slideId: "s-value",
    region: "title",
    line: 82,
  };
  for (const tab of ["validation", "slide"]) {
    const revealed = [];
    storyEditorActions.setView("slides");
    storyEditorActions.setPanelOpen(PATH, true);
    storyEditorActions.setPanelTab(PATH, tab);
    const { host, unmount } = mount(
      panel(source, "s-value", "nope", {
        onRevealLine: (line) => revealed.push(line),
        ...(tab === "slide"
          ? {
              diagnostics: [onTitle],
              selection: { slideId: "s-value", kind: "slot", nodeId: "title" },
            }
          : {}),
      }),
    );
    try {
      const button = host.querySelector(
        tab === "validation"
          ? '[data-slot="validation-show-source"]'
          : '[data-slot="story-slide-tab-show-source"]',
      );
      assert.ok(button, `${tab}: Show in Source is offered`);
      act(() => button.click());
      assert.deepEqual(revealed, [Number(button.dataset.line)]);
      assert.equal(
        revealed[0],
        tab === "slide" ? 82 : l002.line,
        `${tab}: the problem's line`,
      );
      assert.equal(editorModeStore.get().layout, "editor", `${tab}: Source`);
    } finally {
      unmount();
    }
  }
});

test("a layout with no place for the text offers to switch to a layout that has one, as a story operation", () => {
  // appendix holds a title only: the body has no place and nowhere to move to.
  const changed = setLayout(base, "s-security", "appendix", contract);
  assert.equal(changed.ok, true);
  const edits = [];
  storyEditorActions.setPanelOpen(PATH, true);
  storyEditorActions.setPanelTab(PATH, "slide");
  const { host, unmount } = mount(
    panel(changed.text, "s-security", "appendix", {
      onSourceEdit: (text) => edits.push(text),
    }),
  );
  try {
    assert.equal(
      host.querySelector('[data-slot="story-layout-remedy-move"]'),
      null,
      "no move remedy exists",
    );
    const button = host.querySelector(
      '[data-slot="story-layout-remedy-switch"]',
    );
    assert.ok(button, "a switch is offered");
    assert.match(button.textContent, /^Switch to the .+ layout$/);
    act(() => button.click());
    assert.equal(edits.length, 1);
    assert.match(edits[0], /--- \{#s-security layout=title-content\}/);
    assert.equal(edits[0], base);
  } finally {
    unmount();
  }
});
