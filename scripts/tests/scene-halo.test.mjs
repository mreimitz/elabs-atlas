// DG-534: the boxes the whiteboard's paper surrounds: every item's box, a connector's and a
// stroke's bounds, and a frame's members (their own items) in board units.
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
const { sceneHaloRects } = await load("src/whiteboard/scene-halo.ts");
const { sceneOf } = await load("src/whiteboard/scene.ts");
/** A drawn stroke, its points counted from `at`. */
const stroke = (id, at, points) => ({
  type: "ink",
  id,
  at,
  points,
  brush: "pen",
  width: 4,
  color: "ink",
});
const sceneWith = (...objects) => sceneOf({ title: "", objects });

test("sceneHaloRects gives a box per item: frame, member, connector and stroke", () => {
  const scene = {
    title: "",
    bounds: null,
    home: null,
    items: [
      { kind: "frame", id: "f", box: { x: 0, y: 0, w: 300, h: 200 } },
      { kind: "sticky", id: "m", box: { x: 400, y: 10, w: 50, h: 60 } },
      {
        kind: "connector",
        id: "c",
        from: { x: 90, y: 40 },
        to: { x: 10, y: 5 },
      },
      ...sceneWith(
        stroke("i", { x: -20, y: 7 }, [
          [0, 0],
          [25, -16],
          [20, 23],
        ]),
      ).items,
    ],
  };
  assert.deepEqual(sceneHaloRects(scene), [
    { x: 0, y: 0, width: 300, height: 200, clear: true },
    { x: 400, y: 10, width: 50, height: 60 },
    { x: 10, y: 5, width: 80, height: 35 },
    // The points' box and half the pen's width on every side (DG-535).
    { x: -22, y: -11, width: 29, height: 43 },
  ]);
  assert.deepEqual(sceneHaloRects({ ...scene, items: [] }), []);
});

test("the dots stop at what has no ground of its own: frames, text and placed content (DG-537)", () => {
  const box = { x: 0, y: 0, w: 30, h: 20 };
  const cleared = (kind) =>
    sceneHaloRects({ items: [{ kind, id: "a", box }] })[0].clear === true;
  for (const kind of ["frame", "text", "placeholder"])
    assert.ok(cleared(kind), kind);
  for (const kind of ["sticky", "shape", "layout"])
    assert.ok(!cleared(kind), kind);
});

test("a stroke of 200,000 points has its box, for the paper and for the scene's bounds", () => {
  const points = Array.from({ length: 200_000 }, (_, i) => [i / 100, i % 7]);
  const scene = sceneWith(stroke("i1", { x: 10, y: 20 }, points));
  assert.deepEqual(scene.bounds, { x: 8, y: 18, w: 2003.99, h: 10 });
  assert.deepEqual(sceneHaloRects(scene), [
    { x: 8, y: 18, width: 2003.99, height: 10 },
  ]);
});
