import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { layoutFrame, motionProgress } = (
  await runnerImport(`${root}src/layout/layout-motion.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const node = (id, position, props = {}) => ({
  id,
  position,
  data: {},
  ...props,
});
const edge = (points) => ({
  id: "e",
  source: "a",
  target: "b",
  data: { route: { points } },
});

test("relayout interpolates nested coordinates and dimensions without mutating endpoints", () => {
  const before = {
    nodes: [node("a", { x: 10, y: 20 }, { width: 100, height: 50 })],
    edges: [],
  };
  const after = {
    nodes: [node("a", { x: 110, y: 220 }, { width: 300, height: 150 })],
    edges: [],
  };
  const middle = layoutFrame(before, after, 0.5).nodes[0];
  assert.deepEqual(middle.position, { x: 60, y: 120 });
  assert.equal(middle.width, 200);
  assert.equal(middle.height, 100);
  assert.equal(before.nodes[0].width, 100);
  assert.strictEqual(layoutFrame(before, after, 1), after);
});

test("reparented and newly visible nodes fade at their correct parent coordinates", () => {
  const before = {
    nodes: [node("a", { x: 500, y: 400 }, { parentId: "old" })],
    edges: [],
  };
  const after = {
    nodes: [
      node("a", { x: 20, y: 30 }, { parentId: "new" }),
      node("b", { x: 1, y: 2 }),
    ],
    edges: [],
  };
  const frame = layoutFrame(before, after, 0.25);
  assert.deepEqual(frame.nodes[0].position, after.nodes[0].position);
  assert.equal(frame.nodes[0].style.opacity, 0.25);
  assert.equal(frame.nodes[1].style.opacity, 0.25);
});

test("different route bend counts retain every original corner at the start and exact route at completion", () => {
  const a = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 90 },
    { x: 100, y: 90 },
  ];
  const b = [
    { x: 20, y: 20 },
    { x: 20, y: 50 },
    { x: 150, y: 50 },
  ];
  const before = { nodes: [], edges: [edge(a)] };
  const after = { nodes: [], edges: [edge(b)] };
  const initial = layoutFrame(before, after, 0).edges[0].data.route.points;
  for (const corner of a)
    assert(
      initial.some((p) => Math.hypot(p.x - corner.x, p.y - corner.y) < 1e-8),
    );
  const middle = layoutFrame(before, after, 0.5).edges[0].data.route.points;
  assert.deepEqual(middle[0], { x: 10, y: 10 });
  assert.deepEqual(middle.at(-1), { x: 125, y: 70 });
  assert.deepEqual(layoutFrame(before, after, 1).edges[0].data.route.points, b);
});

test("motion follows the shared CSS easing token with exact endpoints", () => {
  const easing = "cubic-bezier(0.2, 0, 0, 1)";
  assert.equal(motionProgress(easing, 0), 0);
  assert.equal(motionProgress(easing, 1), 1);
  assert(motionProgress(easing, 0.5) > 0.8);
  assert(
    Math.abs(motionProgress("cubic-bezier(0, 0, 1, 1)", 0.5) - 0.5) < 0.0001,
  );
});

// DG-94 P4a refine 1: a process route's label is a measured text block ({ box, lines, … }), not
// a rect. The morph moves its box and keeps its lines; it never writes NaN into it.
test("a process route label morphs by its box and keeps its lines and font", () => {
  const block = (x, y, lines) => ({
    lines,
    box: { x, y, width: 24, height: 18 },
    fontSize: 13,
    lineHeight: 18,
  });
  const procEdge = (points, label, defaultMark) => ({
    id: "e",
    source: "a",
    target: "b",
    type: "proc/next",
    data: {
      route: {
        points,
        sourceSide: "bottom",
        targetSide: "top",
        label,
        ...(defaultMark ? { defaultMark } : {}),
      },
    },
  });
  const before = {
    nodes: [],
    edges: [
      procEdge(
        [
          { x: 0, y: 0 },
          { x: 0, y: 100 },
        ],
        block(4, 10, ["Yes"]),
        { at: { x: 0, y: 8 }, angle: 90 },
      ),
    ],
  };
  const after = {
    nodes: [],
    edges: [
      procEdge(
        [
          { x: 100, y: 0 },
          { x: 100, y: 200 },
        ],
        block(104, 30, ["Yes, go"]),
        { at: { x: 100, y: 28 }, angle: 90 },
      ),
    ],
  };
  const route = layoutFrame(before, after, 0.5).edges[0].data.route;
  assert.deepEqual(route.label.box, { x: 54, y: 20, width: 24, height: 18 });
  assert.deepEqual(route.label.lines, ["Yes, go"], "the target's text");
  assert.equal(route.label.fontSize, 13);
  assert.equal(route.label.lineHeight, 18);
  assert.deepEqual(route.defaultMark, { at: { x: 50, y: 18 }, angle: 90 });
  assert.equal(route.sourceSide, "bottom");
  for (const p of route.points)
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
  // A label that appears or goes away snaps to the target (no half-label in between).
  const appear = layoutFrame(
    { nodes: [], edges: [procEdge(before.edges[0].data.route.points)] },
    after,
    0.5,
  ).edges[0].data.route;
  assert.equal(appear.label, after.edges[0].data.route.label);
  const gone = layoutFrame(
    before,
    { nodes: [], edges: [procEdge(after.edges[0].data.route.points)] },
    0.5,
  ).edges[0].data.route;
  assert.equal(gone.label, undefined);
  assert.equal(layoutFrame(before, after, 1).edges[0], after.edges[0]);
});

test("an architecture label rect still morphs as a rect; an unknown label shape snaps", () => {
  const withLabel = (points, label) => ({
    ...edge(points),
    data: { route: { points, label } },
  });
  const a = withLabel(
    [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ],
    { x: 0, y: 0, width: 10, height: 10 },
  );
  const b = withLabel(
    [
      { x: 0, y: 100 },
      { x: 10, y: 100 },
    ],
    { x: 100, y: 100, width: 30, height: 20 },
  );
  assert.deepEqual(
    layoutFrame({ nodes: [], edges: [a] }, { nodes: [], edges: [b] }, 0.5)
      .edges[0].data.route.label,
    { x: 50, y: 50, width: 20, height: 15 },
  );
  const odd = withLabel(b.data.route.points, { text: "x", at: 3 });
  assert.equal(
    layoutFrame({ nodes: [], edges: [a] }, { nodes: [], edges: [odd] }, 0.5)
      .edges[0].data.route.label,
    odd.data.route.label,
  );
});

// DG-94 P4a refine 2: the morph reads labels through routeLabelBox, so a marketecture arrow
// label ({ text, x, y, maxWidth, rect }) moves with its route instead of snapping or breaking.
test("a marketecture arrow label morphs its rect and anchor and keeps its text", () => {
  const mk = (x, text) => ({
    id: "e",
    source: "a",
    target: "b",
    type: "mk/arrow",
    data: {
      route: {
        points: [
          { x, y: 0 },
          { x: x + 100, y: 0 },
        ],
        label: {
          text,
          x: x + 50,
          y: 0,
          maxWidth: 88,
          rect: { x: x + 30, y: -10, width: 40, height: 20 },
        },
      },
    },
  });
  const label = layoutFrame(
    { nodes: [], edges: [mk(0, "feeds")] },
    { nodes: [], edges: [mk(200, "feeds data")] },
    0.5,
  ).edges[0].data.route.label;
  assert.deepEqual(label.rect, { x: 130, y: -10, width: 40, height: 20 });
  assert.equal(label.x, 150);
  assert.equal(label.y, 0);
  assert.equal(label.text, "feeds data");
  assert.equal(label.maxWidth, 88);
});

// DG-94 P4a refine 2: a route the morph cannot read (no points, a NaN point) fades in like a new
// edge; it never throws or writes NaN.
test("a route without points or with a NaN point fades instead of morphing", () => {
  const good = edge([
    { x: 0, y: 0 },
    { x: 10, y: 0 },
  ]);
  for (const bad of [
    { ...good, data: { route: {} } },
    { ...good, data: {} },
    {
      ...good,
      data: {
        route: {
          points: [
            { x: 0, y: 0 },
            { x: NaN, y: 4 },
          ],
        },
      },
    },
  ]) {
    for (const [before, after] of [
      [good, bad],
      [bad, good],
    ]) {
      let frame;
      assert.doesNotThrow(() => {
        frame = layoutFrame(
          { nodes: [], edges: [before] },
          { nodes: [], edges: [after] },
          0.5,
        );
      });
      const out = frame.edges[0];
      assert.equal(out.style.opacity, 0.5, "faded in");
      assert.equal(out.data, after.data, "the target's data as it is");
    }
  }
});
