/**
 * DG-566: the filled map. The format's `map` key (src/spec/chart-map.mjs: its checks, defaults and
 * the text written back) and the editor's map edits (src/chart/chart-edit.mjs).
 *
 * Run: node --test scripts/tests/chart-map.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stringify } from "yaml";
import { applyChartOperations } from "../../server/managed/chart-operations.mjs";
import {
  checkChart,
  mapRegionFindings,
} from "../../src/chart/chart-checks.mjs";
import {
  patchMap,
  removeColumn,
  renameMapRows,
  setMap,
} from "../../src/chart/chart-edit.mjs";
import { mapDrawing, mapRowValues } from "../../src/chart/chart-map-model.mjs";
import {
  chartSheetModel,
  sheetDrawMode,
} from "../../src/chart/chart-sheet-model.mjs";
import { markKinds } from "../../src/spec/chart-values.mjs";
import { setsValuesApart } from "../../src/spec/chart-schema.mjs";
import { MAP_EDITION, normalMap } from "../../src/spec/chart-map.mjs";
import {
  loadChart,
  serializeChart,
  validateChart,
} from "../../src/spec/chart-source.mjs";

const load = (text) => {
  const { chart, diagnostics } = loadChart(text);
  assert.deepEqual(diagnostics, []);
  return chart;
};
const ok = (result) => {
  assert.deepEqual(result.diagnostics, []);
  return result.chart;
};
const codes = (value) => validateChart(value).map((d) => [d.code, d.path]);

/** A small filled map as a plain value; a test changes one thing in it. */
const plain = (map, form = "filled-map") => ({
  chart: 1,
  title: "Sales by country",
  form,
  data: {
    columns: [
      { key: "country", type: "text" },
      { key: "sales", type: "number" },
      { key: "stores", type: "number" },
    ],
    rows: [
      ["DEU", 40, 12],
      ["Frnace", 25, 8],
      ["ITA", 10, 3],
    ],
  },
  encoding: { x: "country", y: ["sales"] },
  parts: [{ id: "chart", kind: "chart" }],
  ...(map === undefined ? {} : { map }),
});
const text = (map) => stringify(plain(map));

test("a filled map without a map key draws with the defaults and writes none back", () => {
  const chart = load(text());
  assert.equal(chart.map, undefined);
  assert.doesNotMatch(serializeChart(chart), /^map:/m);
  assert.deepEqual(normalMap(), {
    layer: "world",
    edition: MAP_EDITION,
    scale: "steps",
    steps: 5,
    breaks: null,
    symbols: null,
    labels: "auto",
    inset: "off",
    fit: "data",
  });
});

test("a map's settings round-trip, and the edition is always written", () => {
  const chart = load(
    text({
      layer: "DEU",
      breaks: [10, 20, 30],
      symbols: "stores",
      labels: "off",
      inset: "locator",
      fit: "all",
    }),
  );
  assert.deepEqual(chart.map, {
    layer: "DEU",
    edition: 1,
    scale: "steps",
    steps: 4,
    breaks: [10, 20, 30],
    symbols: "stores",
    labels: "off",
    inset: "locator",
    fit: "all",
  });
  const written = serializeChart(chart);
  assert.match(
    written,
    /^map:\n {2}layer: DEU\n {2}edition: 1\n {2}breaks: \[10, 20, 30\]/m,
  );
  assert.deepEqual(load(written).map, chart.map);
  // An empty map writes only its edition.
  assert.match(serializeChart(load(text({}))), /^map:\n {2}edition: 1\n/m);
});

test("the map's checks name the field and say what is allowed", () => {
  assert.deepEqual(codes(plain({ layer: "Germany" })), [
    ["not-in-enum", "map.layer"],
  ]);
  assert.deepEqual(codes(plain({ layer: 276 })), [["wrong-type", "map.layer"]]);
  assert.deepEqual(codes(plain({ edition: MAP_EDITION + 1 })), [
    ["out-of-range", "map.edition"],
  ]);
  assert.deepEqual(codes(plain({ steps: 8 })), [["out-of-range", "map.steps"]]);
  assert.deepEqual(codes(plain({ steps: 1 })), [["out-of-range", "map.steps"]]);
  assert.deepEqual(codes(plain({ breaks: [10, 10] })), [
    ["out-of-range", "map.breaks[1]"],
  ]);
  assert.deepEqual(codes(plain({ breaks: [] })), [
    ["out-of-range", "map.breaks"],
  ]);
  assert.deepEqual(codes(plain({ breaks: [1, 2, 3, 4, 5, 6, 7] })), [
    ["out-of-range", "map.breaks"],
  ]);
  assert.deepEqual(codes(plain({ steps: 3, breaks: [10, 20, 30] })), [
    ["bad-encoding", "map.steps"],
  ]);
  // Bounds and their matching step count agree: that is what a normalized map holds.
  assert.deepEqual(codes(plain({ steps: 4, breaks: [10, 20, 30] })), []);
  assert.deepEqual(codes(plain({ scale: "continuous", steps: 4 })), [
    ["bad-encoding", "map.steps"],
  ]);
  assert.deepEqual(codes(plain({ symbols: "country" })), [
    ["bad-column-type", "map.symbols"],
  ]);
  assert.deepEqual(codes(plain({ symbols: "staff" })), [
    ["unknown-column", "map.symbols"],
  ]);
  assert.deepEqual(codes(plain({ inset: "globe" })), [
    ["not-in-enum", "map.inset"],
  ]);
  assert.deepEqual(codes(plain({ zoom: 2 })), [["unknown-prop", "map.zoom"]]);
  // Only a filled map takes a map.
  assert.deepEqual(codes(plain({}, "columns")), [["unknown-prop", "map"]]);
});

test("the editor sets the map whole or in part, and a kind of scale drops what the other takes", () => {
  const chart = load(text({ steps: 3 }));
  const continuous = ok(patchMap(chart, { scale: "continuous" }));
  assert.equal(continuous.map.scale, "continuous");
  assert.equal(continuous.map.steps, null);
  const stepped = ok(patchMap(continuous, { scale: "steps", breaks: [5, 15] }));
  assert.deepEqual([stepped.map.steps, stepped.map.breaks], [3, [5, 15]]);
  const even = ok(patchMap(stepped, { steps: 6 }));
  assert.deepEqual([even.map.steps, even.map.breaks], [6, null]);
  const country = ok(patchMap(even, { layer: "FRA", symbols: "stores" }));
  assert.deepEqual([country.map.layer, country.map.symbols], ["FRA", "stores"]);
  const off = ok(patchMap(country, { symbols: undefined }));
  assert.equal(off.map.symbols, null);
  // A wrong value is refused whole, with the format's own diagnostic.
  const refused = patchMap(chart, { layer: "Germany" });
  assert.equal(refused.chart, null);
  assert.equal(refused.diagnostics[0].path, "map.layer");
  // setMap replaces the map; null takes it away.
  assert.deepEqual(ok(setMap(country, { layer: "ITA" })).map.symbols, null);
  assert.equal(ok(setMap(country, null)).map, undefined);
  // A chart of another form has no map.
  const bars = load(stringify(plain(undefined, "columns")));
  assert.equal(setMap(bars, { layer: "DEU" }).chart, null);
});

test("removing the symbol column lets the symbols go and keeps the rest of the map", () => {
  const chart = load(text({ layer: "DEU", symbols: "stores" }));
  const next = ok(removeColumn(chart, 2));
  assert.equal(next.map.symbols, null);
  assert.equal(next.map.layer, "DEU");
});

test("MCP's setMap writes the map's settings, null brings back the defaults, another form refuses", () => {
  const set = applyChartOperations(text(), [
    { op: "setMap", map: { layer: "DEU", steps: 3, labels: "off" } },
  ]);
  assert.equal(set.ok, true, set.message);
  assert.match(
    set.text,
    /^map:\n {2}layer: DEU\n {2}edition: 1\n {2}steps: 3\n {2}labels: off$/m,
  );
  const cleared = applyChartOperations(set.text, [{ op: "setMap", map: null }]);
  assert.equal(cleared.ok, true, cleared.message);
  assert.doesNotMatch(cleared.text, /^map:/m);
  for (const [source, map] of [
    [text(), { colour: "red" }],
    [text(), { steps: 9 }],
    [stringify(plain(undefined, "columns")), { layer: "DEU" }],
  ]) {
    const refused = applyChartOperations(source, [{ op: "setMap", map }]);
    assert.equal(refused.ok, false, JSON.stringify(map));
    assert.equal("text" in refused, false);
  }
});

test("the map check waits for the borders, then names the rows left off the map with a rename for each", () => {
  const chart = load(text());
  const without = checkChart(chart);
  assert.deepEqual(
    without.notRun.filter((item) => item.id === "map-rows-unmatched"),
    [{ id: "map-rows-unmatched", reason: "no-borders" }],
  );
  const feature = (id, name) => ({ properties: { id, name } });
  const regions = mapRegionFindings({
    unmatched: [
      { rowIndex: 1, value: "Frnace", suggestions: [feature("FRA", "France")] },
    ],
    ambiguous: [],
    unavailable: [{ rowIndex: 2, value: "ITA", coverage: {} }],
  });
  const { results, notRun } = checkChart(chart, { regions });
  assert.equal(
    notRun.some((item) => item.id === "map-rows-unmatched"),
    false,
  );
  const found = results.find((item) => item.id === "map-rows-unmatched");
  assert.equal(found.severity, "warning");
  assert.deepEqual(found.route, { view: "data", column: "country" });
  assert.deepEqual(found.detail.fixes, [
    { row: 1, from: "Frnace", to: "France" },
  ]);
  assert.equal(found.detail.rows, 2);
  assert.match(found.message, /^2 rows name no region of this map/);
  const clean = checkChart(chart, { regions: { unmatched: [] } });
  assert.equal(
    clean.results.some((item) => item.id === "map-rows-unmatched"),
    false,
  );
  // Another form is never checked against borders.
  const columns = load(stringify(plain(undefined, "columns")));
  assert.equal(
    checkChart(columns).notRun.some((item) => item.id === "map-rows-unmatched"),
    false,
  );
});

test("the sheet draws a filled map itself: every row written, the key below it on a phone", () => {
  assert.equal(sheetDrawMode("filled-map"), "map");
  const chart = load(
    stringify({
      ...plain({ layer: "world", steps: 3 }),
      data: {
        columns: [
          { key: "country", type: "text" },
          { key: "sales", type: "number", unit: "m€" },
          { key: "stores", type: "number" },
        ],
        rows: [
          ["DEU", 40.5, 12],
          ["Frnace", 25, 8],
          ["", 7, 1],
          ["ITA", null, 3],
        ],
      },
    }),
  );
  assert.deepEqual(mapRowValues(chart), ["DEU", "Frnace", "", "ITA"]);
  const full = mapDrawing(chart);
  assert.equal(full.layer, "world");
  assert.equal(full.edition, MAP_EDITION);
  assert.deepEqual(full.scale, { type: "stepped", steps: 3 });
  assert.equal(full.legend.position, "bottom-left");
  // A row without a place is no region; a region without a value stays on the map, hatched.
  assert.deepEqual(
    full.rows.map((row) => [row.row, row.place, row.valueText]),
    [
      [0, "DEU", "40.5 m€"],
      [1, "Frnace", "25.0 m€"],
      [3, "ITA", ""],
    ],
  );
  assert.equal(full.zoomTo, null);
  assert.equal(
    full.unavailable,
    "The borders for this map are not available yet.",
  );
  assert.match(full.description, /^Map of 3 regions\. DEU: 40\.5 m€/);
  assert.equal(mapDrawing(chart, { size: "phone" }).legend.position, "below");
  const breaks = mapDrawing(load(text({ scale: "steps", breaks: [10, 30] })));
  assert.deepEqual(breaks.scale, {
    type: "stepped",
    method: "custom",
    breaks: [10, 30],
  });
  assert.deepEqual(mapDrawing(load(text({ scale: "continuous" }))).scale, {
    type: "continuous",
  });

  const model = chartSheetModel(chart, { width: "phone" });
  assert.equal(model.plot.map.legend.position, "below");
  assert.equal(model.plot.panels[0].description, model.plot.map.description);
  assert.equal(model.plot.table, undefined);
});

test("a map takes notes at a region and sets regions apart; a step that does frames them", () => {
  assert.deepEqual(markKinds("filled-map"), ["note"]);
  assert.ok(setsValuesApart("filled-map"));
  const chart = load(
    stringify({
      ...plain(),
      marks: [{ id: "top", kind: "note", at: { x: "DEU" }, text: "Largest" }],
      steps: [
        {
          id: "south",
          title: "South",
          state: { emphasis: { mode: "pick", picks: [{ x: "ITA" }] } },
        },
        {
          id: "rule",
          title: "Rule",
          state: { emphasis: { mode: "rule", rule: "largest" } },
        },
      ],
    }),
  );
  const whole = mapDrawing(chart);
  assert.deepEqual(whole.notes, [{ id: "top", place: "DEU", text: "Largest" }]);
  assert.deepEqual(
    whole.rows.filter((row) => row.setApart).map((row) => row.place),
    [],
  );
  const south = mapDrawing(chart, { step: "south" });
  assert.deepEqual(
    south.rows.filter((row) => row.setApart).map((row) => row.place),
    ["ITA"],
  );
  assert.deepEqual(south.zoomTo, ["ITA"]);
  assert.equal(south.apartLabel, "Emphasised");
  const rule = mapDrawing(chart, { step: "rule" });
  assert.deepEqual(rule.zoomTo, ["DEU"]);
});

test("Rename writes the suggested regions in one edit, and leaves a row changed since the check", () => {
  const chart = load(text());
  const renamed = ok(
    renameMapRows(chart, [
      { row: 1, from: "Frnace", to: "France" },
      { row: 2, from: "Itly", to: "Italy" },
    ]),
  );
  assert.deepEqual(
    renamed.data.rows.map(([place]) => place),
    ["DEU", "France", "ITA"],
  );
  assert.equal(chart.data.rows[1][0], "Frnace", "the chart given is kept");
  const stale = renameMapRows(chart, [{ row: 2, from: "Itly", to: "Italy" }]);
  assert.equal(stale.chart, null);
  assert.match(stale.diagnostics[0].message, /changed since the check ran/);
});
