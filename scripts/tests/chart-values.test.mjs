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
  panelChartValues,
  formatChartNumber,
  headlineSuggestions,
  resolveChartState,
  SUGGESTIONS_MAX,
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
    emphasis: {
      mode: "rule",
      key: "South",
      keys: ["South"],
      marks: [],
      name: "South",
      point: null,
      at: null,
    },
    // DG-563: one series is the subject of a text, here the one the rule emphasises.
    largest: { key: "North", name: "North", value: 96, at: "Dec 2026" },
    smallest: { key: "South", name: "South", value: 84, at: "Dec 2026" },
    latest: { key: "South", name: "South", value: 84, at: "Dec 2026" },
    change: {
      key: "South",
      value: -6,
      percent: null,
      from: "Jan 2026",
      text: "fell by 6 pp",
    },
    gap: { key: "South", value: -6, text: "6 pp below Target" },
    contributor: null,
    points: null,
    // DG-565: only a driver tree has a largest driver.
    driver: null,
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
    keys: [],
    marks: [],
    name: null,
    point: null,
    at: null,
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
    keys: ["Central"],
    marks: [],
    name: "Central",
    point: null,
    at: null,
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
  // A sum of delivery rates means nothing, so no region is the largest part of it.
  for (const name of FIGURE_VALUES)
    assert.equal(
      chartFigure(chart, name).value === null,
      name === "contributor",
      name,
    );
});

test("every placeholder that has a value on the sample is filled", () => {
  const chart = sample();
  const values = computeChartValues(chart);
  // Rates do not add up, and several series have no single list of values to count.
  const none = [
    // Nothing on the sample sets one point apart.
    "emphasis.value",
    "emphasis.at",
    "change.percent",
    "contributor.name",
    "contributor.value",
    "contributor.share",
    "values.count",
    "values.below",
    // DG-565: the sample is no driver tree.
    "driver.name",
    "driver.effect",
    "driver.top",
  ];
  const text = CHART_PLACEHOLDERS.map((name) => `{${name}}`).join("|");
  assert.deepEqual(fillChartText(text, values).unresolved, none);
  assert.equal(
    CHART_PLACEHOLDERS.filter((name) => !none.includes(name))
      .map((name) => fillChartText(`{${name}}`, values).text)
      .join("|"),
    "6|90|Target|2|South|84|North|96|91|West|+7|South|North|96|Dec 2026|South|84|Dec 2026|South|84|Dec 2026|fell by 6 pp|−6|Jan 2026|6 pp below Target|−6",
  );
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
    open: null,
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
  assert.deepEqual(target.emphasis, {
    mode: "off",
    key: null,
    keys: [],
    marks: [],
    name: null,
    point: null,
    at: null,
  });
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

test("DG-563: a panel's values are those of its own data, and name the panel", () => {
  const chart = sample();
  const north = chartSeries(chart).find((item) => item.key === "North");
  const values = panelChartValues(chart, "North");
  assert.equal(values.series.count, 1);
  assert.equal(values.latest.name, "North");
  assert.equal(values.latest.value, north.points.at(-1).y);
  assert.equal(
    fillChartText("{panel.name}: {latest.value}", values).text,
    `North: ${north.points.at(-1).y}`,
  );
  // The name a panel's title writes can differ from its key.
  assert.equal(
    panelChartValues(chart, "North", { name: "Region North" }).panel.name,
    "Region North",
  );
  // The whole chart has no panel to name: the placeholder stays and is reported.
  assert.deepEqual(
    fillChartText("{panel.name}", computeChartValues(chart)).unresolved,
    ["panel.name"],
  );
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
    keys: ["actual"],
    marks: [],
    name: "Actual",
    point: null,
    at: null,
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

test("DG-563: a panel of wide data is one value column", () => {
  const { chart } = loadChart(WIDE);
  const values = panelChartValues(chart, "actual", { name: "Actual" });
  assert.equal(values.series.count, 1);
  assert.equal(values.latest.value, 0.75);
  assert.equal(
    fillChartText("{panel.name} {latest.value}", values).text,
    "Actual 0.75",
  );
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

/** A chart of one value per name, or with `rows` of three cells one per month and name. */
function small({ form = "bars", unit = "", rows, marks = "", extra = "" }) {
  const series = rows[0].length === 3;
  const { chart, diagnostics } = loadChart(`chart: 1
title: Small
form: ${form}
${extra}data:
  columns:
    - { key: at, type: ${series ? "date" : "text"}, label: At }
${series ? "    - { key: who, type: text, label: Who }\n" : ""}    - { key: cost, type: number, label: Cost${unit ? `, unit: "${unit}"` : ""} }
  rows:
${rows.map((row) => `    - [${row.join(", ")}]`).join("\n")}
encoding: { x: at, y: [cost]${series ? ", series: who" : ""} }
${marks}parts:
  - { id: main, kind: chart }
`);
  assert.deepEqual(
    diagnostics.filter((item) => item.severity === "error"),
    [],
  );
  return chart;
}
const say = (chart, text) => fillChartText(text, computeChartValues(chart));
const said = (chart, text) => say(chart, text).text;
const LINE = `marks:
  - { id: goal, kind: reference-line, value: 20, label: Goal }
`;

test("DG-563: a chart of one value per name says its largest, smallest and largest part", () => {
  const sites = small({
    rows: [
      ["Berlin", 30],
      ["Lyon", 12],
      ["Porto", 18],
    ],
    marks: LINE,
  });
  assert.equal(
    said(
      sites,
      "{largest.name} {largest.value}, {smallest.name} {smallest.value}; {contributor.name} is {contributor.share} %; {values.below} of {values.count} below {reference.label}",
    ),
    "Berlin 30, Lyon 12; Berlin is 50 %; 2 of 3 below Goal",
  );
  assert.deepEqual(chartFigure(sites, "contributor"), {
    value: "50 %",
    label: "Largest part: Berlin",
  });
});

test("DG-563: a waterfall's largest step counts in either direction and has no share", () => {
  const bridge = small({
    form: "waterfall",
    rows: [
      ["Price", 20],
      ["Volume", -45],
      ["Mix", 5],
    ],
  });
  assert.equal(
    said(bridge, "{contributor.name} {contributor.value}"),
    "Volume −45",
  );
  assert.deepEqual(say(bridge, "{contributor.share}").unresolved, [
    "contributor.share",
  ]);
  assert.equal(chartFigure(bridge, "contributor").value, "−45");
});

test("DG-563: the change and the gap are phrases that stay true when the data turns", () => {
  const months = (last) =>
    small({
      form: "line",
      rows: [
        ["2026-01", "North", 10],
        ["2026-01", "South", 40],
        ["2026-02", "North", last],
        ["2026-02", "South", 44],
      ],
      marks: LINE,
    });
  const text =
    "{latest.name} {change.text} since {change.from}, {gap.text} in {latest.at}";
  assert.equal(
    said(months(15), text),
    "North rose by 5 since Jan 2026, 5 below Goal in Feb 2026",
  );
  assert.equal(
    said(months(4), text),
    "North fell by 6 since Jan 2026, 16 below Goal in Feb 2026",
  );
  assert.equal(
    said(months(10), text),
    "North did not change since Jan 2026, 10 below Goal in Feb 2026",
  );
  assert.equal(said(months(20), "{gap.text}"), "on Goal");
  assert.equal(said(months(15), "{change.value} {change.percent}"), "+5 50");
  // South adds up to 84 of 109; with two series the largest value is named by its series.
  assert.equal(
    said(
      months(15),
      "{contributor.name} {contributor.share} {largest.name} {largest.at}",
    ),
    "South 77 South Feb 2026",
  );
  assert.deepEqual(chartFigure(months(15), "gap"), {
    value: "−5",
    label: "North, gap to Goal (20)",
  });
  assert.deepEqual(chartFigure(months(15), "low", { series: "South" }), {
    value: "40",
    label: "South, lowest (Jan 2026)",
  });
  // While the reader points at January, the gap is January's.
  assert.equal(chartFigure(months(15), "gap", { at: "2026-01" }).value, "−10");
});

test("DG-563: the emphasised series is the one a text is about", () => {
  assert.equal(
    said(
      sample(),
      "{latest.name} {change.text} and ends {gap.text}; since {change.from}",
    ),
    "South fell by 6 pp and ends 6 pp below Target; since Jan 2026",
  );
  // A percent of a percent is left out.
  assert.deepEqual(say(sample(), "{change.percent}").unresolved, [
    "change.percent",
  ]);
});

test("DG-563: an emphasis sets apart single points, x values and series", () => {
  const two = (emphasis) =>
    small({
      form: "line",
      rows: [
        ["2026-01", "Nord", 10],
        ["2026-02", "Nord", 15],
        ["2026-01", "Sud", 30],
        ["2026-02", "Sud", 12],
      ],
      marks: LINE,
      extra: `emphasis: ${emphasis}\n`,
    });
  // One point: its series is drawn in colour, and the text can say its value and place.
  const point = two("{ mode: pick, picks: [{ series: Nord, x: 2026-01 }] }");
  const values = computeChartValues(point);
  assert.deepEqual(values.emphasis.keys, ["Nord"]);
  assert.deepEqual(values.emphasis.marks, [
    { series: "Nord", x: "2026-01", value: 10 },
  ]);
  assert.equal(
    said(
      point,
      "{emphasis.name} {emphasis.value} in {emphasis.at}, {gap.text}",
    ),
    "Nord 10 in Jan 2026, 10 below Goal",
  );
  // One x value of two series: no series in colour, the x value is what the text names.
  const month = computeChartValues(
    two("{ mode: pick, picks: [{ x: 2026-02 }] }"),
  );
  assert.deepEqual(month.emphasis.keys, []);
  assert.deepEqual(month.emphasis.marks, [
    { series: null, x: "2026-02", value: null },
  ]);
  assert.equal(month.emphasis.name, "Feb 2026");
  assert.equal(month.emphasis.point, null);
  // A series and a point of another: both series in colour, no single point.
  const both = computeChartValues(
    two(
      "{ mode: pick, picks: [{ series: Sud }, { series: Nord, x: 2026-02 }] }",
    ),
  ).emphasis;
  assert.deepEqual(both.keys, ["Nord", "Sud"]);
  assert.equal(both.point, null);
  assert.equal(both.name, "Nord");
  // The rules of single points.
  const ruled = (rule) =>
    computeChartValues(two(`{ mode: rule, rule: ${rule} }`));
  assert.deepEqual(ruled("largest").emphasis.marks, [
    { series: "Sud", x: "2026-01", value: 30 },
  ]);
  assert.deepEqual(ruled("smallest").emphasis.marks, [
    { series: "Nord", x: "2026-01", value: 10 },
  ]);
  assert.deepEqual(ruled("latest").emphasis.marks, [
    { series: null, x: "2026-02", value: null },
  ]);
  // With one series an x value is one point, of that series.
  const one = small({
    rows: [
      ["Berlin", 30],
      ["Lyon", 12],
    ],
    extra: "emphasis: { mode: rule, rule: latest }\n",
  });
  const latest = computeChartValues(one).emphasis;
  assert.deepEqual(latest.keys, ["cost"]);
  assert.deepEqual(latest.marks, [{ series: "cost", x: "Lyon", value: 12 }]);
  assert.equal(said(one, "{emphasis.name} {emphasis.value}"), "Lyon 12");
});

test("DG-563: percents add up in a form that shows a whole, and nowhere else", () => {
  const rows = [
    ["Rail", 62.5],
    ["Road", 37.5],
  ];
  assert.equal(
    said(small({ form: "pie", unit: "%", rows }), "{contributor.share}"),
    "63",
  );
  assert.deepEqual(
    say(small({ unit: "%", rows }), "{contributor.name}").unresolved,
    ["contributor.name"],
  );
});

test("DG-563: value columns with different units have no largest value among them", () => {
  const { chart } = loadChart(`chart: 1
title: Small
form: line
data:
  columns:
    - { key: month, type: date, label: Month }
    - { key: cost, type: number, label: Cost, unit: EUR }
    - { key: rate, type: number, label: Rate, unit: "%" }
  rows:
    - [2026-01, 400, 5]
    - [2026-02, 300, 7]
encoding: { x: month, y: [cost, rate] }
parts:
  - { id: main, kind: chart }
`);
  assert.deepEqual(say(chart, "{largest.name} {contributor.name}").unresolved, [
    "largest.name",
    "contributor.name",
  ]);
  assert.equal(
    said(chart, "{latest.name} {change.text}"),
    "Cost fell by 100 EUR",
  );
});

test("DG-563: every language has the phrases", () => {
  const phrases = ["en", "de", "fr", "es", "it", "pt", "nl"].map((language) =>
    said(
      small({
        form: "line",
        extra: `language: ${language}\n`,
        rows: [
          ["2026-01", "Nord", 10],
          ["2026-02", "Nord", 15],
        ],
        marks: LINE,
      }),
      "{change.text}, {gap.text}",
    ),
  );
  assert.deepEqual(phrases, [
    "rose by 5, 5 below Goal",
    "stieg um 5, 5 unter Goal",
    "a augmenté de 5, 5 sous Goal",
    "subió 5, 5 por debajo de Goal",
    "aumenta di 5, 5 sotto Goal",
    "subiu 5, 5 abaixo de Goal",
    "steeg met 5, 5 onder Goal",
  ]);
});

/** What the headline suggestions read, in the order offered. */
const offered = (chart) => headlineSuggestions(chart).map((item) => item.reads);

test("DG-563: the headline suggestions read the sample, at most four, all filled", () => {
  const suggestions = headlineSuggestions(sample());
  assert.ok(suggestions.length > 0 && suggestions.length <= SUGGESTIONS_MAX);
  assert.deepEqual(offered(sample()), [
    "South fell by 6 pp since Jan 2026",
    "South ends 6 pp below Target",
    "2 of 6 end below Target",
    "North has the highest value: 96 (Dec 2026)",
  ]);
  // A suggestion is text with placeholders, so the headline follows the data afterwards.
  for (const { text, reads } of suggestions) {
    assert.match(text, /\{[a-z]+\.[a-z]+\}/);
    assert.deepEqual(say(sample(), text), { text: reads, unresolved: [] });
  }
});

test("DG-563: a suggestion stays true when the data turns", () => {
  const months = (last) =>
    small({
      form: "line",
      rows: [
        ["2026-01", "North", 10],
        ["2026-01", "South", 40],
        ["2026-02", "North", last],
        ["2026-02", "South", 44],
      ],
      marks: LINE,
      extra: "emphasis: { mode: pick, pick: North }\n",
    });
  const change = headlineSuggestions(months(15)).find((item) =>
    item.text.includes("{change.text}"),
  );
  assert.equal(change.reads, "North rose by 5 since Jan 2026");
  assert.equal(said(months(4), change.text), "North fell by 6 since Jan 2026");
});

test("DG-563: a picked point comes first; names have no change, gap or last value", () => {
  const picked = small({
    form: "columns",
    rows: [
      ["2026-01", "Cost", 40],
      ["2026-02", "Cost", 25],
      ["2026-03", "Cost", 35],
    ],
    extra: 'emphasis: { mode: pick, picks: [{ x: "2026-02" }] }\n',
  });
  assert.equal(offered(picked)[0], "Feb 2026 stands out: 25");
  const sites = small({
    rows: [
      ["Berlin", 30],
      ["Lyon", 12],
      ["Porto", 18],
    ],
    marks: LINE,
  });
  assert.deepEqual(offered(sites), [
    "2 of 3 values are below Goal",
    "The highest value is 30 (Berlin)",
  ]);
});

test("DG-563: a share of the total is offered only where the form shows a whole", () => {
  const rows = [
    ["Berlin", 30],
    ["Lyon", 12],
    ["Porto", 18],
  ];
  assert.deepEqual(offered(small({ form: "pie", rows })), [
    "The highest value is 30 (Berlin)",
    "Berlin makes up 50 % of the total",
  ]);
  assert.equal(
    offered(small({ form: "bars", rows })).some((reads) =>
      reads.includes("total"),
    ),
    false,
  );
});

test("DG-563: forms whose values are not amounts of series get no suggestions", () => {
  for (const form of ["waterfall", "box", "histogram", "heat-grid"]) {
    const chart = small({
      form,
      rows: [
        ["Berlin", 30],
        ["Lyon", 12],
      ],
    });
    assert.deepEqual(headlineSuggestions(chart), [], form);
  }
});

test("DG-563: every language has the suggestions", () => {
  for (const language of ["en", "de", "fr", "es", "it", "pt", "nl"]) {
    const chart = small({
      form: "line",
      extra: `language: ${language}\n`,
      rows: [
        ["2026-01", "Nord", 10],
        ["2026-02", "Nord", 15],
      ],
      marks: LINE,
    });
    const suggestions = headlineSuggestions(chart);
    assert.ok(suggestions.length >= 3, language);
    for (const { reads } of suggestions)
      assert.doesNotMatch(reads, /[{}]/, language);
  }
  assert.notEqual(
    offered(
      small({
        form: "line",
        extra: "language: de\n",
        rows: [
          ["2026-01", "Nord", 10],
          ["2026-02", "Nord", 15],
        ],
        marks: LINE,
      }),
    )[0],
    offered(
      small({
        form: "line",
        rows: [
          ["2026-01", "Nord", 10],
          ["2026-02", "Nord", 15],
        ],
        marks: LINE,
      }),
    )[0],
  );
});
