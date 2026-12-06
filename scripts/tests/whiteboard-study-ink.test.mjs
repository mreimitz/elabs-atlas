// DG-532 study extras: pen ink and the eraser (src/whiteboard-study/ink.ts) store strokes the
// DG-533 way (an `at` origin, relative points, two decimals, defaults left out), erase whole
// strokes the eraser's path touches, and undo or redo each as one step.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const {
  MAX_INK_POINTS,
  appendSample,
  buildInk,
  eraserTouches,
  inkBounds,
  nextBrush,
  objectBounds,
  segmentDistance,
  strokesUnderEraser,
} = await load("src/whiteboard-study/ink.ts");
const {
  addObject,
  recordEdit,
  redoEdit,
  removeObjects,
  translateObjects,
  undoEdit,
} = await load("src/whiteboard-study/model.ts");

const board = (objects = []) => ({ whiteboard: 1, title: "Ink", objects });

test("a stroke is stored with its first point as `at` and points relative to it, two decimals", () => {
  const ink = buildInk("ink1", [
    { x: -100.123, y: 50.456 },
    { x: -90.111, y: 60.999 },
    { x: -80, y: 40 },
  ]);
  assert.deepEqual(ink.at, { x: -100.12, y: 50.46 });
  assert.deepEqual(ink.points, [
    [0, 0],
    [10.01, 10.54],
    [20.12, -10.46],
  ]);
  for (const [x, y] of ink.points) {
    assert.equal(Math.round(x * 100) / 100, x);
    assert.equal(Math.round(y * 100) / 100, y);
  }
});

test("a stroke leaves out DG-533's defaults and keeps a chosen brush and width", () => {
  const plain = buildInk("ink1", [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ]);
  assert.equal("brush" in plain, false);
  assert.equal("width" in plain, false);
  const marker = buildInk(
    "ink2",
    [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    { brush: "marker", width: 4 },
  );
  assert.equal(marker.brush, "marker");
  assert.equal(marker.width, 4);
});

test("pressure is stored only when the pointer reported one", () => {
  const mouse = buildInk("ink1", [
    { x: 0, y: 0 },
    { x: 5, y: 0 },
  ]);
  assert.ok(mouse.points.every((point) => point.length === 2));
  const pen = buildInk("ink2", [
    { x: 0, y: 0, pressure: 0.333 },
    { x: 5, y: 0, pressure: 0.9 },
  ]);
  assert.deepEqual(pen.points, [
    [0, 0, 0.33],
    [5, 0, 0.9],
  ]);
});

test("a click without a move still stores a drawable stroke of two points", () => {
  const dot = buildInk("ink1", [{ x: 3, y: 4 }]);
  assert.equal(dot.points.length, 2);
  assert.equal(buildInk("ink2", []), null);
});

test("samples closer than the spacing are dropped and the point cap ends the stroke", () => {
  const samples = [{ x: 0, y: 0 }];
  assert.equal(appendSample(samples, { x: 0.5, y: 0 }, 1), true);
  assert.equal(samples.length, 1);
  assert.equal(appendSample(samples, { x: 2, y: 0 }, 1), true);
  assert.equal(samples.length, 2);
  const full = Array.from({ length: MAX_INK_POINTS }, (_, i) => ({
    x: i * 2,
    y: 0,
  }));
  assert.equal(appendSample(full, { x: -10, y: 0 }, 1), false);
  assert.equal(full.length, MAX_INK_POINTS);
});

test("a stroke's bounds include half its drawn width on every side", () => {
  const ink = buildInk("ink1", [
    { x: -10, y: -10 },
    { x: 30, y: 10 },
  ]);
  assert.deepEqual(inkBounds(ink), { x: -11, y: -11, w: 42, h: 22 });
  assert.deepEqual(objectBounds(board([ink]), "ink1"), inkBounds(ink));
});

test("moving a stroke moves its origin only; the relative points stay byte-equal", () => {
  const ink = buildInk("ink1", [
    { x: 0, y: 0 },
    { x: 10, y: 5 },
  ]);
  const moved = translateObjects(board([ink]), ["ink1"], -16.5, 8).objects[0];
  assert.deepEqual(moved.at, { x: -16.5, y: 8 });
  assert.equal(moved.points, ink.points);
});

test("the eraser touches a stroke its path crosses or comes within reach of, and no other", () => {
  const ink = buildInk("ink1", [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);
  // Crossing the line.
  assert.equal(
    eraserTouches(ink, { x: 50, y: -20 }, { x: 50, y: 20 }, 1),
    true,
  );
  // Within radius plus half the width (1 + 8).
  assert.equal(
    eraserTouches(ink, { x: 50, y: 8.5 }, { x: 60, y: 8.5 }, 8),
    true,
  );
  // Out of reach.
  assert.equal(
    eraserTouches(ink, { x: 50, y: 30 }, { x: 60, y: 30 }, 8),
    false,
  );
  assert.equal(
    segmentDistance(
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 5, y: -1 },
      { x: 5, y: 1 },
    ),
    0,
  );
});

test("the eraser lists only ink strokes, in list order", () => {
  const a = buildInk("ink1", [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);
  const b = buildInk("ink2", [
    { x: 0, y: 50 },
    { x: 100, y: 50 },
  ]);
  const sticky = {
    id: "n1",
    type: "sticky",
    box: { x: 0, y: -10, w: 100, h: 100 },
  };
  const hits = strokesUnderEraser(
    [sticky, b, a],
    { x: 50, y: -5 },
    { x: 50, y: 55 },
    2,
  );
  assert.deepEqual(hits, ["ink2", "ink1"]);
});

test("drawing and erasing are each one undo step and redo restores them", () => {
  const empty = board();
  const ink = buildInk("ink1", [
    { x: 0, y: 0 },
    { x: 10, y: 10 },
  ]);
  let history = { past: [], future: [] };
  const drawn = addObject(empty, ink);
  history = recordEdit(history, empty);
  const erased = removeObjects(drawn, ["ink1"]);
  history = recordEdit(history, drawn);
  assert.equal(erased.objects.length, 0);
  const undone = undoEdit(history, erased);
  assert.deepEqual(undone.board.objects, [ink]);
  const undoneTwice = undoEdit(undone.history, undone.board);
  assert.equal(undoneTwice.board.objects.length, 0);
  const redone = redoEdit(undoneTwice.history, undoneTwice.board);
  assert.deepEqual(redone.board.objects, [ink]);
});

test("Shift+D cycles pen, marker, highlighter", () => {
  assert.equal(nextBrush("pen"), "marker");
  assert.equal(nextBrush("marker"), "highlighter");
  assert.equal(nextBrush("highlighter"), "pen");
});
