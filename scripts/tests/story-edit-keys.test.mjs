// DG-381: Edit, Slides as a slide editor. The keys that change scene (Page Down and Page Up
// always, Home and End, the arrows only while nothing is selected; a field or a control with
// arrows of its own keeps them), the story panel's resize edge (the sidebar sash's keys, from
// today's width to half the window, kept per browser) and the Notes field that fills the panel.
// Mounted in a DOM; the browser half is the story editor views browser test.
//
// Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-edit-keys.test.mjs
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
after(() => {
  delete globalThis.localStorage;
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
const load = (path) => server.ssrLoadModule(`${root}${path}`);
const read = (path) => readFileSync(`${root}${path}`, "utf8");
const { sceneKeyTarget } = await load("src/story-editor/scene-keys.ts");
const { createSceneWheel } = await load("src/story-editor/scene-wheel.ts");
const width = await load("src/story-editor/story-panel-width.ts");
const { StoryPanel } = await load("src/story-editor/story-panel.tsx");
const { storyEditorActions } = await load("src/story-editor/store.ts");
const { default: contract } =
  await import("../../tests/fixtures/presentation-contract/corporate.mjs");
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TooltipProvider } = await import("@elabs-ai/components-ui");
const base = read("tests/fixtures/stories-rework/base.md");

/** A key event as the window sees it, from `target`. */
const key = (k, target = document.body, extra = {}) => ({
  key: k,
  target,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  defaultPrevented: false,
  repeat: false,
  ...extra,
});

/** A small page: the slides with a box, a slot being edited and a slider; the panel with a tab, a field and an edge; a sidebar outside both. */
function page() {
  document.body.innerHTML = `
    <nav data-slot="sidebar"><button id="outside">Library</button></nav>
    <section data-slot="story-slides">
      <div id="stage" tabindex="0"><button id="box">Box</button>
        <div id="slot" contenteditable="true"><span id="in-slot">Title</span></div></div>
      <button id="next">Next slide</button>
      <span role="slider" id="slider" tabindex="0"></span>
      <div class="monaco-editor"><textarea id="monaco"></textarea></div>
    </section>
    <aside data-slot="story-panel">
      <div role="separator" id="edge" tabindex="0"></div>
      <div role="tablist"><button role="tab" id="tab">Notes</button></div>
      <textarea id="notes"></textarea>
      <input id="field" />
    </aside>`;
  return (id) => document.getElementById(id);
}

const FIVE = { position: 2, count: 5, selected: false };

/** The slide stage with a box and a slot in it, and a filmstrip beside it. */
function stagePage() {
  document.body.innerHTML = `
    <section data-slot="story-slides">
      <div data-slot="story-slide-stage" id="stage"><button id="box">Box</button>
        <div id="slot" contenteditable="true"><span id="in-slot">Title</span></div>
        <div class="monaco-editor"><textarea id="monaco"></textarea></div></div>
      <ol id="strip"><li><button id="thumb">1</button></li></ol>
    </section>`;
  return (id) => document.getElementById(id);
}

/** A wheel event as the stage sees it: `deltaY` pixels at `timeStamp` milliseconds. */
const wheel = (deltaY, timeStamp, target, extra = {}) => ({
  deltaX: 0,
  deltaY,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  defaultPrevented: false,
  timeStamp,
  target,
  ...extra,
});

/**
 * One trackpad swipe as macOS sends it: deltas that rise for about 100 ms, then an inertia tail
 * that decays over more than a second, one event every 16 ms (`sign` 1: down, -1: up).
 */
function swipe(start, sign = 1) {
  const deltas = [2, 6, 14, 30, 48, 60, 64];
  for (let d = 60; d >= 1; d = Math.floor(d * 0.93)) deltas.push(d);
  for (let i = 0; i < 40; i += 1) deltas.push(1);
  return deltas.map((d, i) => ({ delta: sign * d, at: start + i * 16 }));
}

/** Feeds `events` to `track` as a pane would: each position answered becomes the next state. */
function run(track, events, target, state = FIVE) {
  let position = state.position;
  let moves = 0;
  const answers = [];
  for (const { delta, at, extra } of events) {
    const to = track(wheel(delta, at, target, extra), { ...state, position });
    answers.push(to);
    if (to !== null && to !== position) {
      moves += 1;
      position = to;
    }
  }
  return { position, moves, answers };
}

test("Page Down and Page Up change scene always, also while a box is selected, and Home and End go to the ends", () => {
  const el = page();
  for (const from of [document.body, el("stage"), el("box"), el("next")]) {
    assert.equal(sceneKeyTarget(key("PageDown", from), FIVE), 3);
    assert.equal(sceneKeyTarget(key("PageUp", from), FIVE), 1);
    assert.equal(sceneKeyTarget(key("Home", from), FIVE), 0);
    assert.equal(sceneKeyTarget(key("End", from), FIVE), 4);
  }
  const selected = { ...FIVE, selected: true };
  assert.equal(sceneKeyTarget(key("PageDown", el("box")), selected), 3);
  assert.equal(sceneKeyTarget(key("PageUp", el("box")), selected), 1);
  // A control with arrows of its own still lets Page Down and Page Up through.
  for (const id of ["edge", "tab", "slider"]) {
    assert.equal(sceneKeyTarget(key("PageDown", el(id)), FIVE), 3, id);
    assert.equal(sceneKeyTarget(key("Home", el(id)), FIVE), null, id);
  }
  // At the ends the key is still the pane's (no page scroll) and moves nowhere.
  assert.equal(sceneKeyTarget(key("PageDown"), { ...FIVE, position: 4 }), 4);
  assert.equal(sceneKeyTarget(key("PageUp"), { ...FIVE, position: 0 }), 0);
});

test("the arrows change scene while nothing is selected, and leave a selected box its nudge", () => {
  const el = page();
  for (const [k, to] of [
    ["ArrowRight", 3],
    ["ArrowDown", 3],
    ["ArrowLeft", 1],
    ["ArrowUp", 1],
  ]) {
    assert.equal(sceneKeyTarget(key(k), FIVE), to, k);
    assert.equal(sceneKeyTarget(key(k, el("stage")), FIVE), to, k);
    assert.equal(
      sceneKeyTarget(key(k, el("stage")), { ...FIVE, selected: true }),
      null,
      `${k} with a box selected`,
    );
    for (const id of ["edge", "tab", "slider"])
      assert.equal(sceneKeyTarget(key(k, el(id)), FIVE), null, `${k} on ${id}`);
  }
});

test("typing in a slot, a text field or the source editor never changes scene", () => {
  const el = page();
  for (const id of ["slot", "in-slot", "notes", "field", "monaco"])
    for (const k of [
      "PageDown",
      "PageUp",
      "Home",
      "End",
      "ArrowRight",
      "ArrowLeft",
    ])
      assert.equal(sceneKeyTarget(key(k, el(id)), FIVE), null, `${k} in ${id}`);
});

test("a key outside the slides, with a modifier, already handled or held down changes no scene", () => {
  const el = page();
  assert.equal(sceneKeyTarget(key("PageDown", el("outside")), FIVE), null);
  for (const mod of ["altKey", "ctrlKey", "metaKey", "shiftKey"])
    assert.equal(
      sceneKeyTarget(key("ArrowRight", document.body, { [mod]: true }), FIVE),
      null,
      mod,
    );
  assert.equal(
    sceneKeyTarget(
      key("PageDown", document.body, { defaultPrevented: true }),
      FIVE,
    ),
    null,
  );
  assert.equal(sceneKeyTarget(key("a"), FIVE), null);
  assert.equal(sceneKeyTarget(key("Enter"), FIVE), null);
  // Held down: the first press moved; the repeats stay the pane's and move nowhere.
  assert.equal(
    sceneKeyTarget(key("PageDown", document.body, { repeat: true }), FIVE),
    2,
  );
  assert.equal(sceneKeyTarget(key("PageDown"), { ...FIVE, count: 0 }), null);
});

test("the story panel's width runs from today's 288 px to half the window and its keys move it 16 px", () => {
  assert.equal(width.STORY_PANEL_MIN_WIDTH, 288);
  assert.equal(width.storyPanelMaxWidth(1440), 720);
  assert.equal(width.storyPanelMaxWidth(500), 288, "never below its start");
  assert.equal(width.clampStoryPanelWidth(100, 720), 288);
  assert.equal(width.clampStoryPanelWidth(900, 720), 720);
  const at = { width: 400, max: 720 };
  assert.equal(width.storyPanelKey("ArrowLeft", at), 416, "Left widens");
  assert.equal(width.storyPanelKey("ArrowRight", at), 384, "Right narrows");
  assert.equal(width.storyPanelKey("Home", at), 288);
  assert.equal(width.storyPanelKey("End", at), 720);
  assert.equal(width.storyPanelKey("ArrowUp", at), null);
  assert.equal(width.storyPanelKey("Home", { width: 288, max: 720 }), null);
  assert.equal(
    width.storyPanelKey("ArrowLeft", { width: 720, max: 720 }),
    null,
  );
  // A drag follows the pointer: left widens.
  assert.equal(width.storyPanelDragWidth(300, -50, 720), 350);
  assert.equal(width.storyPanelDragWidth(300, 50, 720), 288);
});

test("the kept width is read back, and missing, invalid or refusing storage keeps the panel at its start", () => {
  localStorage.clear();
  assert.equal(width.readStoryPanelWidth(), null);
  width.saveStoryPanelWidth(432.4);
  assert.equal(localStorage.getItem(width.STORY_PANEL_WIDTH_KEY), "432");
  assert.equal(width.readStoryPanelWidth(), 432);
  for (const bad of ["wide", "100", "NaN", ""]) {
    localStorage.setItem(width.STORY_PANEL_WIDTH_KEY, bad);
    assert.equal(width.readStoryPanelWidth(), null, JSON.stringify(bad));
  }
  const real = globalThis.localStorage;
  globalThis.localStorage = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  try {
    assert.equal(width.readStoryPanelWidth(), null);
    assert.doesNotThrow(() => width.saveStoryPanelWidth(500));
  } finally {
    globalThis.localStorage = real;
    localStorage.clear();
  }
});

function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const render = (next) =>
    act(() => reactRoot.render(h(TooltipProvider, null, next)));
  render(element);
  return {
    host,
    render,
    unmount() {
      act(() => reactRoot.unmount());
      host.remove();
    },
  };
}

const PATH = "story-edit-keys.md";
function panel(slideId, extra = {}) {
  return h(StoryPanel, {
    path: PATH,
    title: "Slide",
    layout: "title-content",
    contract,
    diagnostics: [],
    overlay: false,
    source: base,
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

const panelWidth = (host) =>
  host
    .querySelector('[data-slot="inspector-panel"]')
    ?.style.getPropertyValue("--inspector-panel-width");

test("the docked story panel has a resize edge whose keys widen it and whose width survives a scene change and a remount", () => {
  document.body.innerHTML = "";
  localStorage.clear();
  window.innerWidth = 1440;
  storyEditorActions.setPanelOpen(PATH, true);
  storyEditorActions.setPanelTab(PATH, "notes");
  const first = mount(panel("s-value"));
  try {
    const edge = first.host.querySelector('[data-slot="story-panel-edge"]');
    assert.ok(edge, "the docked panel has its edge");
    assert.equal(edge.getAttribute("role"), "separator");
    assert.equal(edge.getAttribute("aria-orientation"), "vertical");
    assert.equal(edge.getAttribute("aria-label"), "Resize story panel");
    assert.equal(edge.tabIndex, 0);
    assert.equal(edge.getAttribute("aria-valuemin"), "288");
    assert.equal(edge.getAttribute("aria-valuemax"), "720");
    assert.equal(panelWidth(first.host), "288px", "today's width to start");
    const press = (k) =>
      act(() => {
        edge.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: k, bubbles: true }),
        );
      });
    press("ArrowLeft");
    press("ArrowLeft");
    assert.equal(panelWidth(first.host), "320px");
    assert.equal(edge.getAttribute("aria-valuenow"), "320");
    assert.equal(localStorage.getItem(width.STORY_PANEL_WIDTH_KEY), "320");
    press("End");
    assert.equal(panelWidth(first.host), "720px", "half the window");
    press("ArrowLeft");
    assert.equal(panelWidth(first.host), "720px", "never wider");
    press("ArrowRight");
    assert.equal(panelWidth(first.host), "704px");
    // Another scene: the same width.
    first.render(panel("s-security"));
    assert.equal(panelWidth(first.host), "704px", "a scene change keeps it");
  } finally {
    first.unmount();
  }
  // A reload reads it back.
  const second = mount(panel("s-value"));
  try {
    assert.equal(panelWidth(second.host), "704px", "a remount keeps it");
    const edge = second.host.querySelector('[data-slot="story-panel-edge"]');
    act(() => {
      edge.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Home", bubbles: true }),
      );
    });
    assert.equal(panelWidth(second.host), "288px", "Home: its narrowest");
  } finally {
    second.unmount();
    localStorage.clear();
  }
});

test("over the slides on a phone the panel has no edge and takes the whole width", () => {
  document.body.innerHTML = "";
  localStorage.setItem(width.STORY_PANEL_WIDTH_KEY, "500");
  storyEditorActions.setPanelOpen(PATH, true);
  const { host, unmount } = mount(panel("s-value", { overlay: true }));
  try {
    assert.equal(host.querySelector('[data-slot="story-panel-edge"]'), null);
    assert.equal(panelWidth(host), "100%");
  } finally {
    unmount();
    localStorage.clear();
  }
});

test("the Notes field fills the panel's height, on every scene, and is never sized by hand", () => {
  document.body.innerHTML = "";
  storyEditorActions.setPanelOpen(PATH, true);
  storyEditorActions.setPanelTab(PATH, "notes");
  const { host, render, unmount } = mount(panel("s-value"));
  try {
    for (const slideId of ["s-value", "s-security"]) {
      render(panel(slideId));
      const field = host.querySelector('[data-slot="story-notes-field"]');
      assert.ok(field, `${slideId}: the Notes field`);
      const classes = (el) => el.className.split(/\s+/);
      assert.ok(classes(field).includes("flex-1"), "the field grows");
      assert.ok(classes(field).includes("resize-none"), "no hand-dragged size");
      // Every box from the panel's body down to the field passes the height on.
      const chain = [
        host.querySelector('[data-slot="story-panel-body"]'),
        field.closest('[role="tabpanel"]'),
        host.querySelector('[data-slot="story-notes"]'),
      ];
      for (const box of chain) {
        assert.ok(box, `${slideId}: the box exists`);
        assert.ok(classes(box).includes("flex-col"), box.dataset.slot);
        assert.ok(classes(box).includes("min-h-0"), box.dataset.slot);
      }
    }
  } finally {
    unmount();
  }
});

test("the wheel over the stage: one mouse notch moves one scene, down the next and up the previous", () => {
  const el = stagePage();
  for (const target of [el("stage"), el("box")]) {
    const track = createSceneWheel();
    assert.equal(track(wheel(100, 1000, target), FIVE), 3);
    assert.equal(track(wheel(-100, 2000, target), FIVE), 1);
  }
  // Firefox counts a notch in lines (3 lines, 48 px), a page wheel in pages.
  assert.equal(
    createSceneWheel()(wheel(3, 10, el("stage"), { deltaMode: 1 }), FIVE),
    3,
  );
  assert.equal(
    createSceneWheel()(wheel(-1, 10, el("stage"), { deltaMode: 2 }), FIVE),
    1,
  );
  // A horizontal swipe counts on its own axis: right the next, left the previous.
  assert.equal(
    createSceneWheel()(wheel(0, 10, el("stage"), { deltaX: 40 }), FIVE),
    3,
  );
  assert.equal(
    createSceneWheel()(wheel(2, 10, el("stage"), { deltaX: -40 }), FIVE),
    1,
  );
});

test("one trackpad swipe with its inertia moves exactly one scene, and the whole tail stays the pane's", () => {
  const el = stagePage();
  const events = swipe(1000);
  assert.ok(
    events.at(-1).at - events[0].at > 1000,
    "the tail lasts over a second",
  );
  const down = run(createSceneWheel(), events, el("stage"));
  assert.equal(down.moves, 1);
  assert.equal(down.position, 3);
  // Every event of the gesture is handled (the page does not scroll), none moves again.
  assert.ok(down.answers.every((to) => to !== null));
  const up = run(createSceneWheel(), swipe(1000, -1), el("box"));
  assert.deepEqual([up.moves, up.position], [1, 1]);
});

test("a pause ends the gesture: two swipes move two scenes, two notches two", () => {
  const el = stagePage();
  const first = swipe(1000);
  const second = swipe(first.at(-1).at + 400);
  const result = run(createSceneWheel(), [...first, ...second], el("stage"));
  assert.deepEqual([result.moves, result.position], [2, 4]);
  const notches = run(
    createSceneWheel(),
    [
      { delta: 100, at: 0 },
      { delta: 100, at: 500 },
      { delta: -100, at: 1000 },
    ],
    el("stage"),
  );
  assert.deepEqual([notches.moves, notches.position], [3, 3]);
  // A touch below the threshold moves nothing but is still the pane's.
  assert.equal(createSceneWheel()(wheel(3, 10, el("stage")), FIVE), 2);
});

test("the wheel stays the browser's with Ctrl or Cmd, while a box is selected, over a field and outside the stage", () => {
  const el = stagePage();
  const track = createSceneWheel();
  assert.equal(
    track(wheel(100, 10, el("stage"), { ctrlKey: true }), FIVE),
    null,
  );
  assert.equal(
    track(wheel(100, 20, el("stage"), { metaKey: true }), FIVE),
    null,
  );
  assert.equal(
    track(wheel(100, 30, el("box")), { ...FIVE, selected: true }),
    null,
  );
  for (const id of ["slot", "in-slot", "monaco", "strip", "thumb"])
    assert.equal(createSceneWheel()(wheel(100, 10, el(id)), FIVE), null, id);
  assert.equal(createSceneWheel()(wheel(100, 10, document.body), FIVE), null);
  // Something inside the stage already used it (a live figure zooms with the wheel).
  assert.equal(
    createSceneWheel()(
      wheel(100, 10, el("stage"), { defaultPrevented: true }),
      FIVE,
    ),
    null,
  );
  // A pinch arrives as Ctrl and the wheel in the middle of a swipe: it zooms and moves nothing.
  const pinch = swipe(1000).map((e, i) =>
    i < 10 ? { ...e, extra: { ctrlKey: true } } : e,
  );
  const result = run(createSceneWheel(), pinch, el("stage"));
  assert.equal(result.moves, 1);
  assert.deepEqual(result.answers.slice(0, 10), Array(10).fill(null));
});

test("the wheel at the deck's ends is the pane's and moves nowhere", () => {
  const el = stagePage();
  assert.equal(
    createSceneWheel()(wheel(100, 10, el("stage")), { ...FIVE, position: 4 }),
    4,
  );
  assert.equal(
    createSceneWheel()(wheel(-100, 10, el("stage")), { ...FIVE, position: 0 }),
    0,
  );
  assert.equal(
    createSceneWheel()(wheel(100, 10, el("stage")), { ...FIVE, count: 0 }),
    null,
  );
});

test("the pane listens for the wheel on its stage, not passive, only while its keys are on", () => {
  const pane = read("src/story-editor/slides-pane.tsx");
  assert.match(pane, /ref=\{stageRef\}\s+data-slot="story-slide-stage"/);
  assert.match(
    pane,
    /stage\?\.addEventListener\("wheel", onWheel, \{ passive: false \}\)/,
  );
  assert.match(pane, /\}, \[keysOn, staged\]\);/);
});
