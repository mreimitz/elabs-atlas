/**
 * DG-555: what a chart sheet draws (src/chart/chart-sheet-model.mjs), on the starter sample
 * (on-time delivery, six regions, twelve months): the filled texts, the parts at each width,
 * the panels and their scale, the marks and the side of a reference line's label, the
 * emphasis, the step of the walkthrough and the text alternative of each panel.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { CHART_FORMS, PART_WIDTHS } from "../../src/spec/chart-schema.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import {
  chartSheetModel,
  niceScale,
  PANEL_MIN_WIDTH,
  PART_SPANS,
  SHEET_WIDTHS,
  sheetDrawMode,
} from "../../src/chart/chart-sheet-model.mjs";

/** The starter, optionally with its text changed before it is read. */
function sample(edit = (text) => text, starter = "figures-and-note") {
  const { chart, diagnostics } = loadChart(edit(CHART_STARTERS[starter]));
  assert.deepEqual(diagnostics, []);
  return chart;
}
const REGIONS = ["North", "East", "South", "West", "Central", "Islands"];
const HEADLINE = "2 of 6 regions ended the year below the 90 % target";
const TARGET_LINE =
  "  - { id: target, kind: reference-line, value: 90, label: Target, shade: below }";
/** The starter with marks added after its reference line. */
const withMarks = (...lines) =>
  sample((text) => {
    assert.ok(text.includes(TARGET_LINE));
    return text.replace(TARGET_LINE, [TARGET_LINE, ...lines].join("\n"));
  });
const panelOf = (model, key) =>
  model.plot.panels.find((panel) => panel.key === key);

test("the headline is filled from the chart's values and names the sheet", () => {
  const model = chartSheetModel(sample());
  assert.equal(model.headline.text, HEADLINE);
  assert.equal(model.name, HEADLINE);
  assert.deepEqual(model.unresolved, []);
  assert.equal(
    model.subheader.text,
    "Share of orders delivered on time, by region and month.",
  );
  assert.equal(
    model.source.text,
    "On-time delivery, share of orders, monthly, 2026. Source: sample data.",
  );
  assert.equal(model.width, "full");
  assert.equal(model.pixelWidth, SHEET_WIDTHS.full);
});

test("the headline follows the reference line", () => {
  const model = chartSheetModel(
    sample((text) => text.replace("value: 90,", "value: 93,")),
  );
  assert.equal(
    model.headline.text,
    "3 of 6 regions ended the year below the 93 % target",
  );
});

test("a slot that is switched off or empty is not drawn, and the title names the sheet", () => {
  const model = chartSheetModel(
    sample((text) =>
      text
        .replace(/headline:\n {4}text: .*\n/, 'headline:\n    text: ""\n')
        .replace(
          /source:\n {4}text: .*\n/,
          "source:\n    text: Sample\n    show: false\n",
        ),
    ),
  );
  assert.equal(model.headline, null);
  assert.equal(model.source, null);
  assert.equal(model.name, "On-time delivery 2026");
});

test("a placeholder without a value in the step is reported", () => {
  const model = chartSheetModel(sample(), { step: "step-overview" });
  assert.deepEqual(model.unresolved, ["below.count", "reference.value"]);
  assert.match(model.headline.text, /of 6 regions/);
});

test("the named part widths are columns of twelve", () => {
  for (const width of Object.values(PART_WIDTHS).flat())
    assert.ok(PART_SPANS[width] >= 1 && PART_SPANS[width] <= 12, width);
  assert.deepEqual(PART_SPANS, {
    quarter: 3,
    third: 4,
    half: 6,
    "two-thirds": 8,
    full: 12,
  });
});

test("the parts keep their authored order and width on the full sheet", () => {
  const { parts } = chartSheetModel(sample());
  assert.deepEqual(
    parts.map((part) => [part.id, part.kind, part.span]),
    [
      ["figure-below", "figure", 3],
      ["figure-lowest", "figure", 3],
      ["figure-average", "figure", 3],
      ["figure-gain", "figure", 3],
      ["chart", "chart", 8],
      ["note", "text", 4],
    ],
  );
  assert.deepEqual(
    parts.filter((part) => part.kind === "figure").map((part) => part.value),
    ["2", "84 %", "91 %", "+7 %"],
  );
  const lowest = parts[1];
  assert.equal(lowest.seriesKey, "South");
  assert.equal(lowest.emphasised, true);
  assert.equal(parts[0].emphasised, false);
  assert.ok(parts[0].label.length > 0);
  assert.match(parts[5].text, /^South is the only region/);
});

test("a text column gives the chart and a text the whole row, figures stay side by side", () => {
  const { parts } = chartSheetModel(sample(), { width: "column" });
  assert.deepEqual(
    parts.map((part) => part.span),
    [3, 3, 3, 3, 12, 12],
  );
});

test("a phone stacks the parts and leaves out the ones marked phone: hide", () => {
  const { parts, pixelWidth } = chartSheetModel(sample(), { width: "phone" });
  assert.equal(pixelWidth, SHEET_WIDTHS.phone);
  assert.deepEqual(
    parts.map((part) => [part.id, part.span]),
    [
      ["figure-below", 12],
      ["figure-lowest", 12],
      ["chart", 12],
      ["note", 12],
    ],
  );
});

test("a chart without parts is the chart alone", () => {
  for (const width of ["full", "column", "phone"]) {
    const { parts } = chartSheetModel(sample(undefined, "chart-only"), {
      width,
    });
    assert.deepEqual(parts, [{ id: "chart", kind: "chart", span: 12 }]);
  }
});

test("an unknown width is the full sheet and an unknown step the chart as authored", () => {
  const model = chartSheetModel(sample(), { width: "poster", step: "nope" });
  assert.equal(model.width, "full");
  assert.equal(model.step, null);
  assert.equal(model.headline.text, HEADLINE);
});

test("panels: one small chart per value of the panel column, in data order", () => {
  const { plot } = chartSheetModel(sample());
  assert.equal(plot.split, true);
  assert.deepEqual(
    plot.panels.map((panel) => panel.key),
    REGIONS,
  );
  for (const panel of plot.panels) {
    assert.equal(panel.series.length, 1);
    assert.equal(panel.data.length, 12);
    assert.equal(panel.series[0].dataKey, "s0");
  }
  const south = panelOf({ plot }, "South");
  assert.deepEqual(south.data[0], { x: "2026-01", s0: 90 });
  assert.deepEqual(south.data.at(-1), { x: "2026-12", s0: 84 });
  assert.equal(south.lastText, "84 %");
  assert.deepEqual(plot.x, {
    key: "month",
    label: "Month",
    type: "date",
    values: south.data.map((row) => row.x),
  });
  assert.equal(plot.unit, "%");
});

test("panels follow panels.order", () => {
  const { plot } = chartSheetModel(
    sample((text) => text.replace("order: data,", "order: lowest-last-first,")),
  );
  assert.deepEqual(
    plot.panels.map((panel) => panel.key),
    ["South", "Islands", "Central", "West", "East", "North"],
  );
  // The reference line's label is written once, in the panel drawn first.
  assert.deepEqual(
    plot.panels.map((panel) => panel.marks.referenceLines[0].showLabel),
    [true, false, false, false, false, false],
  );
});

test("panels in a row: as many as fit the chart part, three at most", () => {
  const columns = (starter, width) =>
    chartSheetModel(sample(undefined, starter), { width }).plot.columns;
  assert.equal(columns("chart-only", "full"), 3);
  assert.equal(columns("figures-and-note", "full"), 3);
  assert.equal(columns("figures-and-note", "column"), 3);
  assert.equal(columns("figures-and-note", "phone"), 2);
  // Never narrower than the narrowest panel.
  for (const width of ["full", "column", "phone"]) {
    const { plot, pixelWidth } = chartSheetModel(sample(), { width });
    assert.ok(plot.columns * PANEL_MIN_WIDTH <= pixelWidth);
  }
});

test("a shared scale gives every panel one axis that holds the data and the line", () => {
  const { plot } = chartSheetModel(sample());
  assert.equal(plot.sharedScale, true);
  for (const panel of plot.panels) {
    assert.deepEqual(panel.y.domain, [80, 100]);
    // A small panel names the two ends of its axis.
    assert.deepEqual(panel.y.ticks, [80, 100]);
  }
});

test("without a shared scale each panel has its own axis", () => {
  const { plot } = chartSheetModel(
    sample((text) => text.replace("sharedScale: true", "sharedScale: false")),
  );
  assert.equal(plot.sharedScale, false);
  // Central runs from 91 to 92 against a line at 90; South from 84 to 90.
  assert.deepEqual(panelOf({ plot }, "Central").y.domain, [90, 92]);
  assert.deepEqual(panelOf({ plot }, "South").y.domain, [84, 90]);
});

test("without panels the chart is one drawing with every series", () => {
  const { plot } = chartSheetModel(
    sample((text) =>
      text.replace(
        "panels: { by: region, order: data, sharedScale: true }\n",
        "",
      ),
    ),
  );
  assert.equal(plot.split, false);
  assert.equal(plot.columns, 1);
  assert.equal(plot.panels.length, 1);
  const [panel] = plot.panels;
  assert.equal(panel.key, "chart");
  assert.deepEqual(
    panel.series.map((item) => [item.name, item.dataKey, item.tone]),
    REGIONS.map((name, index) => [
      name,
      `s${index}`,
      name === "South" ? "emphasis" : "context",
    ]),
  );
  assert.deepEqual(panel.data[0], {
    x: "2026-01",
    s0: 91,
    s1: 88,
    s2: 90,
    s3: 86,
    s4: 92,
    s5: 84,
  });
  // One chart names every step of its axis.
  assert.deepEqual(panel.y.ticks, [80, 85, 90, 95, 100]);
  assert.equal(panel.lastText, null);
  assert.equal(panel.marks.referenceLines[0].showLabel, true);
});

test("a gap in the data is a null in the row", () => {
  const { plot } = chartSheetModel(
    sample((text) => text.replace("    - [2026-06, South, 88]\n", "")),
  );
  const south = panelOf({ plot }, "South");
  assert.equal(south.data.length, 12);
  assert.deepEqual(south.data[5], { x: "2026-06", s0: null });
  assert.equal(south.series[0].count, 11);
});

test("the reference line's label sits under the line where the data ends on or above it", () => {
  const { plot } = chartSheetModel(sample());
  const side = (key) => panelOf({ plot }, key).marks.referenceLines[0];
  assert.equal(side("North").labelSide, "below"); // ends at 96
  assert.equal(side("South").labelSide, "above"); // ends at 84
  assert.equal(side("Islands").labelSide, "above"); // ends at 89
  assert.equal(side("North").text, "Target 90 %");
  assert.equal(side("North").shade, "below");
  // On the line counts as above it: the label goes under.
  const on = chartSheetModel(
    sample((text) => text.replace("value: 90,", "value: 89,")),
  );
  assert.equal(
    panelOf(on, "Islands").marks.referenceLines[0].labelSide,
    "below",
  );
});

test("a shade above and a shade switched off are carried as authored", () => {
  for (const shade of ["above", "off"]) {
    const { plot } = chartSheetModel(
      sample((text) => text.replace("shade: below", `shade: ${shade}`)),
    );
    assert.equal(plot.panels[0].marks.referenceLines[0].shade, shade);
  }
});

test("ranges are drawn in every panel and labelled in the first; a y range widens the axis", () => {
  const { plot } = chartSheetModel(
    withMarks(
      '  - { id: summer, kind: range, axis: x, from: "2026-06", to: "2026-08", label: Summer }',
      "  - { id: band, kind: range, axis: y, from: 70, to: 75, label: Poor }",
    ),
  );
  for (const [index, panel] of plot.panels.entries()) {
    assert.deepEqual(
      panel.marks.ranges.map((range) => [
        range.id,
        range.axis,
        range.from,
        range.to,
        range.label,
        range.showLabel,
      ]),
      [
        ["summer", "x", "2026-06", "2026-08", "Summer", index === 0],
        ["band", "y", 70, 75, "Poor", index === 0],
      ],
    );
    assert.deepEqual(panel.y.domain, [70, 100]);
  }
});

test("a note is drawn in the panel of its series, at that series' value", () => {
  const { plot } = chartSheetModel(
    withMarks(
      '  - { id: dip, kind: note, at: { x: "2026-07", series: South }, text: Strike week }',
      '  - { id: start, kind: note, at: { x: "2026-01" }, text: Year begins }',
    ),
  );
  assert.deepEqual(panelOf({ plot }, "South").marks.notes, [
    { id: "dip", x: "2026-07", y: 86, series: "South", text: "Strike week" },
  ]);
  // A note without a series sits on the first drawing.
  assert.deepEqual(plot.panels[0].marks.notes, [
    { id: "start", x: "2026-01", y: 91, series: "North", text: "Year begins" },
  ]);
  assert.deepEqual(panelOf({ plot }, "East").marks.notes, []);
  assert.match(
    panelOf({ plot }, "South").description,
    /Note at 2026-07: Strike week$/,
  );
});

test("emphasis by rule: the emphasised series and its panel, the rest as context", () => {
  const { plot } = chartSheetModel(sample());
  assert.deepEqual(plot.emphasis, { mode: "rule", key: "South" });
  for (const panel of plot.panels) {
    const emphasised = panel.key === "South";
    assert.equal(panel.emphasised, emphasised);
    assert.equal(panel.series[0].emphasised, emphasised);
    assert.equal(panel.series[0].tone, emphasised ? "emphasis" : "context");
  }
});

test("emphasis by pick names the picked series", () => {
  const { plot } = chartSheetModel(
    sample((text) =>
      text.replace(
        "emphasis: { mode: rule, rule: furthest-below-reference }\n",
        "emphasis: { mode: pick, pick: West }\n",
      ),
    ),
  );
  assert.deepEqual(plot.emphasis, { mode: "pick", key: "West" });
  assert.equal(panelOf({ plot }, "West").emphasised, true);
  assert.equal(panelOf({ plot }, "South").series[0].tone, "context");
});

test("emphasis off draws every series alike", () => {
  const { plot, parts } = chartSheetModel(
    sample((text) =>
      text.replace(
        "emphasis: { mode: rule, rule: furthest-below-reference }\n",
        "emphasis: { mode: off }\n",
      ),
    ),
  );
  assert.deepEqual(plot.emphasis, { mode: "off", key: null });
  for (const panel of plot.panels) {
    assert.equal(panel.emphasised, false);
    assert.equal(panel.series[0].tone, "plain");
  }
  assert.ok(parts.every((part) => part.kind !== "figure" || !part.emphasised));
});

test("the steps of the walkthrough change the marks and the emphasis", () => {
  const chart = sample();
  const overview = chartSheetModel(chart, { step: "step-overview" });
  assert.equal(overview.step, "step-overview");
  for (const panel of overview.plot.panels) {
    assert.deepEqual(panel.marks.referenceLines, []);
    assert.equal(panel.series[0].tone, "plain");
  }
  // The figure that counts against the line has no value without the line.
  assert.equal(overview.parts[0].value, null);

  const target = chartSheetModel(chart, { step: "step-target" });
  assert.equal(target.headline.text, HEADLINE);
  assert.equal(target.plot.panels[0].marks.referenceLines.length, 1);
  assert.ok(target.plot.panels.every((panel) => !panel.emphasised));

  const lowest = chartSheetModel(chart, { step: "step-lowest" });
  assert.equal(panelOf(lowest, "South").emphasised, true);
  assert.deepEqual(lowest.plot, chartSheetModel(chart).plot);
});

test("each panel has a text alternative: name, first and last value, relation to the line", () => {
  const { plot } = chartSheetModel(sample());
  assert.equal(
    panelOf({ plot }, "South").description,
    "South: from 90 % (2026-01) to 84 % (2026-12), ends below Target (90 %); emphasised.",
  );
  assert.equal(
    panelOf({ plot }, "North").description,
    "North: from 91 % (2026-01) to 96 % (2026-12), ends above Target (90 %).",
  );
  const on = chartSheetModel(
    sample((text) => text.replace("value: 90,", "value: 89,")),
  );
  assert.match(panelOf(on, "Islands").description, /ends on Target \(89 %\)/);
  const bare = chartSheetModel(sample(), { step: "step-overview" });
  assert.equal(
    panelOf(bare, "South").description,
    "South: from 90 % (2026-01) to 84 % (2026-12).",
  );
});

test("the model is the same for the same chart, step and width", () => {
  const chart = sample();
  assert.deepEqual(
    chartSheetModel(chart, { step: "step-target", width: "phone" }),
    chartSheetModel(chart, { step: "step-target", width: "phone" }),
  );
});

test("how a form is drawn: the sheet's own lines, the library's general drawing, or not yet", () => {
  assert.equal(sheetDrawMode("line"), "line");
  assert.equal(sheetDrawMode("area"), "auto");
  assert.equal(sheetDrawMode("stacked-bars"), "auto");
  // Types the library's general drawing does not take.
  assert.equal(sheetDrawMode("donut"), "none");
  assert.equal(sheetDrawMode("key-figure"), "none");
  // Forms nothing draws today.
  assert.equal(sheetDrawMode("slope"), "none");
  assert.equal(sheetDrawMode("no-such-form"), "none");
  for (const form of CHART_FORMS)
    if (form.draws === null) assert.equal(sheetDrawMode(form.id), "none");
});

test("a form the library draws is one chart, never panels", () => {
  const model = chartSheetModel(
    sample((text) => text.replace("form: line", "form: stacked-area")),
  );
  assert.deepEqual(model.form, {
    id: "stacked-area",
    label: "Stacked area",
    mode: "auto",
    draws: "area",
    stacked: true,
  });
  assert.equal(model.plot.split, false);
  assert.equal(model.plot.panels.length, 1);
  assert.equal(model.plot.panels[0].series.length, 6);
  assert.equal(model.headline.text, HEADLINE);
});

test("niceScale: both ends on a nice step, at most a handful of steps", () => {
  assert.deepEqual(niceScale(84, 96), {
    domain: [80, 100],
    ticks: [80, 85, 90, 95, 100],
  });
  assert.deepEqual(niceScale(0, 1), {
    domain: [0, 1],
    ticks: [0, 0.25, 0.5, 0.75, 1],
  });
  assert.deepEqual(niceScale(-3, 7).domain, [-5, 7.5]);
  assert.deepEqual(niceScale(0.12, 0.31).domain, [0.1, 0.35]);
  // Either order, and a flat span gets room on both sides.
  assert.deepEqual(niceScale(96, 84), niceScale(84, 96));
  const flat = niceScale(50, 50);
  assert.ok(flat.domain[0] < 50 && flat.domain[1] > 50);
  assert.deepEqual(niceScale(0, 0).domain, [-1, 1]);
  assert.deepEqual(niceScale(Number.NaN, 4), { domain: [0, 1], ticks: [0, 1] });
  for (const [low, high] of [
    [0, 7],
    [13, 977],
    [-0.004, 0.019],
    [1e6, 3.2e6],
  ]) {
    const { domain, ticks } = niceScale(low, high);
    assert.ok(domain[0] <= low && domain[1] >= high);
    assert.ok(
      ticks.length >= 2 && ticks.length <= 6,
      `${low}..${high}: ${ticks}`,
    );
    assert.equal(ticks[0], domain[0]);
    assert.equal(ticks.at(-1), domain[1]);
  }
});
