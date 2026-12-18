import test from "node:test";
import assert from "node:assert/strict";
import {
  OLD_CHART_FORMS,
  REFUSALS,
  TYPE_FORMS,
  convertOldChart,
  diagnosticsAfter,
  inventoryCharts,
  matchCharts,
  placeholderChartId,
  summarizeInventories,
} from "../../server/managed/chart-conversion.mjs";
import {
  BLOCK_CHART_TYPES,
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import {
  chartSheetModel,
  sheetDrawMode,
} from "../../src/chart/chart-sheet-model.mjs";
import {
  formatReport,
  loadDryRunEnvironment,
  parseDryRunArgs,
  reportPath,
} from "../chart-conversion-dry-run.mjs";

/**
 * DG-557 milestone 1: the inventory of old charts (inline `:::chart`, chart blocks, story
 * charts) and what converting each into a chart asset would write. Every asset the inventory
 * offers must read back as a valid chart source, and every rewritten document must keep its
 * grammar.
 */

const BLOCK_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_BLOCK = "22222222-2222-4222-8222-222222222222";
const doc = (body) => `---\ntitle: Sales\n---\n${body}`;
const one = (text, options = {}) =>
  inventoryCharts({ kind: "doc", text, documentTitle: "Sales", ...options });
const reads = (asset) => {
  const loaded = loadChart(asset);
  assert.deepEqual(loaded.diagnostics, []);
  return loaded.chart;
};
// CSV each old type was drawn from; every other type takes the generic one.
const CSV = {
  scatter: "Spend,Return\n1,2\n3,4\n",
  calendar: "Day,Count\n2026-01-01,3\n2026-01-02,4\n",
  heatmap: "Row,Column,Value\nA,X,1\nA,Y,2\nB,X,3\n",
  candlestick:
    "Day,Open,High,Low,Close\n2026-01-05,1,3,0,2\n2026-01-06,2,4,1,3\n",
  dumbbell: "Team,Before,After\nA,1,3\nB,3,2\n",
  scale: "Segment,From,To\nIncluded,0,100\nExtra,100,300\n",
};
const GENERIC = "Name,Value\nA,1\nB,3\n";

test("placeholder ids are version 4 shaped, distinct and refused out of range", () => {
  assert.equal(placeholderChartId(1), "00000000-0000-4000-8000-000000000001");
  assert.equal(placeholderChartId(255), "00000000-0000-4000-8000-0000000000ff");
  assert.throws(() => placeholderChartId(0), RangeError);
  assert.throws(() => placeholderChartId(1.5), RangeError);
});

test("every old chart type maps to its new form or to a reason", () => {
  assert.deepEqual(
    Object.keys(TYPE_FORMS).sort(),
    [...BLOCK_CHART_TYPES].sort(),
  );
  for (const type of BLOCK_CHART_TYPES) {
    const result = convertOldChart({
      type,
      title: "Chart",
      body: CSV[type] ?? GENERIC,
    });
    if (TYPE_FORMS[type] === null) {
      assert.equal(result.asset, null, type);
      assert.match(
        result.reason,
        /has no .* form|cannot convert|cannot draw/,
        type,
      );
      continue;
    }
    assert.equal(result.reason, null, `${type}: ${result.reason}`);
    assert.equal(result.targetForm, TYPE_FORMS[type], type);
    const chart = reads(result.asset);
    assert.equal(chart.form, TYPE_FORMS[type]);
    assert.notEqual(
      sheetDrawMode(chart.form),
      "none",
      `the chart sheet draws ${chart.form}`,
    );
    assert.equal(chart.title, "Chart");
  }
});

test("the filled map has no new form yet and does not convert", () => {
  const result = convertOldChart({ type: "choropleth", body: GENERIC });
  assert.equal(result.asset, null);
  assert.equal(result.targetForm, null);
  assert.ok(result.reason.length > 20);
});

const TWO = "Quarter,North,South\nQ1,1,2\nQ2,3,4\n";
const convert = (type, head, csv = GENERIC, title = "Chart") =>
  convertOldChart({ type, title, body: head ? `${head}\n---\n${csv}` : csv });
/** The refusals of a chart that must not convert, by their keys. */
const refused = (result) => {
  assert.equal(result.asset, null);
  assert.equal(result.reason, result.refusals[0].reason);
  return result.refusals.map(
    ({ reason }) =>
      Object.entries(REFUSALS).find(([, sentence]) => sentence === reason)?.[0],
  );
};

test("bar and area choose their form from direction, stacking and series", () => {
  assert.equal(convert("bar", null).targetForm, "columns");
  assert.equal(
    convert("bar", "direction: { orientation: horizontal }").targetForm,
    "bars",
  );
  assert.equal(convert("bar", null, TWO).targetForm, "grouped-bars");
  const stacked = "direction: { stacking: stacked }";
  assert.equal(convert("bar", stacked, TWO).targetForm, "stacked-bars");
  assert.equal(convert("bar", stacked).targetForm, "columns");
  assert.equal(convert("area", stacked, TWO).targetForm, "stacked-area");
  assert.equal(convert("area", stacked).targetForm, "area");
  for (const [type, form] of [
    ["bar", "stacked-bars"],
    ["area", "stacked-area"],
  ]) {
    const percent = convert(type, "direction: { stacking: percent }", TWO);
    assert.equal(percent.targetForm, form);
    assert.deepEqual(percent.unknownKeys, []);
    const chart = reads(percent.asset);
    assert.equal(chart.design.shares, true);
    assert.deepEqual(
      chart.data.rows[0],
      ["Q1", 1, 2],
      "the file keeps amounts",
    );
  }
  const donut = convert("pie", "donut: true");
  assert.equal(donut.targetForm, "donut");
  assert.deepEqual(donut.unknownKeys, []);
  const funnel = convert("funnel", "direction: { orientation: horizontal }");
  assert.deepEqual(funnel.unknownKeys, []);
  assert.equal(reads(funnel.asset).design.orientation, "horizontal");
});

test("a converted line keeps the axis the old one had: from 0 unless a value is below it", () => {
  const start = (csv, head = null) => {
    const result = convert("line", head, csv);
    assert.deepEqual(result.refusals, []);
    const chart = reads(result.asset);
    return {
      zero: chart.design?.axes?.y?.zero,
      low: chartSheetModel(chart).plot.panels[0].y.domain[0],
    };
  };
  const far = "Month,Margin\nJan,21\nFeb,24\nMar,\n";
  assert.deepEqual(start(far), { zero: true, low: 0 });
  // The title of the same axis stays beside it.
  assert.deepEqual(start(far, "axes: { y: { title: Percent } }"), {
    zero: true,
    low: 0,
  });
  const below = start("Month,Change\nJan,-24\nFeb,-21\n");
  assert.equal(below.zero, undefined);
  assert.ok(below.low < -20 && below.low >= -30, String(below.low));
  // Other forms have no such setting.
  for (const type of ["area", "bar", "scatter"])
    assert.equal(
      reads(
        convert(type, null, "Day,Margin\n2026-01-01,21\n2026-01-02,24\n").asset,
      ).design?.axes,
      undefined,
      type,
    );
});

test("a chart with two value axes becomes one drawing per measure, each with its own axis", () => {
  const DUAL = "Month,Revenue,Margin\nJan,4000,21\nFeb,4400,22\nMar,5200,24\n";
  const result = convert("dual-axis", "y2: Margin", DUAL);
  assert.deepEqual(result.refusals, []);
  assert.deepEqual(result.unknownKeys, []);
  const chart = reads(result.asset);
  assert.deepEqual(
    chart.parts.map(({ form, series, width }) => [form, series, width]),
    [
      ["columns", "revenue", "full"],
      [undefined, "margin", "full"],
    ],
  );
  const drawn = (asset) =>
    chartSheetModel(reads(asset)).parts.map(({ view }) => [
      view.form.id,
      view.plot.title,
      // The library gives columns their axis, which starts at 0 by itself.
      ...(view.form.id === "line" ? [view.plot.panels[0].y.domain[0]] : []),
    ]);
  assert.deepEqual(drawn(result.asset), [
    ["columns", "Revenue"],
    ["line", "Margin", 0],
  ]);
  // `y2` names the line, wherever its column stands; without it the last measure is.
  assert.deepEqual(
    drawn(convert("dual-axis", "y2: Revenue", DUAL).asset).map(([, n]) => n),
    ["Margin", "Revenue"],
  );
  assert.deepEqual(
    drawn(convert("dual-axis", null, DUAL).asset),
    drawn(result.asset),
  );
  assert.deepEqual(convert("dual-axis", "y2: Other", DUAL).unknownKeys, [
    "head.y2",
  ]);
  // Uneven dates and many periods: columns would not stand over the points of the line.
  const forms = (csv) =>
    drawn(convert("dual-axis", null, csv).asset).map(([form]) => form);
  const dated = (days) =>
    `Day,Revenue,Margin\n${days.map((day, n) => `2026-01-${day},${n + 1},${n + 2}`).join("\n")}\n`;
  assert.deepEqual(forms(dated(["01", "02", "03"])), ["columns", "line"]);
  assert.deepEqual(forms(dated(["01", "02", "20"])), ["line", "line"]);
  assert.deepEqual(
    forms(
      `Run,Revenue,Margin\n${Array.from({ length: 31 }, (_, n) => `R${n},${n},${n}`).join("\n")}\n`,
    ),
    ["line", "line"],
  );
  // A line with values below 0 keeps its own start.
  const negative = reads(
    convert("dual-axis", null, "Month,Revenue,Margin\nJan,4,-21\nFeb,5,-22\n")
      .asset,
  );
  assert.equal(negative.design?.axes, undefined);
  // One measure is one line; four stand two by two; seven are more than a chart holds.
  const many = (count) => {
    const names = Array.from({ length: count }, (_, n) => `M${n + 1}`);
    return `Month,${names.join(",")}\nJan,${names.map((_, n) => n + 1).join(",")}\nFeb,${names.map((_, n) => n + 2).join(",")}\n`;
  };
  const single = reads(convert("dual-axis", null, many(1)).asset);
  assert.deepEqual(single.parts, [
    { id: "chart", kind: "chart", width: "full" },
  ]);
  assert.equal(single.design.legend, true);
  assert.deepEqual(
    reads(convert("dual-axis", null, many(4)).asset).parts.map((p) => p.width),
    ["half", "half", "half", "half"],
  );
  assert.equal(
    reads(convert("dual-axis", null, many(6)).asset).parts.length,
    6,
  );
  assert.deepEqual(refused(convert("dual-axis", null, many(7))), ["measures"]);
  // The title of the value axis named the first axis: every drawing of that axis carries it.
  const titled = (title, csv = DUAL) =>
    convert("dual-axis", `axes: { y: { title: ${title} } }`, csv);
  assert.deepEqual(titled("Euro").refusals, []);
  assert.deepEqual(titled("Euro").unknownKeys, []);
  assert.deepEqual(drawn(titled("Euro").asset), [
    ["columns", "Revenue (Euro)"],
    ["line", "Margin", 0],
  ]);
  assert.deepEqual(
    drawn(titled("Euro", many(3)).asset).map(([, name]) => name),
    ["M1 (Euro)", "M2 (Euro)", "M3"],
  );
  assert.deepEqual(drawn(titled("Revenue").asset), drawn(result.asset));
  assert.equal(
    reads(titled("Euro", many(1)).asset).design.axes.y.title,
    "Euro",
  );
  assert.deepEqual(refused(titled("E".repeat(200))), ["tooLong"]);
});

test("lying bars, stacks with values and bars from a middle line keep their drawing", () => {
  const LYING = "orientation: horizontal";
  const negative = "Quarter,North,South\nQ1,-1,2\nQ2,3,4\n";
  const all = { values: { placement: "all" } };
  const cases = [
    ["bar", LYING, TWO, "grouped-bars", { orientation: "horizontal" }],
    [
      "bar",
      `${LYING}, stacking: stacked`,
      TWO,
      "stacked-bars",
      { orientation: "horizontal" },
    ],
    [
      "bar",
      `${LYING}, stacking: percent`,
      TWO,
      "stacked-bars",
      { shares: true, orientation: "horizontal" },
    ],
    ["bar", "stacking: diverging", TWO, "stacked-bars", { diverging: true }],
    ["bar", "stacking: diverging", GENERIC, "columns", { legend: true }],
    // The old area stacked whatever asked for a stack.
    ["area", "stacking: diverging", TWO, "stacked-area", undefined],
    // The old diverging bar wrote every value, and always laid its stacks down.
    ["diverging-bar", null, GENERIC, "columns", { legend: true, labels: all }],
    ["diverging-bar", LYING, GENERIC, "bars", { legend: true, labels: all }],
    ["diverging-bar", null, negative, "grouped-bars", { labels: all }],
    [
      "diverging-bar",
      "stacking: diverging",
      TWO,
      "stacked-bars",
      { diverging: true, orientation: "horizontal" },
    ],
  ];
  for (const [type, direction, csv, form, design] of cases) {
    const name = `${type} ${direction} ${csv}`;
    const result = convert(
      type,
      direction && `direction: { ${direction} }`,
      csv,
    );
    assert.deepEqual(result.refusals, [], name);
    assert.deepEqual(result.unknownKeys, [], name);
    const chart = reads(result.asset);
    assert.equal(chart.form, form, name);
    assert.deepEqual(chart.design ?? undefined, design, name);
    // What is asked for is what is drawn.
    const { lying, middle } = chartSheetModel(chart).form;
    assert.equal(
      Boolean(lying),
      design?.orientation === "horizontal" || form === "bars",
      name,
    );
    assert.equal(Boolean(middle), design?.diverging === true, name);
  }
  const valued = convert(
    "bar",
    "direction: { stacking: stacked }\nseries: [{ key: North, labels: outside }, { key: South, labels: outside }]",
    TWO,
  );
  assert.deepEqual(reads(valued.asset).design, { labels: all });
  for (const type of ["bar", "diverging-bar"])
    assert.deepEqual(
      refused(convert(type, "direction: { stacking: diverging }", negative)),
      ["negativeMiddle"],
      type,
    );
});

const SCALE = `Segment,From,To,Tone,Fill
Included,0,100,positive,
"Extra, billed later",100,1000,Warning,hatch
Unused,,,neutral,
`;

test("an old scale keeps its segments, markers, bracket, stop, break and labels", () => {
  const result = convert(
    "scale",
    `unit: " %"
markers:
  - { at: 80 }
  - { at: 90, label: "90 %" }
  - { at: 95, label: Today, callout: median of May }
bracket: { from: 100, to: 80, label: The owner is told }
stop: { at: 1000, label: "10 x: it stops" }
break: { after: 100 }
ticks:
  - { at: 0, label: "0" }
  - { at: 100, label: "100%" }
  - { at: 1000, label: 10 x the plan }`,
    SCALE,
  );
  assert.equal(result.reason, null);
  assert.equal(result.targetForm, "scale");
  assert.deepEqual(result.unknownKeys, []);
  const chart = reads(result.asset);
  assert.deepEqual(chart.encoding.y.length, 2);
  assert.deepEqual(
    chart.data.columns.map(({ label, type, unit }) => [label, type, unit]),
    [
      ["Segment", "text", null],
      ["From", "number", "%"],
      ["To", "number", "%"],
      ["Tone", "text", null],
      ["Fill", "text", null],
    ],
  );
  // A row that was no segment stays in the data.
  assert.equal(chart.data.rows.length, 3);
  assert.deepEqual(
    chart.marks.map(({ kind, value, from, to, axis, label }) =>
      kind === "range" ? [axis, from, to, label] : [value, label],
    ),
    [
      [80, ""],
      // The number itself is written by the scale.
      [90, ""],
      [95, "Today: median of May"],
      ["y", 80, 100, "The owner is told"],
      [1000, "10 x: it stops"],
    ],
  );
  assert.equal(chart.design.limit, true);
  assert.equal(chart.design.axes.y.shortenAfter, 100);
  assert.equal(chart.design.axes.y.labels, "0 = 0; 100; 1000 = 10 x the plan");
  const { scale } = chartSheetModel(chart).plot;
  assert.deepEqual(
    scale.segments.map(({ name, from, to, tone, hatched }) => [
      name,
      from,
      to,
      tone,
      hatched,
    ]),
    [
      ["Included", 0, 100, "positive", false],
      ["Extra, billed later", 100, 1000, "warning", true],
    ],
  );
});

test("a scale's break outside its values is left out; parts without a number are named", () => {
  const { asset, unknownKeys } = convert(
    "scale",
    "break: { after: 5000 }\nmarkers: [{ label: No place }]\nbracket: { from: 1 }",
    SCALE,
  );
  const chart = reads(asset);
  assert.equal(chart.design.axes, undefined);
  assert.deepEqual(chart.marks, []);
  assert.deepEqual([...unknownKeys].sort(), [
    "head.bracket",
    "head.break",
    "head.markers",
  ]);
});

test("a scale the new form would draw differently is refused with its reason", () => {
  assert.deepEqual(
    refused(convert("scale", "markers: [{ at: 90 }]\nstop: { at: 80 }", SCALE)),
    ["pastStop"],
  );
  assert.deepEqual(
    refused(convert("scale", 'ticks: [{ at: 0, label: "a; b" }]', SCALE)),
    ["axisLabels"],
  );
});

test("a date twice, and times of day, become text only where they stand evenly", () => {
  const line = (days, type = "line") =>
    convert(
      type,
      null,
      `Day,A\n${days.map((day, index) => `${day},${index + 1}\n`).join("")}`,
    );
  const even = [
    // Days, months, month ends, quarters, years and hours; the rows in the order of time.
    ["2026-01-03", "2026-01-01", "2026-01-02", "2026-01-01"],
    ["2026-01-01", "2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"],
    ["2026-01-31", "2026-02-28", "2026-03-31", "2026-03-31"],
    ["2025-10-01", "2026-01-01", "2026-04-01", "2026-04-01"],
    ["2023-01-01", "2024-01-01", "2025-01-01", "2025-01-01"],
    ["2026-01-01T10:00", "2026-01-01T11:00", "2026-01-01T12:00"],
    ["2026-01-01", "2026-01-01T12:00", "2026-01-02 00:00:00"],
    ["2026-01-01T10:00Z", "2026-01-01T13:00+0200", "2026-01-01T12:00Z"],
  ];
  for (const days of even)
    for (const type of ["line", "area", "stream"]) {
      const { asset, refusals, warnings } = line(days, type);
      assert.deepEqual(refusals, [], `${type} ${days}`);
      assert.ok(
        warnings.some((warning) => warning.includes("evenly spaced text")),
        `the report names it: ${days}`,
      );
      const chart = reads(asset);
      assert.equal(chart.data.columns[0].type, "text");
      assert.equal(
        chartSheetModel(chart).plot.panels[0].data.length,
        days.length,
      );
    }
  assert.deepEqual(
    reads(line(even[0]).asset).data.rows,
    [
      ["2026-01-01", 2],
      ["2026-01-01", 4],
      ["2026-01-02", 3],
      ["2026-01-03", 1],
    ],
    "two rows of one day keep their order",
  );
  for (const [days, key] of [
    [["2026-01-01", "2026-01-02", "2026-01-02", "2026-01-09"], "repeatedNames"],
    [["2026-01-01", "2026-02-01", "2026-02-01", "2026-04-01"], "repeatedNames"],
    [["2026-01-15", "2026-02-15", "2026-03-20", "2026-03-20"], "repeatedNames"],
    [["2026-01-01T10:00", "2026-01-01T11:00", "2026-01-01T15:00"], "clock"],
    [["2026-01-01T10:00", "2026-01-01T25:00"], "clock"],
    [["2026-01-01T10:00Z", "2026-01-01T11:00"], "clock"],
    [["2026-01-01", "2026-01-02x"], "clock"],
  ])
    assert.deepEqual(refused(line(days)), [key], String(days));
  // Without a date twice the time axis stays, evenly spaced or not.
  const dated = line(["2026-01-01", "2026-01-02", "2026-01-09"]);
  assert.equal(reads(dated.asset).data.columns[0].type, "date");
  assert.ok(!dated.warnings.some((warning) => warning.includes("evenly")));
});

test("what the new chart could not show refuses the chart, with its reason", () => {
  const note = "notes: [{ at: { category: Q2, series: North }, text: Peak }]";
  const cases = [
    ["bar", note, TWO, ["markOnForm"]],
    ["bar", "hero: Q1", TWO, ["hero"]],
    ["bar", `hero: Q1\n${note}`, TWO, ["hero", "markOnForm"]],
    [
      "bar",
      "direction: { stacking: percent }",
      "Quarter,North,South\nQ1,-1,2\n",
      ["negativeShares"],
    ],
    [
      "bar",
      "direction: { stacking: percent }\nreference: { value: 1.5 }",
      TWO,
      ["shareLine"],
    ],
    [
      "bar",
      "direction: { layout: multiples }\nfacet: { by: Region }",
      "Quarter,Value,Region\nQ1,1,North\nQ1,2,South\n",
      ["facets"],
    ],
    ["line", "analytics: [{ kind: trend }]", TWO, ["analytics"]],
    ["line", "annotations: [{ kind: text }]", TWO, ["annotations"]],
    ["line", "dek: 'Up {chart.change}'", TWO, ["placeholder"]],
    ["line", `dek: ${"long ".repeat(130)}`, TWO, ["tooLong"]],
    ["line", null, "Month,A\nJan,1\nFeb,n/a\n", ["mixedColumn"]],
    ["line", null, "Month,A,A\nJan,1,2\n", ["duplicateColumn"]],
    ["line", null, "Month,A\nJan,1\nFeb,2,3\n", ["raggedRows"]],
    ["pie", null, "Part,Note,Share\nA,x,1\n", ["firstMeasure"]],
    ["scatter", null, "Team,Return\nA,2\n", ["scatterX"]],
    ["kpi", null, "Metric,Value\nRevenue,high\n", ["kpiText"]],
    ["heatmap", null, "Row,Value\nA,1\n", ["heatColumns"]],
    ["dumbbell", null, "Team,Before\nA,1\n", ["secondValue"]],
  ];
  for (const [type, head, csv, keys] of cases) {
    const result = convert(type, head, csv);
    assert.deepEqual(refused(result), keys, `${type} ${head} ${csv}`);
  }
  // Every sentence is free of the chart's own words; those stand in the detail.
  const named = convert("line", null, "Month,Secret\nJan,1\nFeb,n/a\n");
  assert.equal(named.refusals[0].detail, "Secret");
  assert.ok(!named.reason.includes("Secret"));
});

test("a lying waterfall, its order and a line over missing values keep their settings", () => {
  const design = (type, head, csv) => {
    const result = convert(type, head, csv);
    assert.ok(result.asset, result.reason);
    assert.deepEqual(result.unknownKeys, []);
    return reads(result.asset).design ?? null;
  };
  const lying = "direction: { orientation: horizontal }";
  const standing = design("waterfall", null, GENERIC);
  assert.deepEqual(
    [standing.orientation, standing.sort],
    [undefined, undefined],
  );
  assert.equal(design("waterfall", lying, GENERIC).orientation, "horizontal");
  for (const sort of ["data", "increasesFirst", "decreasesFirst"])
    assert.equal(design("waterfall", `sort: ${sort}`, GENERIC).sort, sort);
  const holes = "Month,A\nJan,1\nFeb,\nMar,3\n";
  for (const nulls of ["gap", "zero", "connect"])
    assert.equal(design("line", `nulls: ${nulls}`, holes).nulls, nulls);
  // The old chart with two value axes left its gaps open whatever the setting said.
  const dual = convert(
    "dual-axis",
    "nulls: connect",
    "Month,A,B\nJan,1,20\nFeb,,30\nMar,3,40\n",
  );
  assert.equal(reads(dual.asset).design?.nulls, undefined);
  assert.deepEqual(dual.unknownKeys, ["head.nulls"]);
});

test("a title's braces stay plain text; a computed name in braces refuses", () => {
  const plain = convert("line", null, TWO, "Share {north}");
  assert.equal(reads(plain.asset).text.headline.text, "Share {north}");
  assert.deepEqual(refused(convert("line", null, TWO, "Share {north.last}")), [
    "placeholder",
  ]);
});

test("the columns an old type drew: the first measure, a name column, the earlier value first", () => {
  const encoding = (type, head, csv) =>
    reads(convert(type, head, csv).asset).encoding;
  const pie = convert("pie", null, "Part,Share,Last year\nA,1,2\nB,2,3\n");
  assert.deepEqual([reads(pie.asset).encoding.y].flat(), ["share"]);
  assert.deepEqual(reads(pie.asset).data.rows[0], ["A", 1, 2]);
  assert.ok(pie.warnings.some((w) => w.includes('"Last year"')));
  assert.deepEqual(encoding("kpi", null, "Metric,Before,Now\nA,1,2\n").y, [
    "now",
    "before",
  ]);
  assert.deepEqual(encoding("dumbbell", null, "Team,After,Before\nA,1,2\n").y, [
    "before",
    "after",
  ]);
  assert.deepEqual(encoding("dumbbell", "y2: C", "Team,A,B,C\nx,1,2,3\n").y, [
    "a",
    "c",
  ]);
  assert.equal(
    encoding("box", "group: Site", "Id,Value,Site\n1,2,A\n2,3,B\n").series,
    "site",
  );
});

test("numbers, labels, marks and value labels carry over as they were drawn", () => {
  const { asset, unknownKeys } = convert(
    "line",
    [
      "method: Booked revenue",
      "reference: { value: 1100, label: Target, style: dashed }",
      "notes: [{ at: { category: Feb, series: North }, text: Peak }]",
      "series: [{ key: North, label: North region, labels: outside, color: 2 }]",
    ].join("\n"),
    "Month,North,South\nJan,1000,2\nFeb,1200,3\n",
  );
  assert.deepEqual(unknownKeys, ["head.series.color"]);
  const chart = reads(asset);
  assert.equal(chart.text.note.text, "Booked revenue");
  assert.deepEqual(
    chart.data.columns.map((c) => [c.label, c.format?.style ?? null]),
    [
      ["Month", null],
      ["North region", "grouped"],
      ["South", null],
    ],
  );
  assert.deepEqual(
    chart.marks.map((m) => [m.kind, m.value ?? m.at.x, m.at?.series ?? null]),
    [
      ["reference-line", 1100, null],
      ["note", "Feb", "north"],
    ],
  );
  assert.equal(chart.design.labels.values.placement, "last");
  // A line of a 100 % bar stood on a scale from 0 to 1; the new one counts percent.
  const shares = convert(
    "bar",
    "direction: { stacking: percent }\nreference: { value: 0.55 }",
    TWO,
  );
  assert.equal(reads(shares.asset).marks[0].value, 55);
});

test("two rows of one name convert, for the types that draw one thing per name", () => {
  const twice = "Quarter,Hours\nQ1,1\nQ2,2\nQ1,3\n";
  for (const type of ["bar", "line", "area", "pie", "funnel", "radar"]) {
    const { asset, refusals } = convert(type, null, twice);
    assert.deepEqual(refusals, [], type);
    const { chart } = loadChart(asset);
    assert.deepEqual(
      chartSheetModel(chart).plot.panels[0].data.map((row) => row.s0),
      [1, 2, 3],
      type,
    );
    assert.deepEqual(
      chart.data.rows.map(([name]) => name),
      ["Q1", "Q2", "Q1"],
      type,
    );
  }
});

test("the name of an only series stays on the chart, as the old key showed it", () => {
  const one = "Team,Hours\nAda,1\nBo,2\n";
  for (const type of ["line", "area", "bar", "funnel", "waterfall", "radar"]) {
    const { asset, refusals } = convert(type, null, one);
    assert.deepEqual(refusals, [], type);
    assert.equal(loadChart(asset).chart.design.legend, true, type);
  }
  const hidden = convert("bar", "legend: { show: false }", one);
  assert.equal(loadChart(hidden.asset).chart.design.legend, false);
  // Several series have their key without asking, and a pie names its slices.
  for (const [type, csv] of [
    ["bar", TWO],
    ["pie", one],
  ])
    assert.equal(
      loadChart(convert(type, null, csv).asset).chart.design?.legend,
      undefined,
      type,
    );
});

test("a chart without a title, or with an empty one, gets a name and no headline", () => {
  const body = "Team,Hours\nAda,1\nBo,2\n";
  for (const title of [null, ""]) {
    const { asset, warnings } = convertOldChart({
      type: "bar",
      title,
      fallbackTitle: "Chart 2",
      body,
    });
    const { chart } = loadChart(asset);
    assert.equal(chart.title, "Chart 2");
    assert.equal(chart.text.headline?.text ?? "", "");
    assert.equal(warnings.length, 1);
  }
});

test("an inline chart: head, attributes, unknown keys, asset and placement", () => {
  const text = doc(
    [
      "# Revenue",
      "",
      ':::chart{type=bar title="Revenue &amp; cost" caption="Per quarter" width=60% align=center height=300 id=rev}',
      "dek: Both grew",
      "source: Finance",
      "method: Booked revenue",
      "reference: { value: 11, label: Target, style: dotted }",
      "axes: { y: { title: EUR, ticks: 4 } }",
      "legend: { show: false, position: top }",
      "curve: monotone",
      "series:",
      "  - { key: Revenue, color: 3 }",
      "---",
      "Quarter,Revenue,Cost",
      "Q1,10,3",
      "Q2,12,4",
      ":::",
      "",
      "After.",
      "",
    ].join("\n"),
  );
  const width = parseDocumentBody(text, documentBodyStart(text)).diagnostics;
  assert.deepEqual(
    width.filter((d) => d.severity === "error"),
    [],
    "the fixture is a valid document",
  );
  const { charts, rewritten, problems } = one(text);
  assert.equal(charts.length, 1);
  const [chart] = charts;
  assert.equal(chart.form, "inline");
  assert.equal(chart.type, "bar");
  assert.equal(chart.startLine, 6);
  assert.equal(chart.endLine, 20);
  assert.equal(chart.targetForm, "grouped-bars");
  assert.deepEqual(chart.unknownKeys, [
    "attribute.height",
    "head.axes.y.ticks",
    "head.curve",
    "head.reference.style",
    "head.series.color",
  ]);
  assert.equal(chart.commentAnchor, "rev");
  assert.ok(chart.warnings.some((w) => w.startsWith("Comments on this chart")));
  const asset = reads(chart.asset);
  assert.equal(asset.title, "Revenue & cost");
  assert.equal(asset.text.headline.text, "Revenue & cost");
  assert.equal(asset.text.subheader.text, "Both grew");
  assert.equal(asset.text.source.text, "Finance");
  assert.equal(asset.text.note.text, "Booked revenue");
  assert.deepEqual(
    asset.data.columns.map((c) => [c.key, c.label, c.type]),
    [
      ["quarter", "Quarter", "text"],
      ["revenue", "Revenue", "number"],
      ["cost", "Cost", "number"],
    ],
  );
  assert.deepEqual(asset.data.rows, [
    ["Q1", 10, 3],
    ["Q2", 12, 4],
  ]);
  assert.deepEqual(asset.encoding.y, ["revenue", "cost"]);
  assert.deepEqual(
    asset.marks.map((m) => [m.kind, m.value ?? m.at?.x, m.at?.series ?? null]),
    [["reference-line", 11, null]],
  );
  assert.deepEqual(asset.design, {
    axes: { y: { title: "EUR" } },
    legend: false,
  });
  const placement = `::chart-asset{ref="ws/${placeholderChartId(1)}" caption="Per quarter" width=60% align=center}`;
  assert.deepEqual(chart.placements, [
    { startLine: 6, endLine: 20, text: placement },
  ]);
  assert.equal(chart.chartId, placeholderChartId(1));
  assert.equal(rewritten, doc(`# Revenue\n\n${placement}\n\nAfter.\n`));
  assert.deepEqual(problems, []);
});

test("a chart's line form keeps its curve", () => {
  const { charts } = one(
    doc(
      ":::chart{type=line}\ncurve: step\n---\nMonth,Share\nJan,1\nFeb,2\n:::\n",
    ),
  );
  assert.equal(reads(charts[0].asset).design.curve, "step");
  assert.deepEqual(charts[0].unknownKeys, []);
});

test("broken charts are inventoried with the reason they cannot convert", () => {
  const cases = [
    [":::chart{type=wave}\na,b\nx,1\n:::\n", /grammar/],
    [":::chart\na,b\nx,1\n:::\n", /grammar|names no type/],
    [":::chart{type=bar width=50 %}\na,b\nx,1\n:::\n", /grammar/],
    [
      ":::chart{type=bar}\n: [unclosed\n---\na,b\nx,1\n:::\n",
      /grammar|design head/,
    ],
    [':::chart{type=bar}\na,b\n"x,1\n:::\n', /grammar|cannot be read/],
    [":::chart{type=bar}\na,b\n:::\n", /grammar|cannot be read/],
    [
      ":::chart{type=bar}\nName,Note\nA,high\nB,low\n:::\n",
      /no column of numbers/,
    ],
  ];
  for (const [body, reason] of cases) {
    const { charts, rewritten } = one(doc(body));
    assert.equal(charts.length, 1, body);
    assert.equal(charts[0].asset, null, body);
    assert.equal(charts[0].chartId, null, body);
    assert.match(charts[0].reason, reason, body);
    assert.deepEqual(charts[0].placements, [], body);
    assert.equal(rewritten, null, body);
  }
});

test("an empty value is a gap; the stored document's own error is named, not fatal", () => {
  const { charts } = one(doc(":::chart{type=line}\nx,y\na,1\nb,\n:::\n"));
  assert.deepEqual(reads(charts[0].asset).data.rows, [
    ["a", 1],
    ["b", null],
  ]);
  assert.ok(
    charts[0].warnings.some((w) =>
      w.startsWith("Line 7 has an error in the stored document"),
    ),
  );
});

test("several charts in one document, an internal one and one in a code fence", () => {
  const text = doc(
    [
      ":::chart{type=pie}",
      "Part,Share",
      "A,1",
      "B,2",
      ":::",
      "",
      ":::internal",
      ":::chart{type=kpi}",
      "Metric,Value",
      "Revenue,10",
      ":::",
      ":::",
      "",
      "```",
      ":::chart{type=line}",
      "a,b",
      ":::",
      "```",
      "",
      ":::chart{type=choropleth}",
      "Country,Value",
      "AUT,1",
      ":::",
      "",
    ].join("\n"),
  );
  const { charts, rewritten, problems } = one(text);
  assert.deepEqual(
    charts.map((c) => [
      c.index,
      c.type,
      c.startLine,
      c.endLine,
      c.internal,
      c.chartId,
    ]),
    [
      [1, "pie", 4, 8, false, placeholderChartId(1)],
      [2, "kpi", 11, 14, true, placeholderChartId(2)],
      [3, "choropleth", 23, 26, false, null],
    ],
  );
  assert.equal(reads(charts[0].asset).title, "Sales, chart 1");
  assert.ok(charts[0].warnings.some((w) => w.includes('"Sales, chart 1"')));
  assert.equal(charts[1].targetForm, "key-figure");
  assert.equal(
    rewritten,
    doc(
      [
        `::chart-asset{ref="ws/${placeholderChartId(1)}"}`,
        "",
        ":::internal",
        `::chart-asset{ref="ws/${placeholderChartId(2)}"}`,
        ":::",
        "",
        "```",
        ":::chart{type=line}",
        "a,b",
        ":::",
        "```",
        "",
        ":::chart{type=choropleth}",
        "Country,Value",
        "AUT,1",
        ":::",
        "",
      ].join("\n"),
    ),
  );
  assert.deepEqual(problems, []);
});

test("a chart block becomes one chart placed wherever the document references it", () => {
  const text = doc(
    [
      "# Guide",
      "",
      `::block{ref="blk/${BLOCK_ID}"}`,
      "",
      "Again:",
      "",
      `::block{ref="blk/${BLOCK_ID}" internal=true}`,
      "",
    ].join("\n"),
  );
  const blocks = [
    {
      id: BLOCK_ID,
      title: "Revenue block",
      definition:
        'type: area\ncaption: Say "hi" & more\nalign: left\nheight: 200\ndesign:\n  dek: Rising\n  direction: { stacking: stacked }\ndata: |\n  Month,North,South\n  Jan,1,2\n  Feb,3,4\n',
    },
    {
      id: OTHER_BLOCK,
      title: "Unused",
      definition: "type: line\ndata: |\n  a,b\n  x,1\n",
    },
  ];
  const { charts, rewritten, problems } = one(text, { blocks });
  assert.equal(charts.length, 2);
  const [used, unused] = charts;
  assert.equal(used.form, "block");
  assert.deepEqual(used.block, {
    id: BLOCK_ID,
    title: "Revenue block",
    references: 2,
  });
  assert.equal(used.type, "area");
  assert.equal(used.targetForm, "stacked-area");
  assert.deepEqual(used.unknownKeys, ["definition.height"]);
  const asset = reads(used.asset);
  assert.equal(asset.title, "Revenue block");
  assert.equal(asset.text.subheader.text, "Rising");
  assert.ok(
    used.warnings.some((w) =>
      w.includes('named after the block, "Revenue block"'),
    ),
  );
  const placement = `::chart-asset{ref="ws/${placeholderChartId(1)}" caption="Say &quot;hi&quot; &amp; more" align="left"`;
  assert.deepEqual(
    used.placements.map((p) => [p.startLine, p.endLine, p.text]),
    [
      [6, 6, `${placement}}`],
      [10, 10, `${placement} internal=true}`],
    ],
  );
  assert.equal([used.startLine, used.endLine].join("-"), "6-10");
  assert.equal(unused.block.references, 0);
  assert.equal(unused.startLine, null);
  assert.deepEqual(unused.placements, []);
  assert.ok(
    unused.warnings.some((w) => w.includes("does not place this block")),
  );
  assert.ok(reads(unused.asset));
  assert.equal(
    rewritten,
    doc(`# Guide\n\n${placement}}\n\nAgain:\n\n${placement} internal=true}\n`),
  );
  assert.deepEqual(problems, []);
  // The placement's caption reads back as the block's caption.
  const after = parseDocumentBody(rewritten, documentBodyStart(rewritten));
  const placed = after.directives.filter((d) => d.name === "chart-asset");
  assert.equal(placed.length, 2);
  assert.equal(placed[0].attributes.caption, "Say &quot;hi&quot; &amp; more");
});

test("an invalid block definition does not convert", () => {
  const { charts } = one(doc(`::block{ref="blk/${BLOCK_ID}"}\n`), {
    blocks: [{ id: BLOCK_ID, title: "Broken", definition: "type: bar\n" }],
  });
  assert.equal(charts[0].asset, null);
  assert.match(charts[0].reason, /not a valid chart block/);
  assert.ok(charts[0].diagnostics.length > 0);
});

test("story charts: CSV only, attributes kept on the placement, an unclosed one reported", () => {
  const text = [
    "---",
    "title: Review",
    "---",
    "# Results {#h-results}",
    "",
    ":::chart{#e-rev .wide type=bar title=\"Revenue\" caption='Q' reveal=1 width=50}",
    "Quarter,Revenue",
    "Q1,10",
    "Q2,12",
    ":::",
    "",
    "---",
    "",
    "Second slide",
    "",
    ":::chart{type=line}",
    "a,b",
    "1,2",
    "",
  ].join("\n");
  const { charts, rewritten, problems } = inventoryCharts({
    kind: "story",
    text,
    documentTitle: "Review",
  });
  assert.equal(charts.length, 2);
  const [first, second] = charts;
  assert.equal(first.form, "story");
  assert.deepEqual([first.startLine, first.endLine], [6, 10]);
  assert.equal(first.targetForm, "columns");
  assert.equal(reads(first.asset).title, "Revenue");
  const placement = `::chart-asset{#e-rev .wide ref="ws/${placeholderChartId(1)}" caption='Q' reveal=1 width=50}`;
  assert.deepEqual(first.placements, [
    { startLine: 6, endLine: 10, text: placement },
  ]);
  assert.equal(second.asset, null);
  assert.match(second.reason, /not closed/);
  assert.deepEqual([second.startLine, second.endLine], [16, 18]);
  assert.equal(
    rewritten,
    text.replace(/:::chart\{#e-rev[^\n]*\n(?:[^\n]*\n){3}:::/, placement),
  );
  assert.deepEqual(problems, []);
});

test("other kinds hold no old chart", () => {
  for (const kind of ["diagram", "chart", "whiteboard", "project"])
    assert.deepEqual(
      inventoryCharts({ kind, text: ":::chart{type=bar}\na,b\nx,1\n:::\n" }),
      { kind, charts: [], rewritten: null, changes: [], problems: [] },
    );
  assert.throws(() => inventoryCharts({ kind: "doc", text: null }), TypeError);
});

const PIE = ":::chart{type=pie}\nPart,Share\nA,1\nB,2\n:::";

test("a chart's source tells it apart, whatever a comment wrote into its line", () => {
  const named = PIE.replace("type=pie", 'type=pie title="Shares" id=c-1');
  const { charts } = one(
    doc([PIE, "", named, "", PIE, "", ":::chart{type=pie", ""].join("\n")),
  );
  const [first, second, third] = charts.map((c) => c.source);
  assert.deepEqual(
    [first.name, first.title, first.occurrence],
    [null, null, 0],
  );
  assert.deepEqual([second.name, second.title], ["c-1", "Shares"]);
  assert.equal(third.hash, first.hash);
  assert.equal(third.occurrence, 1);
  assert.match(first.hash, /^sha256:[0-9a-f]{64}$/);
  // The id a comment adds is no change of the chart.
  const commented = one(doc(PIE.replace("type=pie", "type=pie id=c-9")));
  assert.equal(commented.charts[0].source.hash, first.hash);
  assert.equal(commented.charts[0].source.name, "c-9");
});

test("the placements name the ids the caller gives; changes hold each replacement", () => {
  const text = doc([PIE, "", "Text", "", PIE, ""].join("\n"));
  const ids = [BLOCK_ID, OTHER_BLOCK];
  const { rewritten, changes } = one(text, { chartId: (n) => ids[n - 1] });
  assert.deepEqual(
    changes.map((c) => c.text),
    ids.map((id) => `::chart-asset{ref="ws/${id}"}`),
  );
  assert.ok(changes[0].range[1] <= changes[1].range[0]);
  let built = "",
    at = 0;
  for (const { range, text: placement } of changes) {
    built += text.slice(at, range[0]) + placement;
    at = range[1];
  }
  assert.equal(built + text.slice(at), rewritten);
});

test("charts of two versions are matched by block, name, content, then an only title", () => {
  const item = (label, source, blockId = null) => ({
    label,
    blockId,
    source: source && {
      name: null,
      title: null,
      hash: label,
      occurrence: 0,
      ...source,
    },
  });
  const pairs = (charts, others) =>
    [...matchCharts(charts, others)].map(([a, b]) => [a.label, b.label]);
  assert.deepEqual(
    pairs(
      [
        item("edited block", {}, BLOCK_ID),
        item("edited named", { name: "rev" }),
        item("moved", { hash: "same", occurrence: 0 }),
        item("retitled data", { title: "Costs" }),
        item("broken", null),
        item("new", { title: "Nobody has this" }),
      ],
      [
        item("Costs", { title: "Costs" }),
        item("moved in original", { hash: "same", occurrence: 3 }),
        item("named", { name: "rev" }),
        item("block", {}, BLOCK_ID),
        item("broken there", null),
      ],
    ),
    [
      ["edited block", "block"],
      ["edited named", "named"],
      ["moved", "moved in original"],
      ["retitled data", "Costs"],
    ],
  );
  // Equal charts pair by their place; each is taken once.
  const equal = (label, occurrence) => item(label, { hash: "h", occurrence });
  assert.deepEqual(
    pairs(
      [equal("b", 1), equal("a", 0), equal("c", 2)],
      [equal("A", 0), equal("B", 1)],
    ).sort(),
    [
      ["a", "A"],
      ["b", "B"],
    ],
  );
  // A title two charts share says nothing.
  assert.deepEqual(
    pairs(
      [item("x", { title: "T" }), item("y", { title: "T" })],
      [item("z", { title: "T" })],
    ),
    [],
  );
});

test("stored diagnostics move with the text; one inside a replaced chart goes with it", () => {
  const changes = [
    { range: [10, 30], text: "12345" },
    { range: [50, 60], text: "x".repeat(20) },
  ];
  const at = (severity, ...range) => ({ severity, code: severity, range });
  const warning = { severity: "warning", code: "whole" };
  assert.deepEqual(
    diagnosticsAfter(
      [
        at("warning", 2, 4),
        at("error", 12, 20),
        at("warning", 40, 42),
        at("warning", 70, 71),
        warning,
      ],
      false,
      changes,
    ),
    {
      diagnostics: [
        at("warning", 2, 4),
        at("warning", 25, 27),
        at("warning", 65, 66),
        warning,
      ],
      valid: true,
    },
  );
  // Another error keeps the revision invalid, and so does one nothing names.
  assert.equal(
    diagnosticsAfter([at("error", 12, 20), at("error", 70, 71)], false, changes)
      .valid,
    false,
  );
  assert.equal(diagnosticsAfter([], false, changes).valid, false);
  assert.equal(diagnosticsAfter([], true, changes).valid, true);
});

test("totals count charts by form, type, new form, unknown key and reason", () => {
  const first = one(
    doc(
      ":::chart{type=bar height=1}\nrecipe: x\n---\na,b\nx,1\n:::\n\n:::chart{type=choropleth}\na,b\nAUT,1\n:::\n",
    ),
  );
  const second = inventoryCharts({
    kind: "story",
    text: "# S\n\n:::chart{type=bar}\na,b\nx,1\n:::\n",
  });
  const empty = one(doc("# Nothing\n"));
  const totals = summarizeInventories([first, second, empty]);
  assert.deepEqual(totals, {
    documents: 3,
    documentsWithCharts: 2,
    charts: 3,
    convertible: 2,
    notConvertible: 1,
    byForm: { inline: 2, story: 1 },
    byType: { bar: 2, choropleth: 1 },
    byTargetForm: { columns: 2 },
    byUnknownKey: { "attribute.height": 1, "head.recipe": 1 },
    byReason: {
      [REFUSALS.choropleth]: 1,
    },
    placementProblems: 0,
  });
  assert.deepEqual(OLD_CHART_FORMS, ["inline", "block", "story"]);
});

test("the dry run's command line, configuration and output stay read only and local", () => {
  assert.deepEqual(parseDryRunArgs([]), {
    json: false,
    details: false,
    out: null,
  });
  assert.deepEqual(
    parseDryRunArgs(["--json", "--details", "--out", ".local/charts.json"]),
    { json: true, details: true, out: ".local/charts.json" },
  );
  assert.throws(() => parseDryRunArgs(["--apply"]), /Unknown argument/);
  assert.throws(() => parseDryRunArgs(["--out"]), /needs a file/);
  const root = "/repo";
  assert.equal(reportPath(".local/a/b.txt", root), "/repo/.local/a/b.txt");
  for (const outside of [
    "report.txt",
    ".local",
    ".local/../x.txt",
    "/tmp/x.txt",
    "../.local/x.txt",
  ])
    assert.throws(() => reportPath(outside, root), /under \.local/, outside);
  assert.throws(() => loadDryRunEnvironment({}), /never falls back/);
  assert.throws(
    () =>
      loadDryRunEnvironment({
        ATLAS_CHART_DRY_RUN_DATABASE_URL: "postgres://x",
        ATLAS_CHART_DRY_RUN_DATABASE_TLS: "off",
      }),
    /verify or disable/,
  );
  const inventory = one(doc(":::chart{type=bar}\na,b\nx,1\n:::\n"));
  const report = formatReport(
    {
      documents: [
        {
          id: "d1",
          title: "Sales",
          kind: "doc",
          trashed: false,
          folderId: "f1",
          ownerId: "o1",
          inventory,
        },
      ],
      totals: {
        ...summarizeInventories([inventory]),
        openChartComments: 0,
        trashedWithCharts: 0,
        publishedBehindHeadWithCharts: 0,
      },
    },
    { details: true },
  );
  assert.match(report, /Nothing was written/);
  assert.match(report, /Old charts: 1 \(1 would convert, 0 would not\)/);
  assert.match(report, /Document d1 "Sales" \(doc\), folder f1, owner o1/);
  assert.match(
    report,
    /Lines 4-7 become: ::chart-asset\{ref="ws\/00000000-0000-4000-8000-000000000001"\}/,
  );
});
