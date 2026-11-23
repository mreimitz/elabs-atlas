/**
 * DG-290a carry-over: `illustrationStoryChrome` (src/story/illustration-frame.ts), what a lit
 * illustration step draws beyond its parts' artwork and the step camera must also frame: one
 * callout pin per callout, stood above its visible target's box, and the step marker rows of the
 * lit parts, read back from the drawn canvas into flow coordinates. A step without parts frames
 * nothing extra. `illustrationCutMarkers`: the other parts' marker rows the step's frame would
 * slice at the stage's edge, so the camera frames them whole.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: M } = await runnerImport("virtual:illustration-story-chrome", {
  root,
  configFile: false,
  logLevel: "error",
  plugins: [
    {
      name: "illustration-story-chrome",
      resolveId: (id) =>
        id === "virtual:illustration-story-chrome"
          ? "\0illustration-story-chrome"
          : null,
      load: (id) =>
        id === "\0illustration-story-chrome"
          ? `export {illustrationStoryChrome, illustrationCutMarkers} from '${root}src/story/illustration-frame.ts'; export {CALLOUT_PIN_HALF_WIDTH, CALLOUT_PIN_HEIGHT} from '${root}src/story/sequence-story.ts';`
          : null,
    },
  ],
});
const {
  illustrationStoryChrome,
  illustrationCutMarkers,
  CALLOUT_PIN_HALF_WIDTH,
  CALLOUT_PIN_HEIGHT,
} = M;

// The function escapes ids for its selector; jsdom has no CSS.escape, and these ids need none.
globalThis.CSS ??= { escape: (value) => String(value) };

const nodes = [
  {
    id: "fig",
    type: "illustration/figure",
    position: { x: 0, y: 0 },
    data: {},
  },
  {
    id: "other",
    type: "illustration/figure",
    position: { x: 0, y: 0 },
    data: {},
  },
  {
    id: "gone",
    type: "illustration/figure",
    position: { x: 0, y: 0 },
    data: {},
    hidden: true,
  },
];
const boxes = {
  fig: { x: 10, y: 200, width: 300, height: 100 },
  other: { x: 600, y: 0, width: 100, height: 100 },
  gone: { x: 900, y: 900, width: 100, height: 100 },
};
const box = (id) => boxes[id];
/** Screen to flow: the canvas drawn at zoom 2 with no pan. */
const toFlow = ({ x, y }) => ({ x: x / 2, y: y / 2 });

/** A canvas holding marker rows: `[node, part, screen rect]`. */
function canvas(rows) {
  const { document } = new JSDOM("<div></div>").window;
  const host = document.querySelector("div");
  for (const [id, part, rect] of rows) {
    const node = document.createElement("div");
    node.className = "react-flow__node";
    node.dataset.id = id;
    const partEl = document.createElement("g");
    partEl.setAttribute("data-part", part);
    const row = document.createElement("div");
    row.dataset.slot = "illustration-story-markers";
    row.getBoundingClientRect = () => ({
      ...rect,
      width: rect.right - rect.left,
      height: rect.bottom - rect.top,
    });
    partEl.append(row);
    node.append(partEl);
    host.append(node);
  }
  return host;
}

const pin = (b, index) => ({
  x:
    b.x +
    b.width -
    2 * CALLOUT_PIN_HALF_WIDTH -
    4 -
    index * (2 * CALLOUT_PIN_HALF_WIDTH + 6),
  y: b.y - CALLOUT_PIN_HEIGHT,
  width: 2 * CALLOUT_PIN_HALF_WIDTH,
  height: CALLOUT_PIN_HEIGHT,
});

test("a step without lit parts frames no chrome, callouts or markers notwithstanding", () => {
  const drawn = canvas([
    ["fig", "base", { left: 100, top: 50, right: 140, bottom: 70 }],
  ]);
  const callouts = [{ at: "fig", letter: "A", text: "Here" }];
  assert.deepEqual(
    illustrationStoryChrome({ callouts }, nodes, box, drawn, toFlow),
    [],
  );
  assert.deepEqual(
    illustrationStoryChrome({ parts: {}, callouts }, nodes, box, drawn, toFlow),
    [],
  );
});

test("each callout stands a pin above its visible target, in callout order", () => {
  const rects = illustrationStoryChrome(
    {
      parts: { fig: ["base"] },
      callouts: [
        { at: "fig", letter: "A", text: "One" },
        // A qualified target frames its owning figure.
        { at: "fig.base", letter: "B", text: "Two" },
        // A hidden target with no visible owner stands no pin.
        { at: "gone", letter: "C", text: "Three" },
        { at: "other", letter: "D", text: "Four" },
      ],
    },
    nodes,
    box,
    canvas([]),
    toFlow,
  );
  assert.deepEqual(rects, [
    pin(boxes.fig, 0),
    pin(boxes.fig, 1),
    pin(boxes.other, 3),
  ]);
  assert.equal(
    rects[0].y + rects[0].height,
    boxes.fig.y,
    "a pin ends on the figure's top",
  );
});

test("the lit parts' marker rows are read back from the canvas into flow coordinates", () => {
  const drawn = canvas([
    ["fig", "base", { left: 100, top: 50, right: 140, bottom: 70 }],
    ["fig", "top", { left: 200, top: 80, right: 260, bottom: 100 }],
    // A part the step does not light, the same part on another figure, and a row not drawn.
    ["fig", "middle", { left: 0, top: 0, right: 10, bottom: 10 }],
    ["other", "base", { left: 0, top: 0, right: 10, bottom: 10 }],
    ["fig", "base", { left: 300, top: 300, right: 300, bottom: 320 }],
  ]);
  const rects = illustrationStoryChrome(
    { parts: { fig: ["base", "top"] }, callouts: [] },
    nodes,
    box,
    drawn,
    toFlow,
  );
  assert.deepEqual(rects, [
    { x: 50, y: 25, width: 20, height: 10 },
    { x: 100, y: 40, width: 30, height: 10 },
  ]);
});

// The frame in flow coordinates (screen / 2): x 50..250, y 0..200, edge room 10 on every side.
const view = { x: 50, y: 0, width: 200, height: 200 };
const inner = { x: 60, y: 10, width: 180, height: 180 };
/** A marker row in flow coordinates, drawn at zoom 2. */
const at = (x, y, width = 20, height = 10) => ({
  left: 2 * x,
  top: 2 * y,
  right: 2 * (x + width),
  bottom: 2 * (y + height),
});

test("a neighbouring part's marker row the frame's edge would cut is returned whole, in flow coordinates", () => {
  const drawn = canvas([
    ["fig", "lit", at(40, 100)],
    ["fig", "left", at(40, 50)],
    ["fig", "edge", at(55, 120)],
    ["fig", "inside", at(100, 100)],
    ["fig", "away", at(300, 100)],
    ["other", "half", at(240, 100)],
  ]);
  const step = { parts: { fig: ["lit"] } };
  assert.deepEqual(illustrationCutMarkers(step, drawn, toFlow, view, inner), [
    { x: 40, y: 50, width: 20, height: 10 },
    { x: 55, y: 120, width: 20, height: 10 },
  ]);
});

test("rows of unlit figures, rows wholly inside or outside the frame, and empty rows are never cut", () => {
  const drawn = canvas([
    ["fig", "inside", at(100, 100)],
    ["fig", "outside", at(0, 300)],
    ["fig", "empty", { left: 90, top: 0, right: 90, bottom: 0 }],
    ["other", "half", at(240, 100)],
  ]);
  assert.deepEqual(
    illustrationCutMarkers(
      { parts: { fig: ["lit"] } },
      drawn,
      toFlow,
      view,
      inner,
    ),
    [],
  );
  assert.deepEqual(
    illustrationCutMarkers(
      {},
      canvas([["fig", "x", at(40, 50)]]),
      toFlow,
      view,
      inner,
    ),
    [],
  );
});
