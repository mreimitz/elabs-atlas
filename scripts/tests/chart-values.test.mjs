/**
 * DG-554: the values a chart computes from its data and marks (src/spec/chart-values.mjs), on
 * the starter sample (on-time delivery, six regions, twelve months): the figures, the headline
 * placeholders, the series a rule emphasises, and how all of them follow the reference line, the
 * data and the step of the walkthrough.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  CHART_PLACEHOLDERS,
  FIGURE_VALUES,
} from "../../src/spec/chart-schema.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import {
  chartFigure,
  chartPanels,
  chartSeries,
  computeChartValues,
  distinctNames,
  fillChartText,
  formatChartX,
  formatChartNumber,
  resolveChartState,
} from "../../src/spec/chart-values.mjs";

/** The starter, optionally with its text changed before it is read. */
function sample(edit = (text) => text, starter = "figures-and-note") {
  const { chart, diagnostics } = loadChart(edit(CHART_STARTERS[starter]));
  assert.deepEqual(diagnostics, []);
  return chart;
}
const withTarget = (value) =>
  sample((text) => text.replace("value: 90,", `value: ${value},`));

test("the series are read from the series column, in data order", () => {
  const series = chartSeries(sample());
  assert.deepEqual(
    series.map((item) => item.key),
    ["North", "East", "South", "West", "Central", "Islands"],
  );
  assert.equal(series[2].points.length, 12);
  assert.deepEqual(series[2].points[0], { x: "2026-01", y: 90 });
  assert.deepEqual(series[2].points.at(-1), { x: "2026-12", y: 84 });
});

test("the computed values of the sample", () => {
  const values = computeChartValues(sample());
  assert.deepEqual(values, {
    decimals: 0,
    unit: "%",
    series: {
      count: 6,
      keys: ["North", "East", "South", "West", "Central", "Islands"],
    },
    reference: { id: "target", value: 90, label: "Target" },
    below: { count: 2, keys: ["South", "Islands"] },
    lowest: { key: "South", name: "South", value: 84 },
    highest: { key: "North", name: "North", value: 96 },
    average: { last: 548 / 6 },
    gain: { key: "West", name: "West", value: 7 },
    emphasis: { mode: "rule", key: "South", name: "South" },
  });
});

test("moving the reference line from 90 to 94 changes the count from 2 to 4", () => {
  const at90 = computeChartValues(withTarget(90));
  const at94 = computeChartValues(withTarget(94));
  assert.equal(at90.below.count, 2);
  assert.equal(at94.below.count, 4);
  assert.deepEqual(at94.below.keys, ["South", "West", "Central", "Islands"]);
  const headline = (chart, values) =>
    fillChartText(chart.text.headline.text, values);
  assert.deepEqual(headline(withTarget(90), at90), {
    text: "2 of 6 regions ended the year below the 90 % target",
    unresolved: [],
  });
  assert.deepEqual(headline(withTarget(94), at94), {
    text: "4 of 6 regions ended the year below the 94 % target",
    unresolved: [],
  });
  assert.equal(chartFigure(withTarget(90), "below-count").value, "2");
  assert.equal(chartFigure(withTarget(94), "below-count").value, "4");
});

test("the emphasis by rule moves with the reference line and with the data", () => {
  assert.equal(computeChartValues(withTarget(90)).emphasis.key, "South");
  // A value on the line is not below it.
  assert.deepEqual(computeChartValues(withTarget(84)).emphasis, {
    mode: "rule",
    key: null,
    name: null,
  });
  assert.equal(computeChartValues(withTarget(84)).below.count, 0);
  // Islands ends lower than South: the emphasis moves to it.
  const moved = sample((text) =>
    text.replace("[2026-12, Islands, 89]", "[2026-12, Islands, 80]"),
  );
  const values = computeChartValues(moved);
  assert.equal(values.emphasis.key, "Islands");
  assert.deepEqual(values.lowest, {
    key: "Islands",
    name: "Islands",
    value: 80,
  });
});

test("the other emphasis rules and a pick", () => {
  const rule = (name) =>
    computeChartValues(
      sample((text) =>
        text.replace(
          "emphasis: { mode: rule, rule: furthest-below-reference }\ntext:",
          `emphasis: { mode: rule, rule: ${name} }\ntext:`,
        ),
      ),
    ).emphasis.key;
  assert.equal(rule("highest-last"), "North");
  // West gained 7; South lost 6: the largest change in either direction is West.
  assert.equal(rule("largest-change"), "West");
  const pick = sample((text) =>
    text.replace(
      "emphasis: { mode: rule, rule: furthest-below-reference }\ntext:",
      "emphasis: { mode: pick, pick: Central }\ntext:",
    ),
  );
  assert.deepEqual(computeChartValues(pick).emphasis, {
    mode: "pick",
    key: "Central",
    name: "Central",
  });
});

test("the four figures of the sample", () => {
  const chart = sample();
  assert.deepEqual(
    chart.parts
      .filter((part) => part.kind === "figure")
      .map((part) => chartFigure(chart, part.value)),
    [
      { value: "2", label: "of 6 below Target (90 %)" },
      { value: "84 %", label: "Lowest: South" },
      { value: "91 %", label: "Average at the last point" },
      { value: "+7 pp", label: "Largest gain: West" },
    ],
  );
  assert.deepEqual(chartFigure(chart, "highest-last"), {
    value: "96 %",
    label: "Highest: North",
  });
  for (const name of FIGURE_VALUES)
    assert.notEqual(chartFigure(chart, name).value, null, name);
});

test("every placeholder is filled on the sample", () => {
  const chart = sample();
  const values = computeChartValues(chart);
  const text = CHART_PLACEHOLDERS.map((name) => `{${name}}`).join("|");
  assert.deepEqual(fillChartText(text, values), {
    text: "6|90|Target|2|South|84|North|96|91|West|+7|South",
    unresolved: [],
  });
  assert.deepEqual(
    fillChartText(chart.parts.at(-1).text, values).unresolved,
    [],
  );
});

test("a placeholder with no value stays as written and is reported once", () => {
  const chart = sample();
  // Step one of the walkthrough hides the reference line and switches the emphasis off.
  const values = computeChartValues(chart, { step: "step-overview" });
  assert.equal(values.reference, null);
  assert.equal(values.below, null);
  assert.deepEqual(
    fillChartText(
      "{below.count} of {series.count} under {reference.value}; {below.count}; {emphasis.name}; {made.up}; {plain}",
      values,
    ),
    {
      text: "{below.count} of 6 under {reference.value}; {below.count}; {emphasis.name}; {made.up}; {plain}",
      unresolved: [
        "below.count",
        "reference.value",
        "emphasis.name",
        "made.up",
      ],
    },
  );
  assert.deepEqual(
    chartFigure(chart, "below-count", { step: "step-overview" }),
    {
      value: null,
      label: "No reference line is shown",
    },
  );
});

test("a step is a state of the chart: marks, emphasis, panels, focus, series and period", () => {
  const chart = sample();
  assert.deepEqual(resolveChartState(chart), {
    marks: chart.marks,
    emphasis: chart.emphasis,
    panels: chart.panels,
    focus: null,
    series: null,
    period: null,
  });
  assert.deepEqual(
    resolveChartState(chart, "no-such-step"),
    resolveChartState(chart),
  );
  const overview = resolveChartState(chart, "step-overview");
  assert.deepEqual(overview.marks, []);
  assert.equal(overview.emphasis.mode, "off");
  assert.deepEqual(
    overview.panels,
    chart.panels,
    "no override: the chart's panels",
  );
  const target = computeChartValues(chart, { step: "step-target" });
  assert.equal(target.below.count, 2);
  assert.deepEqual(target.emphasis, { mode: "off", key: null, name: null });
  assert.equal(
    computeChartValues(chart, { step: "step-lowest" }).emphasis.key,
    "South",
  );
  const single = sample((text) =>
    text.replace(
      "state: { marks: [], emphasis: { mode: off } }",
      "state: { marks: [], panels: off }",
    ),
  );
  assert.equal(resolveChartState(single, "step-overview").panels, null);
  assert.deepEqual(chartPanels(single, { step: "step-overview" }), []);
});

test("the panel order follows the data or the last values", () => {
  const order = (name) =>
    chartPanels(
      sample((text) => text.replace("order: data,", `order: ${name},`)),
    );
  assert.deepEqual(order("data"), [
    "North",
    "East",
    "South",
    "West",
    "Central",
    "Islands",
  ]);
  assert.deepEqual(order("lowest-last-first"), [
    "South",
    "Islands",
    "Central",
    "West",
    "East",
    "North",
  ]);
  assert.deepEqual(order("highest-last-first"), [
    "North",
    "East",
    "West",
    "Central",
    "Islands",
    "South",
  ]);
});

const WIDE = `chart: 1
title: Two measures
form: line
data:
  columns:
    - { key: week, type: text }
    - { key: plan, label: Plan, type: number }
    - { key: actual, label: Actual, type: number }
  rows:
    - [W1, 1.5, 1.25]
    - [W2, 2, null]
    - [W3, 2.5, 0.75]
    - [W4, null, null]
encoding: { x: week, y: [plan, actual] }
marks:
  - { id: floor, kind: reference-line, value: 1 }
emphasis: { mode: rule, rule: furthest-below-reference }
text:
  headline: { text: "{emphasis.name} ended at {lowest.value}, under {reference.label}" }
parts:
  - { id: chart, kind: chart }
`;

test("without a series column each y column is a series; gaps are left out", () => {
  const { chart, diagnostics } = loadChart(WIDE);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(chartSeries(chart), [
    {
      key: "plan",
      name: "Plan",
      points: [
        { x: "W1", y: 1.5 },
        { x: "W2", y: 2 },
        { x: "W3", y: 2.5 },
      ],
    },
    {
      key: "actual",
      name: "Actual",
      points: [
        { x: "W1", y: 1.25 },
        { x: "W3", y: 0.75 },
      ],
    },
  ]);
  const values = computeChartValues(chart);
  assert.equal(values.decimals, 2);
  assert.equal(values.unit, null);
  assert.deepEqual(values.below, { count: 1, keys: ["actual"] });
  assert.deepEqual(values.emphasis, {
    mode: "rule",
    key: "actual",
    name: "Actual",
  });
  assert.deepEqual(values.gain, { key: "plan", name: "Plan", value: 1 });
  // The reference line has no label: that placeholder cannot be filled.
  assert.deepEqual(fillChartText(chart.text.headline.text, values), {
    text: "Actual ended at 0.75, under {reference.label}",
    unresolved: ["reference.label"],
  });
  assert.deepEqual(chartFigure(chart, "largest-gain"), {
    value: "+1.00",
    label: "Largest gain: Plan",
  });
  assert.deepEqual(chartFigure(chart, "below-count"), {
    value: "1",
    label: "of 2 below the reference line (1.00)",
  });
});

test("a chart with no rows computes nothing and does not throw", () => {
  const { chart, diagnostics } = loadChart(
    WIDE.replace(/ {2}rows:\n(?: {4}- .*\n)+/, "  rows: []\n"),
  );
  assert.deepEqual(diagnostics, []);
  const values = computeChartValues(chart);
  assert.equal(values.lowest, null);
  assert.equal(values.average, null);
  assert.equal(values.gain, null);
  assert.deepEqual(values.below, { count: 0, keys: [] });
  assert.equal(values.emphasis.key, null);
  for (const name of FIGURE_VALUES.filter((value) => value !== "below-count"))
    assert.deepEqual(chartFigure(chart, name), {
      value: null,
      label: "No data",
    });
  assert.deepEqual(fillChartText("{lowest.value}", values).unresolved, [
    "lowest.value",
  ]);
});

test("numbers are written with the chart's decimals; a loss has a minus sign", () => {
  assert.equal(formatChartNumber(91.333, { decimals: 0 }), "91");
  assert.equal(formatChartNumber(91.333, { decimals: 1 }), "91.3");
  assert.equal(formatChartNumber(-6, { decimals: 0 }, { signed: true }), "−6");
  assert.equal(formatChartNumber(7, { decimals: 0 }, { signed: true }), "+7");
  assert.equal(formatChartNumber(0, { decimals: 0 }, { signed: true }), "0");
  assert.equal(formatChartNumber(-0.2, { decimals: 0 }), "0");
});

test("two rows of one name are told apart for drawing, and written alike", () => {
  const chart = (type, rows, rest = {}) => ({
    form: "columns",
    data: {
      columns: [
        { key: "when", label: "When", type },
        { key: "team", label: "Team", type: "text" },
        { key: "hours", label: "Hours", type: "number" },
      ],
      rows,
    },
    encoding: { x: "when", y: ["hours"], series: null },
    panels: null,
    ...rest,
  });
  const rows = [
    ["Q1", "A", 1],
    ["Q1", "B", 2],
    ["Q2", "A", 3],
    ["Q1", "A", 4],
  ];
  const names = (value) => value.data.rows.map(([name]) => name);
  const twice = chart("text", rows);
  const apart = names(distinctNames(twice));
  assert.equal(new Set(apart).size, 4);
  assert.deepEqual(
    apart.map((name) => formatChartX(name, "text")),
    names(twice),
  );
  assert.deepEqual(names(twice), ["Q1", "Q1", "Q2", "Q1"]);
  assert.deepEqual(distinctNames(distinctNames(twice)), distinctNames(twice));
  // One name per series, or per panel, is one place; only a second row of both is another.
  for (const rest of [
    { encoding: { x: "when", y: ["hours"], series: "team" } },
    { panels: { by: "team" } },
  ])
    assert.deepEqual(
      names(distinctNames(chart("text", rows, rest))).map((name, at) =>
        name === rows[at][0] ? "first" : "again",
      ),
      ["first", "first", "first", "again"],
    );
  // Dates and numbers are places on an axis; a grid reads every row as it is.
  const dates = chart("date", [
    ["2026-01", "A", 1],
    ["2026-01", "A", 2],
  ]);
  assert.equal(distinctNames(dates), dates);
  const grid = chart("text", rows, { form: "heat-grid" });
  assert.equal(distinctNames(grid), grid);
});
