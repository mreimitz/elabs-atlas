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
const { boundsOf } = await load("src/whiteboard/scene.ts");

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
      {
        kind: "ink",
        id: "i",
        points: [
          { x: -20, y: 7 },
          { x: 5, y: -9 },
          { x: 0, y: 30 },
        ],
      },
    ],
  };
  assert.deepEqual(sceneHaloRects(scene), [
    { x: 0, y: 0, width: 300, height: 200, clear: true },
    { x: 400, y: 10, width: 50, height: 60 },
    { x: 10, y: 5, width: 80, height: 35 },
    { x: -20, y: -9, width: 25, height: 39 },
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
  const points = Array.from({ length: 200_000 }, (_, i) => ({
    x: 10 + i / 100,
    y: 20 + (i % 7),
  }));
  const items = [{ kind: "ink", id: "i1", points }];
  assert.deepEqual(boundsOf(items), { x: 10, y: 20, w: 1999.99, h: 6 });
  assert.deepEqual(sceneHaloRects({ items }), [
    { x: 10, y: 20, width: 1999.99, height: 6 },
  ]);
});
