/**
 * DG-665: on a phone the Details and the Comments panel cover the page, its block and story panels
 * included. Opening one of those two closes what covers it; docked on a wider screen it does not,
 * and Details opened afterwards stays open over the panel. A slide's own "All settings" does the
 * same on a phone when the story panel is already open underneath. Mounted in a DOM; no browser.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/phone-panels.test.mjs
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const window = installEditorDom({ url: "http://localhost/" });
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.FocusEvent = window.FocusEvent;
globalThis.localStorage = window.localStorage;
globalThis.CSS = { escape: (value) => value, supports: () => false };
globalThis.ResizeObserver = window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.matchMedia = window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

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
after(async () => {
  await server.close();
  delete globalThis.localStorage;
  window.close();
});
const load = (path) => server.ssrLoadModule(`${root}${path}`);
const { StoryPanel } = await load("src/story-editor/story-panel.tsx");
const { storyEditorActions, storyEditorStore } = await load(
  "src/story-editor/store.ts",
);
const { SlidesPane } = await load("src/story-editor/slides-pane.tsx");
const { parseTemplate } = await load("server/managed/story-template.mjs");
const { BlockPanel } = await load("src/document-editor/block-panel.tsx");
const host = await load("src/document-editor/block-host.ts");
const engine = await load("src/document-editor/engine/create-editor.ts");
const { detailsPanelActions, detailsPanelStore } = await load(
  "src/managed/details-store.ts",
);
const { comments } = await load("src/comments/store.ts");
const { default: contract } =
  await import("../../tests/fixtures/presentation-contract/corporate.mjs");
const { $prose } = await import("@milkdown/kit/utils");
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TooltipProvider } = await import("@elabs-ai/components-ui");
const source = readFileSync(
  `${root}tests/fixtures/stories-rework/base.md`,
  "utf8",
);

/** How often closing Details handed focus back to the menu it was opened from. */
let handedBack = 0;
const openDetails = () =>
  detailsPanelActions.open("doc-1", "details", {
    onClosed: () => (handedBack += 1),
  });
const detailsOpen = () => detailsPanelStore.get().documentId !== null;
const commentsOpen = () => comments.store.get().panelOpen;

beforeEach(() => {
  handedBack = 0;
  openDetails();
  comments.openPanel();
});

function mount(element) {
  const el = document.createElement("div");
  document.body.append(el);
  const reactRoot = createRoot(el);
  const render = (next) =>
    act(() => reactRoot.render(h(TooltipProvider, null, next)));
  render(element);
  return {
    el,
    render,
    unmount() {
      act(() => reactRoot.unmount());
      el.remove();
    },
  };
}

const PATH = "phone-panels.md";
function mountStory(overlay) {
  storyEditorActions.setPanelOpen(PATH, false);
  const page = mount(
    h(StoryPanel, {
      path: PATH,
      title: "Slide",
      layout: "title-content",
      contract,
      diagnostics: [],
      overlay,
      source,
      slideId: "s-value",
      manifest: null,
      canvas: null,
      scale: 1,
      selection: null,
      editable: true,
      onSourceEdit() {},
      onSelectionChange() {},
    }),
  );
  return {
    isOpen: () =>
      page.el.querySelector('[data-slot="story-panel"]').dataset.state ===
      "open",
    open: () => act(() => storyEditorActions.setPanelOpen(PATH, true)),
    done: page.unmount,
  };
}

async function mountBlock(overlay) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  const handle = await engine.createAtlasEditor({
    root: el,
    defaultValue: ':::callout{title="One"}\nText.\n:::\n',
    plugins: [$prose(() => host.blockHostPlugin())],
  });
  const view = handle.view();
  let pos = null;
  view.state.doc.descendants((node, at) => {
    if (node.attrs.name === "callout") pos ??= at;
  });
  assert.notEqual(pos, null, "the callout block");
  const draw = () =>
    h(BlockPanel, {
      view,
      state: view.state,
      keys: () => ["title"],
      overlay,
    });
  const page = mount(draw());
  return {
    isOpen: () =>
      page.el.querySelector('[data-slot="block-panel"]').dataset.state ===
      "open",
    open() {
      view.dispatch(host.setPanelBlock(view.state, pos));
      page.render(draw());
    },
    async done() {
      page.unmount();
      await handle.destroy();
    },
  };
}

/** Opens the panel `mountPanel` draws and reads what is open beside it. */
async function opening(mountPanel, overlay) {
  const panel = await mountPanel(overlay);
  try {
    assert.equal(panel.isOpen(), false);
    assert.deepEqual([detailsOpen(), commentsOpen()], [true, true]);
    panel.open();
    assert.equal(panel.isOpen(), true);
    const after = [detailsOpen(), commentsOpen()];
    // Details opened last is the panel asked for: it stays.
    act(openDetails);
    assert.equal(detailsOpen(), true);
    assert.equal(panel.isOpen(), true);
    return after;
  } finally {
    await panel.done();
  }
}

test("the story panel opened on a phone closes the Details and Comments panels that cover it", async () => {
  assert.deepEqual(await opening(mountStory, true), [false, false]);
  assert.equal(handedBack, 0, "focus stays with the story panel");
});

test("the block panel opened on a phone closes the Details and Comments panels that cover it", async () => {
  assert.deepEqual(await opening(mountBlock, true), [false, false]);
  assert.equal(handedBack, 0, "focus stays with the block panel");
});

test("docked on a wider screen, the story and the block panel close nothing", async () => {
  assert.deepEqual(await opening(mountStory, false), [true, true]);
  openDetails();
  comments.openPanel();
  assert.deepEqual(await opening(mountBlock, false), [true, true]);
});

const { manifest } = parseTemplate(
  readFileSync(
    `${root}tests/fixtures/design/corporate.story-template.yaml`,
    "utf8",
  ),
);
const template = {
  reference: { template: "corporate", version: null },
  manifest,
  contract,
};
const SLIDES_PATH = "phone-panels-slides.md";
const EMBED_SOURCE = `${source}
--- {#s-embed layout=title-content}
# Embedded

::diagram{#e-one ref="ws/00000000-0000-4000-8000-000000000001"}
`;

const click = (element) => act(async () => element.click());
const panelTab = () =>
  storyEditorStore.get().stories[SLIDES_PATH]?.panelTab ?? null;

/**
 * The slides of a story with its panel already open on another tab, Details and Comments open
 * over it; then "All settings" of a selected embed. Reads what is open afterwards.
 */
async function allSettings(phone) {
  storyEditorActions.present(SLIDES_PATH, { slideId: "s-embed", index: 0 });
  storyEditorActions.setPanelOpen(SLIDES_PATH, true);
  const page = mount(
    h(SlidesPane, {
      path: SLIDES_PATH,
      source: EMBED_SOURCE,
      onSourceEdit() {},
      template,
      editable: true,
      phone,
    }),
  );
  try {
    const panel = () => page.el.querySelector('[data-slot="story-panel"]');
    const embed = page.el.querySelector('[data-embed-target="e-one"]');
    assert.ok(embed, "the embed's target on the slide");
    await click(embed);
    act(() => storyEditorActions.setPanelTab(SLIDES_PATH, "notes"));
    const settings = document.body.querySelector(
      'button[data-tool="embed-settings"]',
    );
    assert.ok(settings, "All settings in the embed's bubble");
    assert.equal(panel().dataset.state, "open");
    assert.equal(panelTab(), "notes");
    assert.deepEqual([detailsOpen(), commentsOpen()], [true, true]);
    await click(settings);
    assert.equal(panel().dataset.state, "open");
    assert.equal(panelTab(), "slide");
    return [detailsOpen(), commentsOpen()];
  } finally {
    page.unmount();
  }
}

test("a slide's All settings on a phone closes what covers the story panel that is already open", async () => {
  assert.deepEqual(await allSettings(true), [false, false]);
  assert.equal(handedBack, 0, "focus stays with the story panel");
});

test("on a wider screen, a slide's All settings closes nothing (unchanged behaviour)", async () => {
  assert.deepEqual(await allSettings(false), [true, true]);
  assert.equal(handedBack, 0);
});
