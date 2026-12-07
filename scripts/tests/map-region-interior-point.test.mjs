import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const {
  module: { findRegionInteriorPoint },
} = await runnerImport(
  fileURLToPath(
    new URL(
      "../../src/geography/map-region-interior-point.ts",
      import.meta.url,
    ),
  ),
  { configFile: false },
);

const box = (west, south, east, north) => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
  [west, south],
];
const polygon = (...rings) => ({ type: "Polygon", coordinates: rings });

test("puts a note inside a concave outline instead of in the bay", () => {
  const u = [
    [0, 0],
    [8, 0],
    [8, 8],
    [6, 8],
    [6, 2],
    [2, 2],
    [2, 8],
    [0, 8],
    [0, 0],
  ];
  const point = findRegionInteriorPoint(polygon(u));
  assert.deepEqual(point, [4, 1]);
  assert.deepEqual(findRegionInteriorPoint(polygon(u.toReversed())), point);
});

test("places a note off the region's holes and their boundaries", () => {
  const ring = [
    [5, 0],
    [6, 2],
    [10, 4],
    [10, 6],
    [6, 8],
    [5, 10],
    [4, 8],
    [0, 6],
    [0, 4],
    [4, 2],
    [5, 0],
  ];
  const hole = box(4, 4, 6, 6);
  const point = findRegionInteriorPoint(polygon(ring, hole));
  assert.deepEqual(point, [2, 5]);
  assert.deepEqual(
    findRegionInteriorPoint(polygon(ring.toReversed(), hole.toReversed())),
    point,
  );
});

test("uses a part of a multi-island region and never the sea between them", () => {
  const islands = {
    type: "MultiPolygon",
    coordinates: [[box(-30, 0, -28, 2)], [box(10, 0, 21, 11)]],
  };
  const point = findRegionInteriorPoint(islands);
  assert.deepEqual(point, [15.5, 5.5]);
  assert.deepEqual(
    findRegionInteriorPoint({
      ...islands,
      coordinates: islands.coordinates.toReversed(),
    }),
    point,
  );
});

test("handles an outline and a hole that cross the antimeridian", () => {
  const outer = box(176, 0, -174, 10);
  const hole = box(178, 2, -176, 8);
  const point = findRegionInteriorPoint(polygon(outer, hole));
  assert.deepEqual(point, [-179, 1]);
  assert.deepEqual(
    findRegionInteriorPoint(polygon(outer.toReversed(), hole.toReversed())),
    point,
  );
});

test("returns null when a region has no valid interior", () => {
  assert.equal(findRegionInteriorPoint(null), null);
  assert.equal(findRegionInteriorPoint(polygon()), null);
  assert.equal(findRegionInteriorPoint(polygon(box(0, 2, 0, 9))), null);
  assert.equal(findRegionInteriorPoint(polygon(box(0, 2, 5, 91))), null);
  const badHole = [
    [1, 1],
    [2, 2],
    [3, 3],
    [1, 1],
  ];
  assert.equal(
    findRegionInteriorPoint(polygon(box(0, 0, 10, 10), badHole)),
    null,
  );
});
