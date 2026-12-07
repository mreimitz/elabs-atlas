import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const {
  module: { prepareMapRegionData },
} = await runnerImport(
  fileURLToPath(
    new URL("../../src/geography/prepare-map-region-data.ts", import.meta.url),
  ),
  { configFile: false },
);

function boundary(id, name, extra = {}) {
  return {
    type: "Feature",
    id,
    properties: { id, name, ...extra },
    geometry: { type: "Point", coordinates: [0, 0] },
  };
}

function layer(features, coverage) {
  return { type: "FeatureCollection", features, coverage };
}

function measures(layer) {
  return layer.features.map(({ properties: { value, symbolSize } }) => [
    value,
    symbolSize,
  ]);
}

test("drawing receives canonical labels and zero without changing source boundaries", () => {
  const coast = boundary("XAA", "Côte du Nord", { isoA2: "XA", value: 42 });
  const valley = boundary("XAB", "Valley", { value: 99, symbolSize: 100 });
  const boundaries = layer([coast, valley]);
  const rows = [
    {
      region: "xa",
      value: 0,
      symbolSize: 7,
      id: "imported",
      name: "imported",
      sourceRow: "private",
    },
  ];
  const original = structuredClone({ boundaries, rows });
  const result = prepareMapRegionData(boundaries, rows);
  const [drawnCoast, drawnValley] = result.layer.features;
  assert.deepEqual(drawnCoast.properties, {
    id: "XAA",
    name: "Côte du Nord",
    isoA2: "XA",
    value: 0,
    symbolSize: 7,
  });
  assert.deepEqual(drawnValley.properties, {
    id: "XAB",
    name: "Valley",
    value: undefined,
    symbolSize: undefined,
  });
  assert.equal(drawnCoast.geometry, coast.geometry);
  assert.deepEqual({ boundaries, rows }, original);
});

test("ambiguous and duplicate rows cannot supply values and keep their diagnostics", () => {
  const north = boundary("X-01", "North");
  const bay = boundary("X-02", "Bay");
  const firstOther = boundary("X-03", "Shared");
  const secondOther = boundary("X-04", "Shared");
  const omitted = { id: "X-05", name: "Island", reason: "No outline." };
  const boundaries = layer([north, bay, firstOther, secondOther], {
    omittedFeatures: [omitted],
  });
  const rows = [
    { region: "north", value: 1, symbolSize: 2 },
    { region: "x-01", value: 3, symbolSize: 4 },
    { region: "shared", value: 5, symbolSize: 6 },
    { region: "island", value: 7 },
    { region: "bya", value: 8 },
    { region: "X-02", value: 9, symbolSize: 10 },
  ];
  const { layer: drawn, matching } = prepareMapRegionData(boundaries, rows);
  assert.deepEqual(measures(drawn), [
    [undefined, undefined],
    [9, 10],
    [undefined, undefined],
    [undefined, undefined],
  ]);
  assert.equal(drawn.coverage, boundaries.coverage);
  assert.deepEqual(matching.duplicateRegions, [
    { feature: north, rowIndices: [0, 1] },
  ]);
  assert.deepEqual(matching.ambiguous, [
    {
      rowIndex: 2,
      value: "shared",
      candidates: [{ feature: firstOther }, { feature: secondOther }],
    },
  ]);
  assert.deepEqual(matching.unavailable, [
    { rowIndex: 3, value: "island", coverage: omitted },
  ]);
  assert.deepEqual(matching.unmatched, [
    { rowIndex: 4, value: "bya", suggestions: [] },
  ]);
});

test("colour and symbol sizes accept finite numbers independently", () => {
  const boundaries = layer([
    boundary("X-01", "North"),
    boundary("X-02", "East"),
    boundary("X-03", "South"),
    boundary("X-04", "West"),
  ]);
  const rows = [
    { region: "X-01", value: null, symbolSize: 3 },
    { region: "X-02", value: -2, symbolSize: Infinity },
    { region: "X-03", value: "4", symbolSize: "5" },
    { region: "X-04", value: NaN, symbolSize: 0 },
  ];
  assert.deepEqual(measures(prepareMapRegionData(boundaries, rows).layer), [
    [undefined, 3],
    [-2, undefined],
    [undefined, undefined],
    [undefined, 0],
  ]);
});
