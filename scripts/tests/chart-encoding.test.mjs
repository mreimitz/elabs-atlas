/**
 * DG-555: the columns a chart draws as settings. The edit that sets them (`setEncoding`), the
 * words each form gives its roles (`encodingRoles`), the drawing options that name a column
 * (chart-design-options.mjs, `column` options), and the shape the sheet hands the chart
 * library so that the encoding and those options draw (`libraryInput`).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { CHART_FORMS } from "../../src/spec/chart-schema.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import {
  CHART_FORM_STARTERS,
  CHART_STARTERS,
} from "../../src/spec/chart-starters.mjs";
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
import {
  setColumnRole,
  setDesign,
  setEncoding,
} from "../../src/chart/chart-edit.mjs";
import { columnRoles, encodingRoles } from "../../src/chart/chart-encoding.mjs";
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
});

test("key figures read a name and a value, with the value to compare as a second one (DG-557)", () => {
  const roles = encodingRoles(table("key-figure"));
  assert.equal(roles.x.label, "Figures");
  assert.equal(roles.y.many, true);
  assert.match(roles.y.help, /second/);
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
      {
        // The library draws tiles inside a group only.
        name: "Size",
        children: [
          { name: "Ada", value: 10 },
          { name: "Bo", value: 20 },
          { name: "Cy", value: 30 },
        ],
      },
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
  // No axis on a pie; the line form, which the sheet draws itself, has both (DG-556).
  assert.deepEqual(designAxes(table("pie")), []);
  assert.deepEqual(designAxes(sample()), ["value"]);
  assert.deepEqual(designAxes({ ...sample(), panels: null }), [
    "value",
    "category",
  ]);
  assert.deepEqual(chartSheetModel(bars).form.axes, ["value", "category"]);
  assert.deepEqual(chartSheetModel(sample()).form.axes, ["value"]);
});

// ---------------------------------------------------------------- columnRoles, setColumnRole

/** The roles a column plays, by its key: `{ name: "Categories", cost: "Values" }`. */
const uses = (chart) =>
  Object.fromEntries(
    columnRoles(chart).map(({ key, roles }) => [
      key,
      roles
        .filter((role) => role.on)
        .map((role) => role.label)
        .join(", "),
    ]),
  );
const offered = (chart, key) =>
  columnRoles(chart)
    .find((column) => column.key === key)
    .roles.map((role) => role.label);
const place = (chart, key) =>
  chart.data.columns.findIndex((column) => column.key === key);
const give = (chart, key, role, on = true) =>
  setColumnRole(chart, place(chart, key), role, on);

test("DG-559 columnRoles: each column lists its uses in the form's words", () => {
  const bars = table("bars");
  assert.deepEqual(uses(bars), {
    name: "Categories",
    team: "",
    cost: "Values",
    gain: "Values",
    size: "",
  });
  assert.deepEqual(offered(bars, "team"), [
    "Categories",
    "Bars",
    "Colour",
    "Grouping",
  ]);
  assert.deepEqual(offered(bars, "size"), [
    "Categories",
    "Values",
    "Colour",
    "Comparison",
  ]);
  // The x column does not name the series or hold the values as well.
  assert.deepEqual(offered(bars, "name"), ["Categories", "Colour", "Grouping"]);
  const dots = table("scatter");
  assert.deepEqual(offered(dots, "team"), [
    "Horizontal",
    "Groups",
    "Colour",
    "Point labels",
    "Shape",
  ]);
  assert.deepEqual(offered(dots, "size"), [
    "Horizontal",
    "Vertical",
    "Colour",
    "Size",
  ]);
});

test("DG-559 columnRoles: every drawn form names its roles without a trailing from, and a card chart has none", () => {
  for (const option of DESIGN_OPTIONS.filter((item) => item.kind === "column"))
    for (const draws of option.draws) {
      const form = CHART_FORMS.find((item) => item.draws === draws);
      const chart = table(form.id);
      const role = columnRoles(chart)
        .flatMap((column) => column.roles)
        .find((item) => item.id === option.id);
      assert.ok(role, `${option.id} in ${form.id}`);
      assert.notEqual(role.label, option.label, "a short name of its own");
    }
  for (const form of CHART_FORMS) {
    if (!form.draws || form.draws === "card") continue;
    // DG-565: a tree needs rows that hang together, a flow or network rows of links; their own
    // samples have them.
    const own = CHART_FORM_STARTERS[form.id];
    const columns = columnRoles(
      ["driver-tree", "tree", "flow", "network"].includes(form.id)
        ? loadChart(own).chart
        : table(form.id),
    );
    for (const { roles } of columns)
      for (const role of roles) assert.doesNotMatch(role.label, / from$/);
  }
  for (const text of Object.values(CHART_CARD_STARTERS)) {
    const card = loadChart(text).chart;
    assert.ok(card);
    assert.equal(columnRoles(card), null, card.form);
    assert.equal(setColumnRole(card, 0, "x", true).chart, null, card.form);
  }
});

test("DG-559 setColumnRole: one use moves from its column, several keep the data's order", () => {
  const chart = table("bars");
  const x = give(chart, "team", "x").chart;
  assert.equal(x.encoding.x, "team");
  assert.deepEqual(
    x.encoding,
    setEncoding(chart, { x: "team" }).chart.encoding,
  );
  // Taken out and given back, a value column returns to its place.
  const one = give(chart, "cost", "y", false).chart;
  assert.deepEqual(one.encoding.y, ["gain"]);
  assert.deepEqual(give(one, "cost", "y").chart.encoding.y, ["cost", "gain"]);
  assert.deepEqual(give(chart, "size", "y").chart.encoding.y, [
    "cost",
    "gain",
    "size",
  ]);
  // With a column that names the series, one value column is read: another replaces it.
  const series = give(chart, "team", "series").chart;
  assert.deepEqual(series.encoding, { x: "name", y: ["cost"], series: "team" });
  assert.deepEqual(give(series, "size", "y").chart.encoding.y, ["size"]);
  assert.equal(
    give(series, "team", "series", false).chart.encoding.series,
    null,
  );
  // A form that reads one value column replaces it too.
  const pie = give(table("pie"), "size", "y").chart;
  assert.deepEqual(pie.encoding.y, ["size"]);
  // The chart given is not changed.
  assert.deepEqual(chart, table("bars"));
});

test("DG-559 setColumnRole: a drawing option is a use beside the others", () => {
  const chart = give(table("bars"), "name", "colour-by").chart;
  assert.equal(uses(chart).name, "Categories, Colour");
  assert.deepEqual(chart.design, { colorBy: { key: "name" } });
  const moved = give(chart, "team", "colour-by").chart;
  assert.equal(uses(moved).name, "Categories");
  assert.equal(uses(moved).team, "Colour");
  assert.equal(give(moved, "team", "colour-by", false).chart.design, null);
});

test("DG-559 setColumnRole: the x column and the last value column stay, and a use the form does not have is refused", () => {
  const chart = give(table("bars"), "gain", "y", false).chart;
  const fixed = columnRoles(chart).flatMap(({ key, roles }) =>
    roles.filter((role) => role.fixed).map((role) => `${key} ${role.id}`),
  );
  assert.deepEqual(fixed, ["name x", "cost y"]);
  const x = give(chart, "name", "x", false);
  assert.equal(x.chart, null);
  assert.match(x.diagnostics[0].message, /needs Categories/);
  assert.equal(give(chart, "cost", "y", false).chart, null);
  assert.equal(give(chart, "team", "y").chart, null);
  assert.equal(give(chart, "team", "size-by").chart, null);
  assert.equal(setColumnRole(chart, 9, "x", true).chart, null);
  // What a column already does, or does not do, is no change.
  assert.deepEqual(give(chart, "cost", "y").chart, chart);
});
