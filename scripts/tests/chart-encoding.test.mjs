/**
 * DG-555: the columns a chart draws as settings. The edit that sets them (`setEncoding`), the
 * words each form gives its roles (`encodingRoles`), the drawing options that name a column
 * (chart-design-options.mjs, `column` options), and the shape the sheet hands the chart
 * library so that the encoding and those options draw (`libraryInput`).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import {
  checkDesignValue,
  designAxes,
  designAxisOptions,
  designColumnChoices,
  designColumns,
  designOptionsFor,
  designSpec,
  DESIGN_OPTIONS,
} from "../../src/chart/chart-design-options.mjs";
import { setDesign, setEncoding } from "../../src/chart/chart-edit.mjs";
import { encodingRoles } from "../../src/chart/chart-encoding.mjs";
import { editChartText } from "../../src/chart/chart-text.mjs";
import { chartSheetModel } from "../../src/chart/chart-sheet-model.mjs";

/** The starter's sample: months, regions and on-time shares, one series per region. */
function sample(edit = (text) => text) {
  const { chart, diagnostics } = loadChart(edit(CHART_STARTERS["chart-only"]));
  assert.deepEqual(diagnostics, []);
  return chart;
}
const asForm = (form) =>
  sample((text) => text.replace("form: line", `form: ${form}`));

/** A small table: names, a team, three numbers. */
function table(form, extra = "") {
  const { chart, diagnostics } = loadChart(`chart: 1
title: Teams
form: ${form}
data:
  columns:
    - { key: name, label: Name, type: text }
    - { key: team, label: Team, type: text }
    - { key: cost, label: Cost, type: number }
    - { key: gain, label: Gain, type: number }
    - { key: size, label: Size, type: number }
  rows:
    - [Ada, Red, 3, 5, 10]
    - [Bo, Red, 4, 2, 20]
    - [Cy, Blue, 6, 7, 30]
encoding:
  x: name
  y: [cost, gain]
parts:
  - { id: chart, kind: chart, width: full }
${extra}`);
  assert.deepEqual(diagnostics, []);
  return chart;
}
const option = (id) => DESIGN_OPTIONS.find((item) => item.id === id);
const library = (chart) => chartSheetModel(chart).plot.panels[0].library;

// ---------------------------------------------------------------- setEncoding

test("setEncoding moves a column between roles and keeps the encoding drawable", () => {
  const chart = table("bars");
  const x = setEncoding(chart, { x: "team" });
  assert.deepEqual(x.diagnostics, []);
  assert.deepEqual(x.chart.encoding, {
    x: "team",
    y: ["cost", "gain"],
    series: null,
  });
  // The x column leaves the values.
  const swap = setEncoding(chart, { x: "cost" });
  assert.deepEqual(swap.chart.encoding.y, ["gain"]);
  // With a series column, one value column is read.
  const series = setEncoding(chart, { series: "team" });
  assert.deepEqual(series.chart.encoding, {
    x: "name",
    y: ["cost"],
    series: "team",
  });
  assert.deepEqual(setEncoding(series.chart, { series: null }).chart.encoding, {
    x: "name",
    y: ["cost"],
    series: null,
  });
  // The series column moved to x is no longer a series.
  assert.equal(
    setEncoding(series.chart, { x: "team" }).chart.encoding.series,
    null,
  );
  assert.deepEqual(
    setEncoding(chart, { y: ["size", "gain", "size"] }).chart.encoding.y,
    ["size", "gain"],
  );
  assert.deepEqual(
    chart.encoding.y,
    ["cost", "gain"],
    "never changes the chart given",
  );
});

test("setEncoding moves the old x into the values when the only value moves to x", () => {
  const one = setEncoding(table("bars"), { x: "size", y: ["cost"] });
  assert.deepEqual(one.chart.encoding, {
    x: "size",
    y: ["cost"],
    series: null,
  });
  const back = setEncoding(one.chart, { x: "cost" });
  assert.deepEqual(back.chart.encoding, {
    x: "cost",
    y: ["size"],
    series: null,
  });
});

test("setEncoding refuses what cannot draw", () => {
  const chart = table("bars");
  assert.equal(
    setEncoding(chart, { y: [] }).diagnostics[0].code,
    "bad-encoding",
  );
  assert.equal(
    setEncoding(chart, { x: "nope" }).diagnostics[0].code,
    "unknown-reference",
  );
  assert.equal(
    setEncoding(chart, { y: ["team"] }).diagnostics[0].code,
    "bad-column-type",
  );
  assert.equal(
    setEncoding(chart, { series: "cost" }).diagnostics[0].code,
    "bad-column-type",
  );
});

test("setEncoding drops what pointed at a series that is gone", () => {
  const picked = sample((text) =>
    text.replace(
      "emphasis: { mode: rule, rule: furthest-below-reference }",
      "emphasis: { mode: pick, pick: South }",
    ),
  );
  assert.equal(picked.emphasis.mode, "pick");
  const { chart } = setEncoding(picked, { series: null });
  assert.equal(chart.encoding.series, null);
  assert.equal(chart.emphasis.mode, "off", "South is no series any more");
});

test("the text keeps its comments and changes only the encoding lines", () => {
  const typed = CHART_STARTERS["chart-only"].replace(
    "encoding:",
    "# Regions as lines.\nencoding:",
  );
  const before = loadChart(typed).chart;
  const after = setEncoding(before, { series: null }).chart;
  const out = editChartText(typed, before, after);
  assert.ok(out.includes("# Regions as lines."));
  const old = typed.split("\n");
  const changed = out.split("\n").filter((line) => !old.includes(line));
  assert.ok(changed.length <= 1, `changed: ${changed.join(" | ")}`);
  assert.deepEqual(loadChart(out).chart.encoding, after.encoding);
});

// ---------------------------------------------------------------- roles

test("each form names the roles it reads in its own words", () => {
  const scatter = encodingRoles(table("scatter"));
  assert.equal(scatter.x.label, "Horizontal");
  assert.equal(scatter.y.label, "Vertical");
  assert.equal(scatter.series.label, "Groups from");
  const bars = encodingRoles(table("bars"));
  assert.equal(bars.x.label, "Categories");
  assert.equal(bars.y.many, true);
  assert.deepEqual(
    bars.y.columns.map((column) => column.key),
    ["cost", "gain", "size"],
  );
  assert.deepEqual(
    bars.series.columns.map((column) => column.key),
    ["team"],
    "only text columns name series, never the x column",
  );
  // A pie reads one value and no series.
  const pie = encodingRoles(table("pie"));
  assert.equal(pie.y.many, false);
  assert.equal(pie.series, null);
  // A histogram reads no x; a heat grid's series are its rows.
  assert.equal(encodingRoles(table("histogram")).x, null);
  assert.equal(encodingRoles(table("heat-grid")).series.label, "Rows from");
  // With a series column, one value column is read.
  assert.equal(encodingRoles(asForm("line")).y.many, false);
});

test("a series column on a form that reads none is offered so it can be cleared", () => {
  const roles = encodingRoles(asForm("pie"));
  assert.ok(roles.series);
  assert.match(roles.series.help, /clear/);
  assert.equal(encodingRoles({ ...asForm("line"), form: "key-figure" }), null);
});

// ---------------------------------------------------------------- column options

test("a column option is offered only where the form reads it", () => {
  const ids = (chart) => designOptionsFor(chart).map((item) => item.id);
  assert.ok(ids(table("scatter")).includes("size-by"));
  assert.ok(ids(table("scatter")).includes("point-labels"));
  assert.ok(ids(table("bars")).includes("group-by"));
  assert.ok(!ids(table("bars")).includes("size-by"));
  assert.ok(!ids(asForm("line")).some((id) => option(id).kind === "column"));
  // The comparison's label is read only with a comparison.
  assert.ok(!ids(table("bars")).includes("comparison-label"));
  const compared = setDesign(
    table("bars"),
    ["comparison", "key"],
    "size",
  ).chart;
  assert.ok(ids(compared).includes("comparison-label"));
});

test("a column option takes only a column of its types", () => {
  const chart = table("scatter");
  assert.deepEqual(
    designColumnChoices(chart, option("size-by")).map((column) => column.key),
    ["cost", "gain", "size"],
  );
  assert.equal(checkDesignValue(option("size-by"), "size", chart), null);
  assert.match(checkDesignValue(option("size-by"), "team", chart), /number/);
  assert.match(checkDesignValue(option("size-by"), "nope", chart), /no column/);
  assert.equal(checkDesignValue(option("size-by"), 3), "Pick a column.");
});

test("the spec names the field the sheet puts the column under", () => {
  const chart = {
    ...table("bars"),
    design: {
      colorBy: { key: "team" },
      comparison: { key: "size" },
      groupBy: "missing",
    },
  };
  assert.deepEqual(designSpec(chart), {
    colorBy: { key: "col:team", scale: "categorical" },
    comparison: { key: "col:size", label: "Size" },
  });
  assert.deepEqual(designColumns(chart), ["team", "size"]);
  assert.deepEqual(library(chart).data[0], {
    x: "Ada",
    Cost: 3,
    Gain: 5,
    "col:team": "Red",
    "col:size": 10,
  });
  const shaded = { ...table("scatter"), design: { colorBy: { key: "size" } } };
  assert.equal(designSpec(shaded).colorBy.scale, "sequential");
});

// ---------------------------------------------------------------- library shape

test("a scatter takes every data row as a point, with its own column values", () => {
  const chart = {
    ...table("scatter"),
    encoding: { x: "cost", y: ["gain"], series: null },
    design: { size: { key: "size" }, labels: { points: { key: "name" } } },
  };
  const input = library(chart);
  assert.equal(input.data.length, 3);
  assert.deepEqual(input.data[1], {
    x: 4,
    Gain: 2,
    "col:size": 20,
    "col:name": "Bo",
  });
  const grouped = library({
    ...chart,
    encoding: { x: "cost", y: ["gain"], series: "team" },
  });
  // The library shows a scatter's fields to the reader, so each is the group's name.
  assert.deepEqual(
    grouped.data.map((row) => ("Red" in row ? "Red" : "Blue" in row && "Blue")),
    ["Red", "Red", "Blue"],
  );
  assert.deepEqual(
    grouped.series.map((item) => item.key),
    ["Red", "Blue"],
  );
  assert.deepEqual(
    grouped.series.map((item) => item.label),
    ["Red", "Blue"],
  );
});

test("a heat grid and a ranking read one row per value, the series as rows", () => {
  const heat = library(asForm("heat-grid"));
  assert.deepEqual(heat.fields, { y2: "group" });
  assert.deepEqual(heat.series, [{ key: "value", label: "On-time delivery" }]);
  assert.equal(heat.data.length, 72);
  assert.deepEqual(heat.data[0], { x: "2026-01", group: "North", value: 91 });
  assert.deepEqual(library(asForm("rank-over-time")).fields, { y2: "group" });
  // Without a series column, each value column is a row of the grid.
  const columns = library(table("heat-grid"));
  assert.deepEqual(
    [...new Set(columns.data.map((row) => row.group))],
    ["Cost", "Gain"],
  );
});

test("a distribution groups its values by series", () => {
  const box = library(asForm("box"));
  assert.deepEqual(box.fields, { group: "group" });
  assert.equal(box.data.length, 72);
  const one = library({
    ...table("histogram"),
    encoding: { x: "name", y: ["cost"], series: null },
  });
  assert.deepEqual(one.fields, {});
  assert.deepEqual(one.series, [{ key: "value", label: "Cost" }]);
});

test("a treemap draws a tree: series as groups, x values as tiles", () => {
  const flat = library({
    ...table("treemap"),
    encoding: { x: "name", y: ["size"], series: null },
  });
  assert.deepEqual(flat.fields.hierarchy, {
    name: "Teams",
    children: [
      { name: "Ada", value: 10 },
      { name: "Bo", value: 20 },
      { name: "Cy", value: 30 },
    ],
  });
  const grouped = library({
    ...table("treemap"),
    encoding: { x: "name", y: ["size"], series: "team" },
  });
  assert.deepEqual(
    grouped.fields.hierarchy.children.map((group) => [
      group.name,
      group.children.length,
    ]),
    [
      ["Red", 2],
      ["Blue", 1],
    ],
  );
});

test("two-point rows as dots read every value; candles read four columns in order", () => {
  const rows = library({
    ...table("two-point-rows"),
    encoding: { x: "name", y: ["cost", "gain", "size"], series: null },
  });
  assert.deepEqual(rows.fields, { valueKeys: ["s0", "s1", "s2"] });
  const { chart, diagnostics } = loadChart(`chart: 1
title: Price
form: candlestick
data:
  columns:
    - { key: day, label: Day, type: date }
    - { key: o, label: Open, type: number }
    - { key: h, label: High, type: number }
    - { key: l, label: Low, type: number }
    - { key: c, label: Close, type: number }
  rows:
    - [2026-01-02, 10, 12, 9, 11]
encoding:
  x: day
  y: [o, h, l, c]
parts:
  - { id: chart, kind: chart, width: full }
`);
  assert.deepEqual(diagnostics, []);
  const candles = library(chart);
  assert.deepEqual(candles.data, [
    { x: "2026-01-02", open: 10, high: 12, low: 9, close: 11 },
  ]);
  assert.deepEqual(
    candles.series.map((item) => item.key),
    ["open", "high", "low", "close"],
  );
});

test("the sheet's own line drawing hands the library nothing", () => {
  assert.equal(chartSheetModel(sample()).plot.panels[0].library, null);
});

test("an axis is selectable where its options are read, and shows only its own", () => {
  const bars = table("bars");
  assert.deepEqual(designAxes(bars), ["value", "category"]);
  assert.deepEqual(
    designAxisOptions(bars, "value").map((item) => item.id),
    ["value-axis-title", "grid"],
  );
  assert.deepEqual(
    designAxisOptions(bars, "category").map((item) => item.id),
    ["category-axis-title"],
  );
  // A time axis adds its date labels; a scatter's value axis its scale.
  assert.ok(
    designAxisOptions(asForm("area"), "category").some(
      (item) => item.id === "date-format",
    ),
  );
  assert.ok(
    designAxisOptions(table("scatter"), "value").some(
      (item) => item.id === "value-scale",
    ),
  );
  // No axis on a pie, and none on the line form, which the sheet draws itself.
  assert.deepEqual(designAxes(table("pie")), []);
  assert.deepEqual(designAxes(sample()), []);
  assert.deepEqual(chartSheetModel(bars).form.axes, ["value", "category"]);
  assert.deepEqual(chartSheetModel(sample()).form.axes, []);
});
