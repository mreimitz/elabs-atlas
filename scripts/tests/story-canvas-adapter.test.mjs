/**
 * DG-290 scope 1, 6 and criterion 9 for the diagram and illustration scene adapters
 * (src/story-player/adapters/), in Node:
 *
 * - the two fixtures compile to walkthrough steps with authored ids (the beats and beat ids);
 * - every read of the manifest's per-scene capability goes through the shared `showableScene`
 *   (fail-closed: no `show`, no list, or no document and revision is not shown), and a scene the
 *   reader may not see gets the one placeholder card, which leaks no title;
 * - both adapters declare their entry in the one capability list (`SCENE_CAPABILITIES`);
 * - every adapter returns a static fallback and an accessible description (criterion 9; the
 *   DG-226 handout renders them later);
 * - the capture shape the runtime hands back on Return is validated;
 * - the walkthrough store's hosted mode (RS-26 study 5): while a story scene hosts the canvas, a
 *   step change writes no `&step` and a first bind reads none from the URL; without a host both
 *   work as before (the DG-31 / DG-18 compatibility half).
 *
 * The pane, beats, camera, keys and screenshots are proved in the browser:
 * scripts/tests/story-canvas-browser.mjs.
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-canvas-adapter.test.mjs
 */
import assert from "node:assert/strict";
import { test, afterEach } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import {
  CANVAS_SCENE_IDS,
  canvasSceneManifest,
} from "../../tests/fixtures/story-player/canvas-scenes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});

// Vite's module runner cannot transform a stylesheet: a `.css` import loads as an empty module.
const noCss = {
  name: "story-canvas-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-canvas-css" : null),
  load: (id) => (id === "\0story-canvas-css" ? "export default '';" : null),
};
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [noCss],
    })
  ).module;

const canvas = await load("src/story-player/adapters/canvas-scene.tsx");
const { createDiagramAdapter } = await load(
  "src/story-player/adapters/diagram.tsx",
);
const { createIllustrationAdapter } = await load(
  "src/story-player/adapters/illustration.tsx",
);
const { compileText } = await load("src/state/compile-text.ts");
const { UNAVAILABLE_TITLE } = await load("src/story-player/navigation.ts");
const { SCENE_CAPABILITIES } = await load("src/story-player/adapter.ts");
const STORE_ENTRY = "tests/fixtures/story-player/story-store-entry.ts";
const { storyActions, storyStore, setManagedRoutes } = await load(STORE_ENTRY);
setManagedRoutes(true);

const manifest = canvasSceneManifest();
const sceneOf = (id) => manifest.scenes.find((s) => s.id === id);
const options = {
  load: async () => ({ source: "", path: "atlas:managed:x" }),
  providers: (children) => children,
};
const fixture = (file) => readFile(`${root}${file}`, "utf8");

test("the fixtures' walkthrough steps are the beats, with authored ids", async () => {
  const diagram = compileText(
    await fixture("tests/fixtures/stories/scene-walkthrough.yaml"),
  );
  assert.deepEqual(
    diagram.view.story.steps.map((s) => s.title),
    ["Two ways in", "The app path", "The assistant path", "One engine answers"],
  );
  assert.deepEqual(
    diagram.ast.story.steps.map((s) => s.id),
    ["st-ways", "st-app", "st-asst", "st-engine"],
  );
  const illustration = compileText(
    await fixture("tests/fixtures/story-player/scene-illustration.yaml"),
  );
  assert.deepEqual(
    illustration.issues.filter((i) => i.severity === "error"),
    [],
  );
  const steps = illustration.view.story.steps;
  assert.deepEqual(
    steps.map((s) => s.title),
    ["Ask", "Search", "Prompt", "Answer"],
  );
  assert.deepEqual(
    illustration.ast.story.steps.map((s) => s.id),
    ["st-ask", "st-search", "st-prompt", "st-answer"],
  );
  // DG-174: the whole figure is one node; each step lights it and names the parts it holds.
  for (const step of steps) {
    assert.equal(step.nodeIds.length, 1);
    assert.ok(Object.values(step.parts ?? {}).flat().length > 0, step.title);
  }
  assert.deepEqual(
    steps.map((s) => s.callouts.length),
    [0, 1, 0, 1],
  );
  // The manifest fixture repeats the counts and ids, as the DG-288 producer sends them.
  assert.equal(sceneOf(CANVAS_SCENE_IDS.diagram).beats, 4);
  assert.deepEqual(sceneOf(CANVAS_SCENE_IDS.illustration).beatIds, [
    "st-ask",
    "st-search",
    "st-prompt",
    "st-answer",
  ]);
});

test("the scene's capability is read in one place, and a missing list is not shown", () => {
  const base = sceneOf(CANVAS_SCENE_IDS.diagram);
  const live = (patch) =>
    canvas.isCanvasSceneAdapter(
      createDiagramAdapter({ ...base, ...patch }, options),
    );
  assert.equal(live({ capabilities: ["show", "open-in-atlas"] }), true);
  // Fail-closed, like every native adapter (`showableScene`): the producer always sends the list.
  assert.equal(live({ capabilities: undefined }), false);
  assert.equal(live({ capabilities: ["open-in-atlas"] }), false);
  assert.equal(live({ documentId: undefined }), false);
  assert.equal(live({ revisionId: "" }), false);
});

test("a scene the reader may not see is the placeholder, with no title", () => {
  for (const create of [createDiagramAdapter, createIllustrationAdapter]) {
    for (const id of [CANVAS_SCENE_IDS.fallbackOnly, CANVAS_SCENE_IDS.none]) {
      const scene = sceneOf(id);
      const adapter = create(scene, options);
      assert.deepEqual(Object.values(adapter.capabilities), [
        false,
        false,
        false,
        false,
        false,
      ]);
      assert.equal(canvas.isCanvasSceneAdapter(adapter), false);
      const container = document.createElement("section");
      adapter.render(container);
      // The one placeholder card every scene adapter shows (DG-290 scope 6).
      assert.ok(
        container.querySelector('[data-slot="story-stage-placeholder"]'),
        id,
      );
      const card = container.querySelector(".story-placeholder");
      assert.ok(card, id);
      assert.equal(
        card.querySelector(".story-placeholder-title").textContent,
        UNAVAILABLE_TITLE,
      );
      assert.ok(!container.textContent.includes(scene.title), id);
      assert.equal(
        container.querySelector(".story-placeholder-text")?.textContent ?? "",
        scene.fallback ?? "",
      );
      adapter.dispose();
      assert.equal(container.childElementCount, 0);
    }
  }
});

test("every canvas adapter has a static fallback and an accessible description", () => {
  for (const [create, id, kind] of [
    [createDiagramAdapter, CANVAS_SCENE_IDS.diagram, "diagram"],
    [createIllustrationAdapter, CANVAS_SCENE_IDS.illustration, "illustration"],
  ]) {
    const scene = sceneOf(id);
    const adapter = create(scene, options);
    assert.ok(canvas.isCanvasSceneAdapter(adapter));
    assert.equal(adapter.kind, kind);
    assert.deepEqual(adapter.capabilities, SCENE_CAPABILITIES[kind]);
    assert.equal(
      adapter.capabilities.native,
      true,
      "the canvas keeps its keys",
    );
    const fallback = adapter.staticFallback();
    assert.deepEqual(Object.keys(fallback), ["text"]);
    assert.equal(fallback.text, scene.fallback);
    const description = adapter.accessibleDescription();
    assert.ok(description.startsWith(`${scene.title}. `), description);
    assert.ok(description.includes(scene.explanation), description);
    // Without an authored fallback, the fallback is still text: title and description.
    const bare = create({ ...scene, fallback: undefined }, options);
    const derived = bare.staticFallback();
    assert.ok(derived.text.includes(scene.title), derived.text);
    assert.ok(derived.text.includes(scene.explanation), derived.text);
    // Two sentences: the title ends in a full stop before the explanation, never in two.
    assert.ok(
      derived.text.startsWith(`${scene.title}. ${scene.explanation}`),
      derived.text,
    );
    const stopped = create(
      { ...scene, title: `${scene.title}.`, fallback: undefined },
      options,
    ).staticFallback().text;
    assert.ok(
      stopped.startsWith(`${scene.title}. ${scene.explanation}`),
      stopped,
    );
    assert.ok(!stopped.includes(".."), stopped);
    // The description: one full stop after a title, none added after a title's own punctuation.
    for (const title of [`${scene.title}.`, `${scene.title}?`]) {
      const told = create({ ...scene, title }, options).accessibleDescription();
      assert.equal(told, `${title} ${scene.explanation}`, told);
    }
    assert.equal(
      bare.beats.count(),
      scene.beats,
      "before load: the manifest's count",
    );
    assert.equal(
      bare.caption(),
      null,
      "no caption before the drawing is bound",
    );
    assert.equal(bare.state(), "loading");
  }
});

test("captures are validated before a restore", () => {
  const { isCanvasSceneCapture, clampCanvasBeat } = canvas;
  assert.ok(
    isCanvasSceneCapture({
      kind: "canvas",
      scene: "sc-diagram",
      beat: 2,
      viewport: { x: 1, y: -2, zoom: 0.8 },
    }),
  );
  assert.ok(
    isCanvasSceneCapture({
      kind: "canvas",
      scene: "a",
      beat: 0,
      viewport: null,
    }),
  );
  for (const bad of [
    null,
    { kind: "slide", beat: 1 },
    { kind: "canvas", scene: "a", beat: 1.5, viewport: null },
    { kind: "canvas", scene: "a", beat: 1, viewport: { x: 0, y: 0 } },
    { kind: "canvas", beat: 1, viewport: null },
  ])
    assert.equal(isCanvasSceneCapture(bad), false, JSON.stringify(bad));
  assert.equal(clampCanvasBeat(7, 4), 3);
  assert.equal(clampCanvasBeat(-1, 4), 0);
  assert.equal(clampCanvasBeat(Number.NaN, 4), 0);
  assert.equal(clampCanvasBeat(3, 0), 0);
});

const story = {
  explicit: true,
  issues: [],
  steps: [0, 1, 2].map((index) => ({
    id: `story:${index}`,
    title: `Step ${index + 1}`,
    duration: 8,
    camera: "fit",
    nodeIds: ["a"],
    edgeIds: [],
    callouts: [],
    follow: [],
  })),
};
const PATH = "atlas:managed:0b6a3c2e-5d1f-4a8e-9c7b-2f4e6d8a1c30";
const OWN = "#m/doc/0b6a3c2e-5d1f-4a8e-9c7b-2f4e6d8a1c30";
let release = null;
let source = 0;
afterEach(() => {
  release?.();
  release = null;
  window.history.replaceState(null, "", "/");
});
test("without a host the walkthrough keeps its &step link (DG-31 unchanged)", async () => {
  // A fresh store (its own module graph), never hosted.
  window.history.replaceState(null, "", `/${OWN}&step=2`);
  const isolated = await load(STORE_ENTRY);
  isolated.setManagedRoutes(true);
  isolated.storyActions.bind(`s${++source}`, PATH, story);
  assert.equal(isolated.storyStore.get().index, 1, "the link's step opens");
  isolated.storyActions.go(2);
  assert.match(window.location.hash, /&step=3$/);
});

test("a hosted walkthrough neither reads nor writes &step", () => {
  window.history.replaceState(null, "", `/${OWN}&step=2`);
  release = storyActions.host();
  storyActions.bind(`s${++source}`, PATH, story);
  assert.equal(storyStore.get().index, null, "no step taken from the URL");
  storyActions.go(2);
  assert.equal(storyStore.get().index, 2);
  storyActions.end();
  assert.equal(window.location.hash, `${OWN}&step=2`, "the URL is untouched");
  release();
  release = null;
  storyActions.go(1);
  assert.match(window.location.hash, /&step=2$/, "released: written again");
});
