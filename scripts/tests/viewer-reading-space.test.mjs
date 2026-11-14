import assert from "node:assert/strict";
import { test, after } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { chromeFit, frameViewport } = await load("chrome/fit-padding.ts");
const { storyOverlays } = await load("story/story-overlays.ts");
const { overlayInsets, storyFrameViewport } = await load("story/frame-math.ts");
const { resolveProcessStory } = await load("story/process-story.ts");
const { resolveSequenceStory } = await load("story/sequence-story.ts");
const limits = { minZoom: 0.05, maxZoom: 1.25 };
const overlaps = (a, b) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;
const projected = (rect, v) => ({
  x: rect.x * v.zoom + v.x,
  y: rect.y * v.zoom + v.y,
  width: rect.width * v.zoom,
  height: rect.height * v.zoom,
});

for (const [width, height, docWidth, docHeight] of [
  [1024, 768, 420, 660],
  [390, 740, 358, 333],
  [900, 900, 643, 405],
]) {
  test(`Fit and story reserve the complete documentation panel at ${width}px`, () => {
    const documentation = { x: 16, y: 16, width: docWidth, height: docHeight };
    const panel = {
      dataset: { slot: "diagram-title", mode: "documentation" },
      classList: { contains: (name) => ["top", "left"].includes(name) },
      children: [],
      parentElement: null,
      getBoundingClientRect: () => ({
        left: 16,
        top: 16,
        width: docWidth,
        height: docHeight,
      }),
    };
    const pane = {
      getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
      querySelectorAll: () => [panel],
      closest: () => null,
    };
    const rect = { x: 0, y: 0, width: 300, height: 260 };
    const node = {
      id: "root",
      type: "arch/service",
      position: { x: 0, y: 0 },
      width: rect.width,
      height: rect.height,
      data: {},
    };
    const fit = frameViewport(
      chromeFit(pane, [node], limits),
      width,
      height,
      limits,
    );
    assert.ok(
      !overlaps(projected(rect, fit), documentation),
      "Fit keeps the node out of the prose",
    );
    assert.deepEqual(storyOverlays(pane), [documentation]);
    const viewport = storyFrameViewport(
      [rect],
      { width, height },
      overlayInsets({ width, height }, storyOverlays(pane)),
      limits,
    );
    assert.ok(
      !overlaps(projected(rect, viewport), documentation),
      "story keeps its target out of the prose",
    );
  });
}

test("readability fallback still fits the selected target beside documentation", () => {
  const pane = { width: 1024, height: 768 };
  const doc = { x: 16, y: 16, width: 420, height: 680 };
  const focus = { x: 0, y: 0, width: 1400, height: 900 };
  const viewport = storyFrameViewport(
    [{ ...focus, width: 5000 }],
    pane,
    overlayInsets(pane, [doc]),
    limits,
    32,
    { readableZoom: 0.5, focus: [focus] },
  );
  assert.ok(!overlaps(projected(focus, viewport), doc));
});

const authored = {
  story: {
    steps: [
      { title: "Review", targets: ["a", "b"], callouts: [], duration: 8 },
    ],
  },
};
test("process selection lights only connections wholly within its targets and preserves lane context", () => {
  const spec = {
    nodes: [
      { id: "sales", type: "proc/lane", data: { title: "Sales" } },
      { id: "ops", type: "proc/lane", data: { title: "Operations" } },
      ...["a", "b", "c"].map((id) => ({
        id,
        type: "proc/step",
        data: { title: id, lane: id === "a" ? "sales" : "ops" },
      })),
    ],
    edges: [
      {
        id: "ab",
        type: "proc/next",
        source: "a",
        target: "b",
        data: { order: 0 },
      },
      {
        id: "bc",
        type: "proc/next",
        source: "b",
        target: "c",
        data: { order: 1 },
      },
    ],
  };
  const original = JSON.stringify({ authored, spec });
  const [step] = resolveProcessStory(authored, spec).steps;
  assert.deepEqual(step.edgeIds, ["ab"]);
  assert.deepEqual(step.nodeIds, ["a", "b"]);
  assert.deepEqual(step.context, [
    { label: "Lanes", items: ["Sales", "Operations"] },
  ]);
  assert.equal(
    JSON.stringify({ authored, spec }),
    original,
    "derived presentation does not mutate YAML model",
  );
});

test("sequence story retains participant headings in authored column order", () => {
  const spec = {
    nodes: ["a", "b", "c"].map((id) => ({
      id,
      type: "seq/participant",
      data: { title: `Participant ${id}` },
    })),
    edges: [],
  };
  const reversed = {
    story: { steps: [{ ...authored.story.steps[0], targets: ["b", "a"] }] },
  };
  const [step] = resolveSequenceStory(reversed, spec).steps;
  assert.deepEqual(step.context, [
    { label: "Participants", items: ["Participant a", "Participant b"] },
  ]);
});

test("story camera reserves the detached caption and expanded legend above fixed controls", () => {
  const makeElement = (slot, rect) => ({
    dataset: { slot },
    parentElement: null,
    getBoundingClientRect: () => rect,
  });
  const player = makeElement("step-player", {
    left: 400,
    top: 844,
    width: 400,
    height: 40,
  });
  // The open legend is one panel: its header row and rows grow up from the control row.
  const legend = makeElement("diagram-legend", {
    left: 16,
    top: 620,
    width: 280,
    height: 264,
  });
  const bar = makeElement("story-bar", {
    left: 400,
    top: 844,
    width: 400,
    height: 40,
  });
  const reading = makeElement("story-reading-panel", {
    left: 344,
    top: 650,
    width: 512,
    height: 186,
  });
  const chrome = {
    querySelectorAll: (selector) =>
      selector.includes("story-reading-panel")
        ? [bar, reading]
        : [player, legend],
  };
  const pane = {
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 1200,
      height: 900,
    }),
    querySelectorAll: () => [],
    closest: (selector) =>
      selector === "[data-lens-pane]"
        ? { dataset: { lensPane: "technical" } }
        : { querySelector: () => chrome },
  };
  assert.deepEqual(storyOverlays(pane), [
    { x: 16, y: 620, width: 280, height: 264 },
    { x: 400, y: 844, width: 400, height: 40 },
    { x: 344, y: 650, width: 512, height: 186 },
  ]);
});
