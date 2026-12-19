import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const {
  module: { frameMainBodies, framePadding, mainBodyRings, splitMainBody },
} = await runnerImport(
  fileURLToPath(
    new URL("../../src/geography/map-data-frame.ts", import.meta.url),
  ),
);

/** A clockwise box of `size` degrees whose south-west corner is at (west, south). */
const box = (west, south, size) => [
  [
    [west, south],
    [west, south + size],
    [west + size, south + size],
    [west + size, south],
    [west, south],
  ],
];
const region = (...polygons) => ({
  geometry: { type: "MultiPolygon", coordinates: polygons },
});

const mercatorY = (latitude) =>
  -Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360));
const project = ({ scale, translate }, [longitude, latitude]) => [
  translate[0] + scale * ((longitude * Math.PI) / 180),
  translate[1] + scale * (mercatorY(latitude) - mercatorY(20)),
];

test("a region's main body keeps its near islands and drops its far parts", () => {
  const mainland = box(-5, 42, 10);
  const island = box(6.5, 41, 1); // a gap of under a degree, like Corsica
  const nearChain = box(8, 39, 0.5); // joined only through the island
  const overseas = box(-54, 2, 3); // across the ocean, like French Guiana
  const rings = mainBodyRings(region(island, overseas, mainland, nearChain));
  assert.deepEqual(rings, [mainland[0], island[0], nearChain[0]]);
  // The split keeps whole polygons, holes included.
  const lake = [
    [0, 45],
    [1, 45],
    [1, 46],
    [0, 45],
  ];
  assert.deepEqual(
    splitMainBody(region([...mainland, lake], overseas, island)),
    { main: [[...mainland, lake], island], far: [overseas] },
  );
  assert.deepEqual(
    mainBodyRings({ geometry: { type: "Polygon", coordinates: mainland } }),
    [mainland[0]],
  );
  assert.deepEqual(mainBodyRings({ geometry: null }), []);
  assert.deepEqual(mainBodyRings({ geometry: { type: "Point" } }), []);
});

test("parts on both sides of 180° belong to one body", () => {
  const west = box(170, 60, 9.99);
  const east = box(-180, 62, 5);
  assert.equal(mainBodyRings(region(west, east)).length, 2);
});

test("the frame fits the main bodies into the plot, minus the library's padding", () => {
  const width = 800;
  const height = 450;
  const pad = framePadding(width, height);
  assert.equal(pad, 23);
  const france = region(box(-5, 42, 10), box(-54, 2, 3));
  const germany = region(box(6, 47, 8));
  const frame = frameMainBodies([france, germany], width, height);
  assert.ok(frame);
  const corners = [
    [-5, 42],
    [-5, 55],
    [14, 42],
    [14, 55],
  ].map((corner) => project(frame, corner));
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  // Every main body lies inside the plot, and it fills it on the tighter side.
  for (const x of xs) assert.ok(x >= pad - 1e-6 && x <= width - pad + 1e-6);
  for (const y of ys) assert.ok(y >= pad - 1e-6 && y <= height - pad + 1e-6);
  const filled = Math.max(
    (Math.max(...xs) - Math.min(...xs)) / (width - 2 * pad),
    (Math.max(...ys) - Math.min(...ys)) / (height - 2 * pad),
  );
  assert.ok(Math.abs(filled - 1) < 1e-9);
  // The far part lies outside it, cropped.
  assert.ok(project(frame, [-54, 2])[0] < 0);
});

test("nothing to frame, or no room, gives no frame", () => {
  assert.equal(frameMainBodies([], 800, 450), null);
  assert.equal(frameMainBodies([{ geometry: null }], 800, 450), null);
  assert.equal(frameMainBodies([region(box(0, 0, 1))], 0, 450), null);
});
