/**
 * DG-556: what the editing gestures on a chart store: `window`, the part of the data the chart
 * shows, and `textAt`, where the text of a note stands. The format, the figures, the model of the
 * sheet, the edits and the repair after a change of the data.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { stringify } from "yaml";
import chartSchema from "../../src/spec/chart-json-schema.mjs";
import { loadChart, serializeChart } from "../../src/spec/chart-source.mjs";
import {
  chartFigure,
  resolveChartState,
} from "../../src/spec/chart-values.mjs";
import * as edit from "../../src/chart/chart-edit.mjs";
import { chartSheetModel } from "../../src/chart/chart-sheet-model.mjs";

const source = (more = {}) => ({
  chart: 1,
  title: "Orders",
  form: "line",
  data: {
    columns: [
      { key: "month", label: "Month", type: "date" },
      { key: "shop", label: "Shop", type: "text" },
      { key: "orders", label: "Orders", type: "number" },
    ],
    rows: [
      ["2026-01", "North", 10],
      ["2026-01", "South", 900],
      ["2026-02", "North", 20],
      ["2026-02", "South", 80],
      ["2026-03", "North", 30],
      ["2026-03", "South", 70],
      ["2026-04", "North", 35],
      ["2026-04", "South", 60],
    ],
  },
  encoding: { x: "month", y: "orders", series: "shop" },
  parts: [{ id: "chart", kind: "chart", width: "full" }],
  steps: [
    { id: "one", title: "One" },
    { id: "two", title: "Two" },
  ],
  ...more,
});
const load = (value) => loadChart(stringify(value));
function ok(value) {
  const { chart, diagnostics } = load(value);
  assert.deepEqual(diagnostics, []);
  return chart;
}
const codes = (value) =>
  load(value).diagnostics.map((item) => [item.code, item.path]);
const done = (result) => {
  assert.deepEqual(result.diagnostics, []);
  return result.chart;
};
const note = (textAt) => ({
  id: "why",
  kind: "note",
  at: { x: "2026-03", series: "North" },
  text: "A new shop",
  ...(textAt ? { textAt } : {}),
});
const xs = (chart, options) => chartSheetModel(chart, options).plot.x.values;
const top = (chart, options) =>
  chartSheetModel(chart, options).plot.panels[0].y.domain.at(-1);

test("the format reads, writes and checks the window and the place of a note's text", () => {
  const value = source({
    window: { from: "2026-02" },
    marks: [note({ x: "2026-02-15", y: 55 })],
  });
  const chart = ok(value);
  assert.deepEqual(chart.window, { from: "2026-02", to: null });
  assert.deepEqual(chart.marks[0].textAt, { x: "2026-02-15", y: 55 });
  assert.deepEqual(loadChart(serializeChart(chart)).chart, chart);
  const validate = new Ajv2020({ strict: false }).compile(chartSchema);
  assert.equal(validate(value), true, JSON.stringify(validate.errors));

  const plain = ok(source({ marks: [note()] }));
  assert.equal("window" in plain, false);
  assert.equal("textAt" in plain.marks[0], false);

  assert.deepEqual(codes(source({ window: {} })), [["missing-prop", "window"]]);
  assert.deepEqual(codes(source({ window: { from: "2025-01" } })), [
    ["unknown-reference", "window.from"],
  ]);
  assert.equal(
    codes(source({ window: { from: "2026-03", to: "2026-02" } })).length,
    1,
  );
  assert.deepEqual(
    codes(source({ marks: [note({ x: "soon", y: "high" })] })).map(
      ([, path]) => path,
    ),
    ["marks[0].textAt.y", "marks[0].textAt.x"],
  );
});

test("the chart and a step without a period of its own show the window, and the axis fits it", () => {
  const chart = ok(source({ window: { from: "2026-02", to: "2026-03" } }));
  assert.deepEqual(xs(chart), ["2026-02", "2026-03"]);
  assert.deepEqual(xs(chart, { step: "one" }), ["2026-02", "2026-03"]);
  assert.ok(top(chart) < 200, "900 in January is not on the axis");
  assert.ok(top(ok(source())) >= 900);

  const wide = done(
    edit.setStepState(chart, "two", { period: { from: null, to: null } }),
  );
  assert.deepEqual(wide.steps[1].state.period, { from: "2026-01", to: null });
  assert.equal(xs(wide, { step: "two" }).length, 4);
  assert.ok(top(wide) >= 900, "one axis for the chart and all of its steps");
  assert.equal(top(wide), top(wide, { step: "two" }));
});

test("a figure says what the window shows", () => {
  const all = ok(source());
  const some = ok(source({ window: { to: "2026-02" } }));
  const value = (chart, options) =>
    chartFigure(chart, "latest", { series: "North", ...options }).value;
  assert.match(value(all), /35/);
  assert.match(value(some), /20/);
  assert.match(value(some, { at: "2026-04" }), /35/, "a step can show more");
});

test("the window is set, opened at the edges of the data, and cleared", () => {
  const chart = ok(source());
  const set = (window, from = chart) => done(edit.setWindow(from, window));
  const some = set({ from: "2026-02", to: "2026-03" });
  assert.deepEqual(some.window, { from: "2026-02", to: "2026-03" });
  assert.deepEqual(set({ from: "2026-01", to: "2026-03" }).window, {
    from: null,
    to: "2026-03",
  });
  assert.equal("window" in set({ from: "2026-01", to: "2026-04" }), false);
  assert.equal("window" in set(null, some), false);
  assert.equal(
    edit.setWindow(chart, { from: "1999-01", to: null }).chart,
    null,
  );

  // A step that shows what the chart shows follows the chart.
  const step = done(
    edit.setStepState(some, "one", {
      period: { from: "2026-02", to: "2026-03" },
    }),
  );
  assert.equal(step.steps[0].state.period, null);
  assert.deepEqual(resolveChartState(step, "one").period, some.window);
});

test("a new mark starts where the chart shows it", () => {
  const chart = ok(source({ window: { to: "2026-02" } }));
  const added = done(edit.addMark(chart, "note")).marks[0];
  assert.equal(added.at.x, "2026-02");
  assert.equal(done(edit.addMark(chart, "reference-line")).marks[0].value, 50);
});

test("the text of a note is moved and given back to the drawing", () => {
  const chart = ok(source({ marks: [note()] }));
  const placed = { x: "2026-02", y: 400 };
  const moved = done(edit.setMark(chart, "why", { textAt: placed }));
  assert.deepEqual(moved.marks[0].textAt, placed);
  assert.deepEqual(
    chartSheetModel(moved).plot.panels[0].marks.notes[0].textAt,
    placed,
  );
  const pointed = done(edit.setMark(moved, "why", { at: { x: "2026-04" } }));
  assert.deepEqual(pointed.marks[0].textAt, placed, "only the end moved");
  const back = done(edit.setMark(moved, "why", { textAt: null }));
  assert.equal("textAt" in back.marks[0], false);
});

test("data that no longer fits drops the window and the place of the text", () => {
  const chart = ok(
    source({
      window: { from: "2026-02" },
      marks: [note({ x: "2026-02", y: 5 })],
    }),
  );
  const rows = chart.data.rows.filter((row) => row[0] !== "2026-02");
  const fewer = done(
    edit.repairChart({ ...chart, data: { ...chart.data, rows } }),
  );
  assert.equal("window" in fewer, false);
  assert.deepEqual(
    fewer.marks[0].textAt,
    { x: "2026-02", y: 5 },
    "a free date",
  );

  const typed = done(edit.setColumnType(chart, 0, "text"));
  assert.deepEqual(typed.marks[0]?.textAt, { x: "2026-02", y: 5 });
  const asText = done(
    edit.repairChart({ ...typed, data: { ...typed.data, rows } }),
  );
  assert.equal("textAt" in asText.marks[0], false, "no such place on the axis");
});
