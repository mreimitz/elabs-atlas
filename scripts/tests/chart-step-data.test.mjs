/**
 * DG-558 (milestone 1): a step of the walkthrough can show some of the series (`state.series`) and
 * one period (`state.period`). The format reads, refuses and writes both, the edits keep them and
 * drop what the data no longer holds, the sheet draws only what the step shows while the value axis
 * and the colours stay, and the MCP operations set them.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-step-data.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { parse, stringify } from "yaml";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import chartSchema from "../../src/spec/chart-json-schema.mjs";
import { loadChart, serializeChart } from "../../src/spec/chart-source.mjs";
import { resolveChartState } from "../../src/spec/chart-values.mjs";
import * as edit from "../../src/chart/chart-edit.mjs";
import { chartSheetModel } from "../../src/chart/chart-sheet-model.mjs";
import { applyChartOperations } from "../../server/managed/chart-operations.mjs";

const source = (state = {}, more = {}) => ({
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
      ["2026-01", "South", 90],
      ["2026-01", "West", 30],
      ["2026-02", "North", 20],
      ["2026-02", "South", 80],
      ["2026-02", "West", 40],
      ["2026-03", "North", 30],
      ["2026-03", "South", 70],
      ["2026-03", "West", 50],
      ["2026-04", "North", 35],
      ["2026-04", "South", 60],
      ["2026-04", "West", 55],
    ],
  },
  encoding: { x: "month", y: "orders", series: "shop" },
  parts: [{ id: "chart", kind: "chart", width: "full" }],
  steps: [{ id: "one", title: "One", state }, { id: "two" }],
  ...more,
});
const load = (value) => loadChart(stringify(value));
function ok(value) {
  const { chart, diagnostics } = load(value);
  assert.deepEqual(diagnostics, []);
  return chart;
}
const found = (value) =>
  load(value).diagnostics.map((item) => [item.code, item.path]);
const done = (result) => {
  assert.deepEqual(result.diagnostics, []);
  return result.chart;
};
const keys = (plot) =>
  plot.panels.flatMap((panel) => panel.series.map((item) => item.key));

test("the format reads, resolves and writes the series and the period of a step", () => {
  const state = {
    series: ["North", "West"],
    period: { from: "2026-02", to: "2026-03" },
  };
  const chart = ok(source(state));
  assert.deepEqual(chart.steps[0].state.series, state.series);
  assert.deepEqual(chart.steps[0].state.period, state.period);
  assert.equal(chart.steps[1].state.series, null);
  assert.equal(chart.steps[1].state.period, null);
  assert.deepEqual(parse(serializeChart(chart)).steps[0].state, state);
  assert.equal(parse(serializeChart(chart)).steps[1].state, undefined);
  assert.deepEqual(resolveChartState(chart, "one").series, state.series);
  assert.deepEqual(resolveChartState(chart, "one").period, state.period);
  assert.equal(resolveChartState(chart).series, null);
  assert.equal(resolveChartState(chart).period, null);
  const open = ok(source({ period: { from: "2026-03" } }));
  assert.deepEqual(open.steps[0].state.period, { from: "2026-03", to: null });
  assert.deepEqual(parse(serializeChart(open)).steps[0].state.period, {
    from: "2026-03",
  });
});

test("a series or an x value the data does not hold, and an empty choice, are refused", () => {
  const at = "steps[0].state";
  for (const [state, expected] of [
    [{ series: ["East"] }, ["unknown-reference", `${at}.series[0]`]],
    [{ series: [] }, ["missing-prop", `${at}.series`]],
    [{ series: "North" }, ["wrong-type", `${at}.series`]],
    [
      { period: { from: "2025-01" } },
      ["unknown-reference", `${at}.period.from`],
    ],
    [{ period: {} }, ["missing-prop", `${at}.period`]],
    [{ period: "2026-01" }, ["wrong-type", `${at}.period`]],
    [
      { period: { from: "2026-03", to: "2026-02" } },
      ["out-of-range", `${at}.period.to`],
    ],
    [
      { period: { from: "2026-03", until: "2026-04" } },
      ["unknown-prop", `${at}.period.until`],
    ],
  ])
    assert.deepEqual(found(source(state)), [expected], JSON.stringify(state));
  const card = parse(CHART_CARD_STARTERS.pace);
  for (const key of ["series", "period"]) {
    card.steps = [{ id: "one", state: { [key]: [] } }];
    assert.deepEqual(found(card), [["unknown-prop", `steps[0].state.${key}`]]);
  }
});

test("the JSON Schema takes both in a drawn chart only", () => {
  const validate = new Ajv2020({ strict: false }).compile(chartSchema);
  const state = { series: ["North"], period: { from: "2026-02" } };
  assert.equal(validate(source(state)), true);
  assert.equal(validate(source({ series: [] })), false);
  assert.equal(validate(source({ period: {} })), false);
  const card = parse(CHART_CARD_STARTERS.pace);
  card.steps = [{ id: "one", state: { series: ["North"] } }];
  assert.equal(validate(card), false);
});

test("a step draws only its series and its period; the axis, the keys and the words stay", () => {
  const value = source(
    { series: ["North", "West"], period: { from: "2026-02", to: "2026-03" } },
    {
      text: { headline: { text: "{highest.name} is highest" } },
      marks: [
        { id: "early", kind: "range", from: "2026-01", to: "2026-02" },
        { id: "late", kind: "range", from: "2026-04", to: "2026-04" },
        { id: "gone", kind: "note", at: { x: "2026-04" }, text: "Later" },
        {
          id: "hid",
          kind: "note",
          at: { x: "2026-02", series: "South" },
          text: "Hidden",
        },
        {
          id: "kept",
          kind: "note",
          at: { x: "2026-02", series: "West" },
          text: "Here",
        },
      ],
    },
  );
  const chart = ok(value);
  const whole = chartSheetModel(chart);
  const step = chartSheetModel(chart, { step: "one" });
  const [all, some] = [whole.plot.panels[0], step.plot.panels[0]];
  assert.deepEqual(step.plot.x.values, ["2026-02", "2026-03"]);
  assert.deepEqual(
    some.series.map((item) => [item.key, item.dataKey]),
    [
      ["North", "s0"],
      ["West", "s2"],
    ],
  );
  assert.deepEqual(some.data, [
    { x: "2026-02", s0: 20, s2: 40 },
    { x: "2026-03", s0: 30, s2: 50 },
  ]);
  assert.deepEqual(some.y, all.y, "the value axis is the whole chart's");
  assert.equal(step.headline.text, "South is highest");
  assert.deepEqual(
    some.marks.ranges.map((item) => [item.id, item.from, item.to]),
    [["early", "2026-02", "2026-02"]],
    "a period is cut at the edge of what shows",
  );
  assert.deepEqual(
    some.marks.notes.map((item) => item.id),
    ["kept"],
  );
  assert.doesNotMatch(some.description, /South/);
  assert.deepEqual(chartSheetModel(chart, { step: "two" }).plot, whole.plot);
});

test("text on x keeps the order of the data", () => {
  const value = source({ period: { from: "b", to: "a" } });
  value.data.columns[0] = { key: "month", label: "Stage", type: "text" };
  for (const [index, row] of value.data.rows.entries())
    row[0] = ["c", "b", "a", "d"][Math.floor(index / 3)];
  assert.deepEqual(chartSheetModel(ok(value), { step: "one" }).plot.x.values, [
    "b",
    "a",
  ]);
});

test("nothing is emphasised when the step hides the emphasised series", () => {
  const value = source(
    { series: ["North", "West"] },
    { emphasis: { mode: "pick", pick: "South" } },
  );
  const chart = ok(value);
  assert.equal(chartSheetModel(chart).plot.emphasis.key, "South");
  const { plot } = chartSheetModel(chart, { step: "one" });
  assert.equal(plot.emphasis.key, null);
  assert.deepEqual(
    plot.panels[0].series.map((item) => item.tone),
    ["plain", "plain"],
  );
});

test("a panel without a series of the step is left out", () => {
  const chart = ok(
    source({ series: ["West"] }, { panels: { by: "shop", sharedScale: true } }),
  );
  const whole = chartSheetModel(chart).plot;
  const { plot } = chartSheetModel(chart, { step: "one" });
  assert.equal(whole.panels.length, 3);
  assert.deepEqual(
    plot.panels.map((panel) => panel.key),
    ["West"],
  );
  assert.deepEqual(plot.panels[0].y, whole.panels[0].y);
});

test("a library drawing keeps its value range and its colours at every step", () => {
  for (const [form, high] of [
    ["columns", 90],
    ["bars", 90],
    ["area", 90],
    ["stacked-bars", 145],
    ["stacked-area", 145],
  ]) {
    const chart = ok(source({ series: ["West"] }, { form }));
    const whole = chartSheetModel(chart).plot.panels[0];
    const step = chartSheetModel(chart, { step: "one" }).plot.panels[0];
    assert.equal(whole.range[0], 0, form);
    assert.ok(whole.range[1] >= high && whole.range[1] < high * 1.5, form);
    assert.deepEqual(step.range, whole.range, form);
    assert.deepEqual(
      step.library.series,
      [{ key: "West", label: "West", color: "var(--chart-3)" }],
      form,
    );
    const plain = chartSheetModel(ok(source({}, { form }))).plot.panels[0];
    assert.deepEqual(
      plain.range,
      form === "stacked-area" ? whole.range : null,
      `${form}: without such a step the library chooses its axis, not for a stack of areas`,
    );
  }
});

test("an emphasis greys the other series of a library drawing, with or without such a step", () => {
  const GREY = "var(--chart-900)";
  // The emphasised series has the colour of the emphasis, not its own (DG-562).
  const EMPHASIS = "var(--chart-901)";
  const colours = (chart, step) =>
    chartSheetModel(chart, { step }).plot.panels[0].library.series.map(
      (item) => item.color,
    );
  for (const form of ["columns", "bars", "area", "stacked-bars", "scatter"]) {
    const south = { mode: "pick", pick: "South" };
    const grey = [GREY, EMPHASIS, GREY];
    const all = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)"];
    const authored = ok(source({}, { form, emphasis: south }));
    assert.deepEqual(colours(authored), grey, form);
    const atStep = ok(source({ emphasis: south }, { form }));
    assert.deepEqual(colours(atStep), all, form);
    assert.deepEqual(colours(atStep, "one"), grey, form);
    const none = ok(source({}, { form }));
    assert.deepEqual(colours(none), [undefined, undefined, undefined], form);
  }
});

test("a scatter draws the rows of the step's series and period", () => {
  const value = source(
    { series: ["West"], period: { from: 2, to: 3 } },
    { form: "scatter" },
  );
  value.data.columns[0] = { key: "month", label: "Size", type: "number" };
  for (const row of value.data.rows) row[0] = Number(row[0].slice(-1));
  const { library } = chartSheetModel(ok(value), { step: "one" }).plot
    .panels[0];
  assert.deepEqual(
    library.data
      .filter((row) => Object.keys(row).length > 1)
      .map((row) => [row.x, row.West]),
    [
      [2, 40],
      [3, 50],
    ],
  );
  assert.ok(library.data.every((row) => row.x >= 2 && row.x <= 3));
});

test("y columns as series: the fields stay with their column", () => {
  const value = source({ series: ["b"] }, { form: "scatter" });
  value.data = {
    columns: [
      { key: "x", label: "X", type: "number" },
      { key: "a", label: "A", type: "number" },
      { key: "b", label: "B", type: "number" },
    ],
    rows: [
      [1, 5, 50],
      [2, 6, 60],
    ],
  };
  value.encoding = { x: "x", y: ["a", "b"] };
  const { library } = chartSheetModel(ok(value), { step: "one" }).plot
    .panels[0];
  assert.deepEqual(library.data, [
    { x: 1, B: 50 },
    { x: 2, B: 60 },
  ]);
});

test("a form without such an axis draws all of it", () => {
  const chart = ok(
    source(
      { series: ["West"], period: { from: "2026-04" } },
      { form: "radar" },
    ),
  );
  const plot = chartSheetModel(chart, { step: "one" }).plot;
  assert.deepEqual(keys(plot), ["North", "South", "West"]);
  assert.equal(plot.x.values.length, 4);
});

test("parts: one series alone stays, the others follow the step, the key names what is drawn", () => {
  const chart = ok(
    source(
      { series: ["West"], period: { from: "2026-03" } },
      {
        parts: [
          { id: "chart", kind: "chart", width: "full" },
          { id: "north", kind: "chart", width: "third", series: "North" },
          { id: "cols", kind: "chart", width: "two-thirds", form: "columns" },
        ],
      },
    ),
  );
  const model = chartSheetModel(chart, { step: "one" });
  const view = (id) => model.parts.find((part) => part.id === id).view.plot;
  assert.deepEqual(keys(view("chart")), ["West"]);
  assert.deepEqual(keys(view("north")), ["North"]);
  assert.deepEqual(keys(view("cols")), ["West"]);
  for (const id of ["chart", "north", "cols"])
    assert.deepEqual(view(id).x.values, ["2026-03", "2026-04"], id);
  assert.deepEqual(
    model.linked.series.map((item) => [item.key, item.shown]),
    [
      ["North", true],
      ["South", false],
      ["West", true],
    ],
  );
  assert.equal(
    view("cols").panels[0].library.series[0].color,
    "var(--chart-3)",
  );
});

test("the edits store what differs, start a new step from what shows, and repair", () => {
  const chart = ok(source());
  const set = (state, from = chart) =>
    done(edit.setStepState(from, "one", state));
  const some = set({ series: ["West", "North"], period: { from: "2026-02" } });
  assert.deepEqual(some.steps[0].state.series, ["North", "West"]);
  assert.deepEqual(some.steps[0].state.period, { from: "2026-02", to: null });
  assert.deepEqual(
    set({ marks: [] }, some).steps[0].state.series,
    ["North", "West"],
    "another change keeps them",
  );
  const added = done(
    edit.addStep(some, edit.shownState(some, "one"), { after: "one" }),
  );
  assert.deepEqual(added.steps[1].state.series, ["North", "West"]);
  assert.deepEqual(added.steps[1].state.period, { from: "2026-02", to: null });
  const back = set(
    { series: ["North", "South", "West"], period: { from: null, to: null } },
    some,
  );
  assert.equal(back.steps[0].state.series, null);
  assert.equal(back.steps[0].state.period, null);
  assert.equal(edit.setStepState(chart, "one", { series: [] }).chart, null);

  const without = (predicate) =>
    edit.repairChart({
      ...some,
      data: { ...some.data, rows: some.data.rows.filter(predicate) },
    });
  assert.deepEqual(
    done(without((row) => row[1] !== "North")).steps[0].state.series,
    ["West"],
  );
  assert.equal(
    done(without((row) => row[1] === "South")).steps[0].state.series,
    null,
  );
  assert.equal(
    done(without((row) => row[0] !== "2026-02")).steps[0].state.period,
    null,
  );
});

test("the operations set and clear both, and refuse them in a card chart", () => {
  const run = (text, operation) => {
    const result = applyChartOperations(text, [operation]);
    assert.equal(result.ok, true, result.message);
    return { text: result.text, steps: ok(parse(result.text)).steps };
  };
  const text = stringify(source());
  const set = run(text, {
    op: "setStep",
    id: "one",
    set: { series: ["West"], period: { from: "2026-03", to: "2026-04" } },
  });
  assert.deepEqual(set.steps[0].state.series, ["West"]);
  assert.deepEqual(set.steps[0].state.period, {
    from: "2026-03",
    to: "2026-04",
  });
  const cleared = run(set.text, {
    op: "setStep",
    id: "one",
    set: { series: null, period: null },
  });
  assert.equal(cleared.steps[0].state.series, null);
  assert.equal(cleared.steps[0].state.period, null);
  const added = run(text, {
    op: "addStep",
    step: { id: "new", period: { to: "2026-02" } },
  });
  assert.deepEqual(added.steps.at(-1).state.period, {
    from: null,
    to: "2026-02",
  });
  for (const [from, set, reason] of [
    [text, { series: "West" }, "bad-argument"],
    [text, { period: "2026-01" }, "bad-argument"],
    [text, { series: ["East"] }, "invalid"],
  ]) {
    const result = applyChartOperations(from, [
      { op: "setStep", id: "one", set },
    ]);
    assert.equal(result.reason, reason, JSON.stringify(set));
  }
  const cards = applyChartOperations(CHART_CARD_STARTERS.pace, [
    { op: "addStep", step: { id: "one", series: ["West"] } },
  ]);
  assert.equal(cards.reason, "bad-argument");
});
