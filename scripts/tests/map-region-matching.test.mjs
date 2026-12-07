import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const {
  module: { matchMapRegions },
} = await runnerImport(
  fileURLToPath(
    new URL("../../src/geography/match-map-regions.ts", import.meta.url),
  ),
  { configFile: false },
);
const {
  module: { editDistance },
} = await runnerImport(
  fileURLToPath(
    new URL("../../src/spec/dialect/nearest-name.ts", import.meta.url),
  ),
  { configFile: false },
);

const region = (id, name, aliases = {}) => ({
  type: "Feature",
  properties: { id, name, ...aliases },
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0],
        [0, 0],
      ],
    ],
  },
});
const layer = (features, coverage) => ({
  type: "FeatureCollection",
  features,
  coverage,
});

test("country layer ids match regardless of case and keep row order", () => {
  const north = region("AA-01", "North");
  const south = region("AA-02", "South");
  const result = matchMapRegions(layer([north, south]), [" aa-02 ", "AA-01"]);
  assert.deepEqual(result.matches, [south, north]);
  assert.equal(result.matches[0], south);
  assert.deepEqual(result.unmatched, []);
});

test("world features also match their two- and three-letter ISO aliases", () => {
  const island = region("ATL", "Test island", { isoA2: "AI", isoA3: "TIS" });
  const result = matchMapRegions(layer([island]), ["ai", "tIs", "atL"]);
  assert.deepEqual(result.matches, [island, island, island]);
});

test("name matching folds case, accents, punctuation and spaces", () => {
  const coast = region("AA-01", "Côte d’Azur");
  const forest = region("AA-02", "Groß-Wald");
  const result = matchMapRegions(layer([coast, forest]), [
    "COTE - d AZUR",
    "gross wald",
  ]);
  assert.deepEqual(result.matches, [coast, forest]);
});

test("numeric ids match without conflating leading zeros or missing values", () => {
  const numeric = region(7, "Numbered borough");
  const padded = region("07", "Padded borough");
  const rows = [7, "7", "07", null, Infinity, "   "];
  const result = matchMapRegions(layer([numeric, padded]), rows);
  assert.deepEqual(result.matches, [
    numeric,
    numeric,
    padded,
    null,
    null,
    null,
  ]);
  assert.deepEqual(
    result.unmatched.map(({ rowIndex, suggestions }) => [
      rowIndex,
      suggestions,
    ]),
    [
      [3, []],
      [4, []],
      [5, []],
    ],
  );
});

test("colliding names, codes and aliases are ambiguous", () => {
  const upper = region("UPP", "Cañada", { isoA2: "XY" });
  const lower = region("LOW", "Canada", { isoA2: "XY" });
  const collision = region("THR", "UPP");
  const rows = ["canada", "xy", "upp"];
  const result = matchMapRegions(layer([upper, lower, collision]), rows);
  assert.deepEqual(result.matches, [null, null, null]);
  assert.deepEqual(
    result.ambiguous.map(({ rowIndex, candidates }) => [
      rowIndex,
      candidates.map(({ feature }) => feature.properties.id),
    ]),
    [
      [0, ["UPP", "LOW"]],
      [1, ["UPP", "LOW"]],
      [2, ["UPP", "THR"]],
    ],
  );
  assert.deepEqual(result.unmatched, []);
  assert.deepEqual(result.duplicateRegions, []);
});

test("coverage explains a missing region reached by its name or code", () => {
  const noCoast = {
    id: "AA-05",
    name: "Côte d’Argent",
    reason: "The source omits the coastline.",
  };
  const noValley = {
    id: "AA-06",
    name: "Valley",
    reason: "No current outline is available.",
  };
  const rows = ["cote d argent", "aa-06"];
  const result = matchMapRegions(
    layer([region("AA-01", "Coast")], {
      omittedFeatures: [noCoast],
      missingSubdivisions: [noValley],
    }),
    rows,
  );
  assert.deepEqual(result.matches, [null, null]);
  assert.deepEqual(result.unavailable, [
    { rowIndex: 0, value: rows[0], coverage: noCoast },
    { rowIndex: 1, value: rows[1], coverage: noValley },
  ]);
  assert.deepEqual(result.unmatched, []);
});

test("a name shared by an available and an unavailable region is ambiguous", () => {
  const coast = region("AA-01", "Coast");
  const omitted = { id: "AA-02", name: "Coast", reason: "Outline omitted." };
  const result = matchMapRegions(
    layer([coast], { omittedFeatures: [omitted] }),
    ["Coast"],
  );
  assert.deepEqual(result.matches, [null]);
  assert.deepEqual(result.ambiguous[0].candidates, [
    { feature: coast },
    { coverage: omitted },
  ]);
});

test("near names suggest at most three deterministic options without matching", () => {
  const regions = [
    region("AA-04", "Norts"),
    region("AA-03", "North"),
    region("AA-02", "Norte"),
    region("AA-01", "Norta"),
  ];
  const rows = ["Nort", "unrelated"];
  const original = layer(regions);
  const before = structuredClone(original);
  const result = matchMapRegions(original, rows);
  assert.deepEqual(result.matches, [null, null]);
  assert.deepEqual(
    result.unmatched.map(({ value, suggestions }) => [
      value,
      suggestions.map((suggestion) => suggestion.properties.id),
    ]),
    [
      ["Nort", ["AA-01", "AA-02", "AA-03"]],
      ["unrelated", []],
    ],
  );
  assert.deepEqual(matchMapRegions(layer(regions.toReversed()), rows), result);
  assert.deepEqual(original, before);
});

test("bounded suggestions agree with full edit distances for all three cutoffs", () => {
  const names = [
    "nort",
    "north",
    "northeast",
    "notheast",
    "southernshore",
    "outhernshore",
    "southershore",
    "southernshor",
    "montanadistrict",
    "districtmontana",
    "𐌀ridge",
    "𐌁ridge",
  ];
  const regions = names.map((name, index) => region(`AA-${index}`, name));
  const queries = names
    .flatMap((name) => {
      const characters = Array.from(name);
      return [
        characters.slice(1).join(""),
        name + "x",
        "x" + name,
        characters.slice(0, -3).join(""),
        characters.slice(0, 2).join("") + "xy" + characters.slice(3).join(""),
        characters.slice(1).join("") + characters[0],
        characters.slice(0, 2).join("") + "wxyz" + characters.slice(2).join(""),
      ];
    })
    .filter((query) => query.length >= 3 && !names.includes(query));
  const result = matchMapRegions(layer(regions), queries);
  assert.equal(result.unmatched.length, queries.length);
  for (const { rowIndex, suggestions } of result.unmatched) {
    const query = queries[rowIndex];
    const limit = Math.min(3, Math.max(1, Math.floor(query.length / 4)));
    const expected = regions
      .map((feature) => ({
        feature,
        distance: editDistance(query, feature.properties.name),
      }))
      .filter(({ distance }) => distance <= limit)
      .sort(
        (a, b) =>
          a.distance - b.distance ||
          (a.feature.properties.name < b.feature.properties.name ? -1 : 1),
      )
      .slice(0, 3)
      .map(({ feature }) => feature);
    assert.deepEqual(suggestions, expected, query);
  }
});

test("different spellings or codes for the same region report all duplicate rows", () => {
  const north = region("AA-01", "North");
  const south = region("AA-02", "South");
  const result = matchMapRegions(layer([north, south]), [
    "AA-01",
    "South",
    "North",
    "north",
  ]);
  assert.deepEqual(result.matches, [north, south, north, north]);
  assert.deepEqual(result.duplicateRegions, [
    { feature: north, rowIndices: [0, 2, 3] },
  ]);
});
