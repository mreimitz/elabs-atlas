import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { snapResize, createSnapContext, visibleSnapContext } = await load(
  "src/whiteboard/editor/editor-precision.ts",
);
const { EditorController } = await load(
  "src/whiteboard/editor/editor-controller.ts",
);
const { EditorStore } = await load("src/whiteboard/editor/editor-store.ts");
const box = (x, y, w, h) => ({ x, y, w, h });
const guide = (axis, at) => ({ id: `${axis}-${at}`, axis, at });
const context = (from, guides) => ({
  from,
  targets: [],
  reusableGuides: guides,
});
const pointer = (x, y, extra = {}) => ({
  point: { x, y },
  screen: { x, y },
  button: 0,
  shift: false,
  mod: false,
  alt: false,
  snap: true,
  ...extra,
});

test("an aspect-lock corner tie picks X and commits the exact guide", () => {
  const result = snapResize(
    context(box(-100, 40, 80, 40), [guide("x", 0), guide("y", 93)]),
    "se",
    { x: 22, y: 9 },
    true,
    4,
  );
  assert.deepEqual(result.box, box(-100, 40, 100, 50));
  assert.deepEqual(
    result.guides.map(({ axis, at }) => [axis, at]),
    [["x", 0]],
  );
});

test("an aspect-lock resize skips the nearest guide if the other dimension would be too small", () => {
  const result = snapResize(
    context(box(0, 0, 80, 40), [guide("x", 15), guide("x", 18)]),
    "e",
    { x: -64, y: 0 },
    true,
    4,
  );
  assert.deepEqual(result.box, box(0, 15.5, 18, 9));
  assert.deepEqual(
    result.guides.map(({ axis, at }) => [axis, at]),
    [["x", 18]],
  );
});

test("aspect lock keeps the X flip while a Y guide drives the corner scale", () => {
  const result = snapResize(
    context(box(0, 0, 80, 40), [guide("x", -20), guide("y", 12)]),
    "se",
    { x: -102, y: -27 },
    true,
    4,
  );
  assert.deepEqual(result.box, box(-24, 0, 24, 12));
  assert.deepEqual(
    result.guides.map(({ axis, at }) => [axis, at]),
    [["y", 12]],
  );
});

test("an aspect-lock resize prefers an object or ruler guide over a closer grid point", () => {
  // Raw corner (100, 50). The Y=48 lattice point is two pixels away and the X guide is six away.
  const result = snapResize(
    context(box(0, 0, 80, 40), [guide("x", 106)]),
    "se",
    { x: 20, y: 10 },
    true,
    1,
  );
  assert.deepEqual(result.box, box(0, 0, 106, 53));
  assert.deepEqual(
    result.guides.map(({ kind, axis, at }) => [kind, axis, at]),
    [["reusable", "x", 106]],
  );

  const fallback = snapResize(
    context(box(0, 0, 80, 40), []),
    "se",
    { x: 20, y: 10 },
    true,
    1,
  );
  assert.deepEqual(fallback.box, box(0, 0, 96, 48));
  assert.deepEqual(
    fallback.guides.map(({ kind, axis, at }) => [kind, axis, at]),
    [["grid", "y", 48]],
  );
});

test("an unlocked corner can snap both independent dimensions", () => {
  const result = snapResize(
    context(box(0, 0, 80, 40), [guide("x", 106), guide("y", 48)]),
    "se",
    { x: 20, y: 10 },
    false,
    1,
  );
  assert.deepEqual(result.box, box(0, 0, 106, 48));
  assert.deepEqual(
    result.guides.map(({ axis, at }) => [axis, at]),
    [
      ["x", 106],
      ["y", 48],
    ],
  );
});

const text = `title: Snap
whiteboard: 1
objects:
  - { id: s1, type: shape, shape: rect, box: { x: 10, y: 24, w: 20, h: 20 } }
  - { id: s2, type: shape, shape: rect, box: { x: 60, y: 120, w: 30, h: 30 } }
  - { id: i1, type: ink, at: { x: 43, y: 24 }, points: [[0, 0], [3, 2]] }
  - { id: c1, type: connector, from: { point: { x: 38, y: 100 } }, to: { point: { x: 39, y: 109 } } }
`;

test("snap targets use normalized stored boxes and omit moving and unboxed objects", () => {
  const board = loadWhiteboard(text).board;
  assert.deepEqual(createSnapContext(board, ["s1"]).targets, [
    { id: "s2", box: box(60, 120, 30, 30) },
  ]);
});

function editor(source = text, viewport) {
  const changes = [];
  const store = new EditorStore();
  const controller = new EditorController(store, {
    onChange: (next) => changes.push(next),
    later: () => {},
    viewport,
  });
  controller.load(source);
  return { controller, store, changes };
}

test("a drag saves the previewed guide coordinate, and undo returns the original source", () => {
  const { controller, store, changes } = editor();
  controller.pointerDown(pointer(20, 34));
  controller.pointerMove(pointer(48, 34));
  assert.deepEqual(store.getOverlay().selectionBounds, box(40, 24, 20, 20));
  assert.ok(
    store
      .getOverlay()
      .snapGuides.some(
        ({ kind, axis, at }) => kind === "line" && axis === "x" && at === 60,
      ),
  );
  controller.pointerUp();
  assert.deepEqual(store.board.objects[0].box, box(40, 24, 20, 20));
  assert.deepEqual(store.getOverlay().snapGuides, []);
  assert.equal(changes.length, 1);
  controller.onKey({ key: "z", mod: true, shift: false, alt: false });
  assert.equal(store.text, text);
});

test("holding Alt updates a stationary drag preview and Escape clears its guides", () => {
  const { controller, store, changes } = editor();
  controller.pointerDown(pointer(20, 34));
  controller.pointerMove(pointer(48, 34));
  assert.equal(store.getOverlay().selectionBounds.x, 40);
  controller.setSnapBypass(true);
  assert.equal(store.getOverlay().selectionBounds.x, 38);
  assert.deepEqual(store.getOverlay().snapGuides, []);
  controller.setSnapBypass(false);
  assert.equal(store.getOverlay().selectionBounds.x, 40);
  controller.cancel();
  assert.equal(store.getOverlay().selectionBounds.x, 10);
  assert.deepEqual(store.getOverlay().snapGuides, []);
  assert.deepEqual(changes, []);
});

test("resize commits its preview patches and leaves the other objects alone", () => {
  const { controller, store, changes } = editor();
  controller.pointerDown(pointer(20, 34));
  controller.pointerUp();
  controller.pointerDown(pointer(30, 34, { handle: "e" }));
  controller.pointerMove(pointer(58, 34));
  assert.deepEqual(store.getOverlay().selectionBounds, box(10, 24, 50, 20));
  assert.ok(
    store
      .getOverlay()
      .snapGuides.some(({ axis, at }) => axis === "x" && at === 60),
  );
  controller.pointerUp();
  assert.deepEqual(store.board.objects[0].box, box(10, 24, 50, 20));
  assert.deepEqual(store.board.objects[1].box, box(60, 120, 30, 30));
  assert.deepEqual(store.getOverlay().snapGuides, []);
  assert.equal(changes.length, 1);
});

test("off-canvas objects only start attracting after a camera pan brings them into view", () => {
  const { controller, store } = editor(text.replace("x: 60", "x: 62"), () => ({
    width: 100,
    height: 100,
  }));
  controller.pointerDown(pointer(20, 34));
  controller.pointerMove(pointer(51, 34));
  assert.ok(!store.getOverlay().snapGuides.some(({ kind }) => kind === "line"));
  controller.wheel(0, 50, false, { x: 51, y: 34 });
  assert.ok(
    store
      .getOverlay()
      .snapGuides.some(
        ({ kind, axis, at }) => kind === "line" && axis === "x" && at === 62,
      ),
  );
  controller.pointerUp();
  assert.equal(store.board.objects[0].box.x, 42);
});

test("dragging a new shape snaps its moving corner, and release saves the previewed box", () => {
  const { controller, store } = editor();
  controller.setTool("shape");
  controller.pointerDown(pointer(5, 24));
  controller.pointerMove(pointer(58, 45));
  assert.deepEqual(store.getOverlay().draft, box(5, 24, 55, 20));
  assert.ok(
    store
      .getOverlay()
      .snapGuides.some(
        ({ kind, axis, at }) => kind === "line" && axis === "x" && at === 60,
      ),
  );
  controller.setSnapBypass(true);
  assert.deepEqual(store.getOverlay().draft, box(5, 24, 53, 21));
  controller.setSnapBypass(false);
  controller.pointerUp();
  const shape = store.board.objects.find(({ id }) => id === "s3");
  assert.deepEqual(shape.box, box(5, 24, 55, 20));
  assert.deepEqual(store.getOverlay().snapGuides, []);
});

test("arrow keys preserve the exact normal and one-unit movement steps", () => {
  const { controller, store } = editor();
  controller.select(["s1"]);
  controller.onKey({ key: "ArrowRight", mod: false, alt: false, shift: false });
  assert.equal(store.board.objects[0].box.x, 18);
  controller.onKey({ key: "ArrowRight", mod: false, alt: false, shift: true });
  assert.equal(store.board.objects[0].box.x, 19);
});

test("a reusable guide attracts only when its line crosses the visible view", () => {
  const ctx = context(box(0, 0, 20, 20), [guide("x", 110), guide("y", 50)]);
  const view = { width: 100, height: 100 };
  assert.deepEqual(
    visibleSnapContext(ctx, { x: 0, y: 0, k: 1 }, view).reusableGuides,
    [guide("y", 50)],
  );
  assert.deepEqual(
    visibleSnapContext(ctx, { x: -10, y: 0, k: 1 }, view).reusableGuides,
    [guide("x", 110), guide("y", 50)],
  );
  assert.equal(visibleSnapContext(ctx, { x: 0, y: 0, k: 1 }), ctx);
});
