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
  figureTiles,
  formatSheetX,
  nearestPointIndex,
  niceScale,
  referenceLabelPlace,
  referenceLabelSide,
  xLabelCount,
  PANEL_MIN_WIDTH,
  PART_SPANS,
  referenceDifference,
  SHEET_WIDTHS,
  sheetDrawMode,
  sheetHover,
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

test("a step changes what is drawn, never what the headline and the figures say", () => {
  const chart = sample();
  const authored = chartSheetModel(chart);
  for (const step of chart.steps) {
    const model = chartSheetModel(chart, { step: step.id });
    assert.equal(model.headline.text, HEADLINE, step.id);
    assert.equal(model.name, HEADLINE, step.id);
    assert.deepEqual(model.unresolved, [], step.id);
    assert.deepEqual(model.subheader, authored.subheader, step.id);
    assert.deepEqual(
      model.parts.map((part) => [part.id, part.value ?? part.text ?? null]),
      authored.parts.map((part) => [part.id, part.value ?? part.text ?? null]),
      step.id,
    );
  }
  // The overview draws no line and no emphasis, and still says how many ended below it.
  const overview = chartSheetModel(chart, { step: "step-overview" });
  assert.equal(overview.parts[0].value, "2");
  assert.deepEqual(overview.plot.panels[0].marks.referenceLines, []);
});

test("a placeholder without a value in the chart as authored is reported", () => {
  const model = chartSheetModel(
    sample((text) =>
      text
        .replace(TARGET_LINE, "")
        .replace("marks:\n", "")
        .replace(/emphasis: \{ mode: rule[^}]*\}/g, "emphasis: { mode: off }")
        .replace(/marks: \[target\]/g, "marks: []"),
    ),
  );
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
    "three-quarters": 9,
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
    ["2", "84 %", "91 %", "+7 pp"],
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

test("a phone puts figures two in a row, stacks the rest and leaves out phone: hide", () => {
  const { parts, pixelWidth } = chartSheetModel(sample(), { width: "phone" });
  assert.equal(pixelWidth, SHEET_WIDTHS.phone);
  assert.deepEqual(
    parts.map((part) => [part.id, part.span]),
    [
      ["figure-below", 6],
      ["figure-lowest", 6],
      ["chart", 12],
      ["note", 12],
    ],
  );
});

test("a chart without parts is the chart alone", () => {
  for (const width of ["full", "column", "phone"]) {
    const model = chartSheetModel(sample(undefined, "chart-only"), {
      width,
    });
    const [{ view, ...part }, ...rest] = model.parts;
    assert.deepEqual(part, {
      id: "chart",
      kind: "chart",
      span: 12,
      small: false,
      low: false,
      form: "line",
      series: null,
      height: "medium",
    });
    assert.deepEqual(rest, []);
    // The one chart part draws the sheet's own drawing.
    assert.equal(view.plot, model.plot);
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
  // DG-563: the author's count is the most; a narrow width holds fewer.
  const set = (count, width) =>
    chartSheetModel(
      sample(
        (text) =>
          text.replace(
            "sharedScale: true }",
            `sharedScale: true, columns: ${count} }`,
          ),
        "chart-only",
      ),
      { width },
    ).plot.columns;
  assert.equal(set(2, "full"), 2);
  assert.equal(set(1, "full"), 1);
  // More than the three of before, where the width holds them.
  assert.ok(set(6, "full") > 3);
  assert.equal(set(6, "phone"), 2);
});

test("panels without `by` split by series; the baseline stands grey behind every panel", () => {
  const model = chartSheetModel(
    sample((text) =>
      text.replace(
        "panels: { by: region, order: data, sharedScale: true }",
        "panels: { baseline: Central }",
      ),
    ),
  );
  const { panels } = model.plot;
  // Central has no panel of its own: it is in every other one.
  assert.deepEqual(
    panels.map((panel) => panel.key),
    REGIONS.filter((region) => region !== "Central"),
  );
  for (const [index, panel] of panels.entries()) {
    const [behind, own] = panel.series;
    assert.equal(panel.series.length, 2);
    assert.equal(behind.key, "Central");
    assert.equal(behind.baseline, true);
    assert.equal(behind.tone, "context");
    assert.equal(behind.showName, index === 0);
    assert.equal(own.key, panel.key);
    // The panel's own value, not the baseline's, stands beside its title.
    assert.equal(panel.lastText, `${own.last.y} %`);
    assert.equal(panel.named, false);
  }
  // A stack would add the baseline up: none is drawn there.
  const stacked = chartSheetModel(
    sample((text) =>
      text
        .replace("form: line", "form: stacked-area")
        .replace(
          "panels: { by: region, order: data, sharedScale: true }",
          "panels: { baseline: Central }",
        ),
    ),
  );
  for (const panel of stacked.plot.panels)
    assert.deepEqual(
      panel.series.map((item) => item.key),
      [panel.key],
    );
});

test("an authored panel title holds the values of that panel alone", () => {
  const model = chartSheetModel(
    sample((text) =>
      text.replace(
        "panels: { by: region, order: data, sharedScale: true }",
        'panels: { by: region, title: "{panel.name} ended at {latest.value}" }',
      ),
    ),
  );
  for (const panel of model.plot.panels) {
    const own = panel.series.find((item) => item.key === panel.key);
    assert.equal(panel.title, `${panel.key} ended at ${own.last.y}`);
    // The title says what it wants: the last value is not added beside it.
    assert.equal(panel.lastText, null);
  }
  assert.deepEqual(model.unresolved, []);
  // A value a panel does not have stays as written and is reported, like a headline's.
  const percents = chartSheetModel(
    sample((text) =>
      text.replace(
        "panels: { by: region, order: data, sharedScale: true }",
        'panels: { by: region, title: "{panel.name}: {contributor.name}" }',
      ),
    ),
  );
  assert.equal(percents.plot.panels[0].title, "North: {contributor.name}");
  assert.deepEqual(percents.unresolved, ["contributor.name"]);
});

test("panels of wide data are one per value column, titled with its label", () => {
  const { chart, diagnostics } = loadChart(`chart: 1
title: Sales
form: columns
data:
  columns:
    - { key: month, label: Month, type: date }
    - { key: north, label: North shop, type: number }
    - { key: south, label: South shop, type: number }
  rows:
    - [2026-01, 4, 6]
    - [2026-02, 5, 7]
encoding: { x: month, y: [north, south] }
panels: {}
parts:
  - { id: chart, kind: chart }
`);
  assert.deepEqual(diagnostics, []);
  const { plot } = chartSheetModel(chart);
  assert.equal(plot.split, true);
  assert.deepEqual(
    plot.panels.map((panel) => [panel.key, panel.title]),
    [
      ["north", "North shop"],
      ["south", "South shop"],
    ],
  );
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

test("two colours against a reference line follow the one line a panel draws, else the emphasised one", () => {
  const good = (edit = (text) => text) =>
    chartSheetModel(
      sample((text) => edit(text.replace("shade: below", "shade: good-above"))),
    );
  // In panels, each panel's own line.
  for (const panel of good().plot.panels) {
    const [line] = panel.marks.referenceLines;
    assert.equal(line.shade, "good-above");
    const own = panel.series.filter((item) => !item.baseline);
    assert.equal(own.length, 1);
    assert.equal(line.follows, own[0].dataKey);
  }
  // One chart of six lines: the emphasised one, and none without an emphasis.
  const together = (text) =>
    text.replace(
      "panels: { by: region, order: data, sharedScale: true }\n",
      "",
    );
  const [panel] = good(together).plot.panels;
  const emphasised = panel.series.filter((item) => item.emphasised);
  assert.equal(panel.series.length, 6);
  assert.equal(emphasised.length, 1);
  assert.equal(panel.marks.referenceLines[0].follows, emphasised[0].dataKey);
  const plain = good((text) =>
    together(text).replace(
      /^emphasis: \{ mode: rule[^}]*\}$/m,
      "emphasis: { mode: off }",
    ),
  );
  assert.equal(plain.plot.panels[0].marks.referenceLines[0].follows, null);
  // A shade of one colour follows no line.
  for (const panel of chartSheetModel(sample()).plot.panels)
    assert.equal(panel.marks.referenceLines[0].follows, null);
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
  assert.deepEqual(plot.emphasis, {
    mode: "rule",
    key: "South",
    keys: ["South"],
    marks: [],
  });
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
  assert.deepEqual(plot.emphasis, {
    mode: "pick",
    key: "West",
    keys: ["West"],
    marks: [],
  });
  assert.equal(panelOf({ plot }, "West").emphasised, true);
  assert.equal(panelOf({ plot }, "South").series[0].tone, "context");
});

test("DG-563: picks set apart several series and single points", () => {
  const pick = (picks) =>
    chartSheetModel(
      sample((text) =>
        text.replace(
          "emphasis: { mode: rule, rule: furthest-below-reference }\n",
          `emphasis: { mode: pick, picks: ${picks} }\n`,
        ),
      ),
    ).plot;
  const several = pick("[{ series: West }, { series: North }]");
  assert.deepEqual(several.emphasis.keys, ["North", "West"]);
  assert.deepEqual(several.emphasis.marks, []);
  assert.equal(panelOf({ plot: several }, "North").emphasised, true);
  assert.equal(panelOf({ plot: several }, "West").emphasised, true);
  assert.equal(panelOf({ plot: several }, "South").series[0].tone, "context");
  // One point: its series is drawn in colour and the point itself is named.
  const point = pick('[{ series: South, x: "2026-07" }]');
  assert.deepEqual(point.emphasis, {
    mode: "pick",
    key: "South",
    keys: ["South"],
    marks: [{ series: "South", x: "2026-07" }],
  });
  assert.equal(panelOf({ plot: point }, "South").series[0].tone, "emphasis");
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
  assert.deepEqual(plot.emphasis, {
    mode: "off",
    key: null,
    keys: [],
    marks: [],
  });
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
  // The figure that counts against the line keeps the value of the chart as authored.
  assert.equal(overview.parts[0].value, "2");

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

test("how a form is drawn: the sheet's own lines, the library's general drawing, cards, or not yet", () => {
  assert.equal(sheetDrawMode("line"), "line");
  assert.equal(sheetDrawMode("area"), "auto");
  assert.equal(sheetDrawMode("stacked-bars"), "auto");
  // DG-557: a donut is the library's pie with a hole, key figures are tiles of the sheet's own.
  assert.equal(sheetDrawMode("donut"), "auto");
  assert.equal(sheetDrawMode("key-figure"), "tiles");
  // Key-figure card forms: the card sheet.
  for (const form of CHART_FORMS)
    if (form.card) assert.equal(sheetDrawMode(form.id), "card");
  // Forms nothing draws today.
  assert.equal(sheetDrawMode("slope"), "none");
  assert.equal(sheetDrawMode("no-such-form"), "none");
  for (const form of CHART_FORMS)
    if (form.draws === null) assert.equal(sheetDrawMode(form.id), "none");
});

test("a library area, bar or pie splits into panels on one scale; a stream is one chart", () => {
  const model = chartSheetModel(
    sample((text) => text.replace("form: line", "form: stacked-area")),
  );
  assert.deepEqual(model.form, {
    id: "stacked-area",
    label: "Stacked area",
    mode: "auto",
    draws: "area",
    stacked: true,
    // DG-557: amounts, not shares of 100 %.
    shares: false,
    lying: false,
    middle: false,
    design: {},
    // DG-555: both axes have options of their own, so a selection can name them.
    axes: ["value", "category"],
  });
  // DG-563: one library drawing per region, each holding its colour and the shared axis.
  assert.equal(model.plot.split, true);
  assert.deepEqual(
    model.plot.panels.map((panel) => panel.key),
    REGIONS,
  );
  const ranges = model.plot.panels.map((panel) => panel.range);
  assert.ok(ranges[0] !== null);
  for (const range of ranges) assert.deepEqual(range, ranges[0]);
  assert.deepEqual(
    model.plot.panels.map((panel) => panel.series[0].color),
    REGIONS.map((_, index) => `var(--chart-${index + 1})`),
  );
  for (const panel of model.plot.panels) assert.ok(panel.library);
  assert.equal(model.headline.text, HEADLINE);

  // On scales of their own, each panel keeps its own axis: North, ten times larger, ends higher.
  const own = chartSheetModel(
    sample((text) =>
      text
        .replace("form: line", "form: columns")
        .replace("sharedScale: true", "sharedScale: false")
        .replace(/, North, (\d+)\]/g, (_, value) => `, North, ${value * 10}]`),
    ),
  );
  assert.equal(own.plot.split, true);
  const [north, ...others] = own.plot.panels.map((panel) => panel.range);
  assert.ok(north[1] > 900);
  for (const range of others) assert.ok(range[1] <= 100);
  // A pie has no axis to share.
  const pies = chartSheetModel(
    sample((text) => text.replace("form: line", "form: pie")),
  );
  assert.equal(pies.plot.split, true);
  assert.ok(pies.plot.panels.every((panel) => panel.range === null));

  const stream = chartSheetModel(
    sample((text) => text.replace("form: line", "form: stream")),
  );
  assert.equal(stream.plot.split, false);
  assert.equal(stream.plot.panels.length, 1);
  assert.equal(stream.plot.panels[0].series.length, 6);
});

test("a narrow drawing asks for fewer x labels, a wide one for six at most", () => {
  assert.deepEqual(
    [0, 100, 200, 254, 311, 900].map(xLabelCount),
    [2, 2, 3, 4, 5, 6],
  );
});

test("a reference line's label changes sides where it would leave the drawing", () => {
  assert.equal(referenceLabelSide("below", 50, 100), "below");
  assert.equal(referenceLabelSide("below", 100, 100), "above", "on the axis");
  assert.equal(referenceLabelSide("above", 50, 100), "above");
  assert.equal(referenceLabelSide("above", 0, 100), "below", "at the top");
});

test("a reference line's label stands where no data line runs through it", () => {
  // A drawing 450 wide: the value 90 at y 80, one unit is 8 pixels.
  const line = (...values) =>
    values.map((value, at) =>
      value === null
        ? null
        : [(at * 450) / (values.length - 1), 80 + (90 - value) * 8],
    );
  const place = (side, lines, text = "Target 90 %") =>
    referenceLabelPlace({ side, y: 80, text }, lines, 450, 320);
  const far = line(60, 62, 66, 70, 71, 74);
  assert.deepEqual(place("above", [far]), {
    x: 450,
    anchor: "end",
    side: "above",
  });
  // Two lines end just above the target: above it and below it at the end are both taken.
  const supply = line(64, 70, 77, 83, 88, 92);
  const marketing = line(80, 82, 85, 87, 90, 91);
  assert.deepEqual(place("above", [supply, marketing, far]), {
    x: 0,
    anchor: "start",
    side: "above",
  });
  // Only the side above is taken.
  assert.equal(place("above", [line(91, 91, 91)]).side, "below");
  assert.equal(place("above", [line(91, 91, 91)]).anchor, "end");
  // Both ends taken, the middle free.
  const middle = place("above", [line(91, 120, 120, 91), line(89, 60, 60, 89)]);
  assert.equal(middle.anchor, "middle");
  // A gap in the data is no line; nowhere free keeps the usual place.
  assert.equal(place("above", [line(60, null, 120)]).anchor, "end");
  const full = [line(91, 91), line(89, 89)];
  assert.deepEqual(place("below", full), {
    x: 450,
    anchor: "end",
    side: "below",
  });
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

// ---------------------------------------------------------------- hover

test("hover: the pointer snaps to the nearest point on x", () => {
  const positions = [0, 20, 40, 60];
  assert.equal(nearestPointIndex(positions, -50), 0);
  assert.equal(nearestPointIndex(positions, 9), 0);
  assert.equal(nearestPointIndex(positions, 11), 1);
  // Half way, the earlier point.
  assert.equal(nearestPointIndex(positions, 30), 1);
  assert.equal(nearestPointIndex(positions, 500), 3);
  assert.equal(nearestPointIndex([Number.NaN, 5], 0), 1);
  assert.equal(nearestPointIndex([], 10), -1);
});

test("hover: an x value is written as a reader reads it", () => {
  assert.equal(formatSheetX("2026-06", "date"), "Jun 2026");
  assert.equal(formatSheetX("2026-06-02", "date"), "2 Jun 2026");
  assert.equal(formatSheetX("2026", "date"), "2026");
  assert.equal(formatSheetX("2026-13", "date"), "2026-13");
  assert.equal(formatSheetX("2026-06", "text"), "2026-06");
  assert.equal(formatSheetX("Q2", "text"), "Q2");
  assert.equal(formatSheetX(7, "number"), "7");
  assert.equal(formatSheetX(null, "date"), "");
});

test("hover: a value against a reference line", () => {
  const line = { id: "target", value: 90, label: "Target" };
  assert.deepEqual(referenceDifference(88, line), {
    id: "target",
    relation: "below",
    delta: -2,
    text: "2 below Target",
  });
  assert.equal(referenceDifference(94, line).text, "4 above Target");
  assert.equal(referenceDifference(90, line).text, "On Target");
  assert.equal(referenceDifference(89.5, line, 1).text, "0.5 below Target");
  // Written without decimals the value reads as the line's: it is on it.
  assert.equal(referenceDifference(90.2, line, 0).relation, "on");
  assert.equal(
    referenceDifference(80, { id: "a", value: 90, label: "" }).text,
    "10 below the reference line",
  );
});

test("hover: every panel has its own value at the same x", () => {
  const model = chartSheetModel(sample());
  const june = model.plot.x.values.indexOf("2026-06");
  assert.equal(june, 5);
  const hover = sheetHover(model, june, "South");
  assert.equal(hover.x, "2026-06");
  assert.equal(hover.xText, "Jun 2026");
  assert.deepEqual(
    hover.panels.map((panel) => panel.key),
    REGIONS,
  );
  for (const panel of hover.panels) {
    const drawn = panelOf(model, panel.key);
    assert.equal(panel.rows.length, 1);
    assert.equal(
      panel.rows[0].value,
      drawn.data[june][drawn.series[0].dataKey],
    );
    assert.equal(panel.valueText, `${panel.rows[0].value} %`);
  }
  const south = hover.panels.find((panel) => panel.key === "South");
  assert.equal(south.rows[0].name, "South");
  assert.equal(south.rows[0].text, "88 %");
  assert.deepEqual(south.rows[0].differences, [
    { id: "target", relation: "below", delta: -2, text: "2 below Target" },
  ]);
  assert.equal(hover.panelKey, "South");
  assert.equal(hover.sentence, "Jun 2026: South 88 %, 2 below Target.");
});

test("hover: the sentence is about one panel; the first when none is named", () => {
  const model = chartSheetModel(sample());
  assert.equal(sheetHover(model, 5).panelKey, "North");
  assert.equal(
    sheetHover(model, 5, "Nowhere").sentence,
    sheetHover(model, 5, "North").sentence,
  );
  assert.equal(
    sheetHover(model, 0, "South").sentence,
    "Jan 2026: South 90 %, On Target.",
  );
});

test("hover: no difference where the step draws no reference line", () => {
  const model = chartSheetModel(sample(), { step: "step-overview" });
  const hover = sheetHover(model, 5, "South");
  assert.deepEqual(hover.panels[2].rows[0].differences, []);
  assert.equal(hover.sentence, "Jun 2026: South 88 %.");
});

test("hover: one chart lists every series; a gap has no value", () => {
  const model = chartSheetModel(
    sample((text) =>
      text
        .replace("panels: { by: region, order: data, sharedScale: true }", "")
        .replace("[2026-06, South, 88]", "[2026-06, South, null]"),
    ),
  );
  assert.equal(model.plot.split, false);
  const hover = sheetHover(model, 5);
  assert.equal(hover.panels.length, 1);
  assert.equal(hover.panels[0].valueText, null);
  assert.deepEqual(
    hover.panels[0].rows.map((row) => row.name),
    REGIONS,
  );
  const south = hover.panels[0].rows[2];
  assert.equal(south.value, null);
  assert.equal(south.text, null);
  assert.deepEqual(south.differences, []);
  assert.match(hover.sentence, /^Jun 2026: North 94 %, 4 above Target; /);
  assert.match(hover.sentence, /; South no value; /);
});

test("hover: an index outside the x values is no hover", () => {
  const model = chartSheetModel(sample());
  assert.equal(sheetHover(model, -1), null);
  assert.equal(sheetHover(model, 12), null);
  assert.equal(sheetHover(model, 1.5), null);
  assert.notEqual(sheetHover(model, 11), null);
});

// DG-557: key figures.
const figures = (rows, { columns = ["Now", "Before"], more = {} } = {}) => {
  const { chart, diagnostics } = loadChart(
    JSON.stringify({
      chart: 1,
      title: "Orders",
      form: "key-figure",
      data: {
        columns: [
          { key: "name", label: "Figure", type: "text" },
          ...columns.map((label, at) => ({
            key: `v${at}`,
            label,
            type: "number",
          })),
        ],
        rows,
      },
      encoding: { x: "name", y: columns.map((_, at) => `v${at}`) },
      parts: [{ id: "chart", kind: "chart", width: "full" }],
      ...more,
    }),
  );
  assert.ok(chart, JSON.stringify(diagnostics));
  const { plot } = chartSheetModel(chart);
  assert.equal(plot.panels.length, 1);
  return figureTiles(plot, plot.panels[0]);
};

test("a key-figure chart has one tile per row: its name, its value, how far it is from the second value", () => {
  const { tiles, more } = figures([
    ["Orders", 1234.5, 1100],
    ["Returns", 40, 50],
    ["Stock", 7, 7],
    ["New", 12, 0],
    ["Debt", -50, -100],
    ["Not counted", null, 3],
    ["No earlier value", 5, null],
  ]);
  assert.equal(more, null);
  assert.deepEqual(
    tiles.map(({ name, value, change }) => [
      name,
      value,
      change?.text ?? null,
      change?.direction ?? null,
    ]),
    [
      ["Orders", "1234.5", "+12.2 % vs Before", "up"],
      ["Returns", "40", "−20 % vs Before", "down"],
      ["Stock", "7", "±0 % vs Before", "flat"],
      // Nothing to take a percentage of: the difference itself.
      ["New", "12", "+12 vs Before", "up"],
      // From -100 to -50 is a rise.
      ["Debt", "−50", "+50 % vs Before", "up"],
      ["Not counted", "–", null, null],
      ["No earlier value", "5", null, null],
    ],
  );
});

test("a key-figure chart without a second value shows no change; twelve tiles at most, the rest is said", () => {
  const rows = Array.from({ length: 14 }, (_, at) => [`Figure ${at}`, at]);
  const { tiles, more } = figures(rows, { columns: ["Now"] });
  assert.equal(tiles.length, 12);
  assert.ok(tiles.every((tile) => tile.change === null));
  assert.equal(more, "2 more in the data");
  assert.equal(
    figures(rows, { columns: ["Now"], more: { language: "de" } }).more,
    "2 weitere in den Daten",
  );
  assert.equal(
    figures([["A", 3, 2]], { more: { language: "de" } }).tiles[0].change.text,
    "+50 % gegenüber Before",
  );
});

/** DG-563: two regions' sales against a goal per row; `head` edits the text before it is read. */
function goalsModel(edit = (text) => text) {
  const { chart, diagnostics } = loadChart(
    edit(`chart: 1
title: Sales against goal
form: line
data:
  columns:
    - { key: month, label: Month, type: date }
    - { key: region, label: Region, type: text }
    - { key: sales, label: Sales, type: number }
    - { key: goal, label: Goal, type: number }
  rows:
    - [2026-01, North, 10, 12]
    - [2026-02, North, 11, 12]
    - [2026-01, South, 8, 9]
    - [2026-02, South, 7, 30]
encoding: { x: month, y: sales, series: region }
panels: { by: region }
marks:
  - { id: goal, kind: target, column: goal }
parts:
  - { id: chart, kind: chart, width: full }
`),
  );
  assert.deepEqual(diagnostics, []);
  return chartSheetModel(chart);
}

test("a target is a tick per row of the series a panel draws, held by the axis", () => {
  const [north, south] = goalsModel().plot.panels;
  for (const [panel, values, rows, label] of [
    [north, [12, 12], [0, 1], true],
    [south, [9, 30], [2, 3], false],
  ]) {
    const [target] = panel.marks.targets;
    assert.equal(target.text, "Goal");
    assert.equal(target.showLabel, label);
    assert.equal(target.waiting, false);
    assert.equal(target.follows, panel.series[0].dataKey);
    assert.deepEqual(
      target.points.map((point) => point.value),
      values,
    );
    assert.deepEqual(
      target.points.map((point) => point.row),
      rows,
    );
  }
  // The shared axis holds the highest tick, though no line reaches it.
  assert.ok(north.y.domain[1] >= 30);
  // One chart of two lines and nothing emphasised: no series to follow, no tick.
  const together = goalsModel((text) =>
    text.replace("panels: { by: region }\n", ""),
  );
  const [target] = together.plot.panels[0].marks.targets;
  assert.equal(target.waiting, true);
  assert.deepEqual(target.points, []);
  // Without a series column, the first row of each x value counts.
  const wide = goalsModel((text) =>
    text
      .replace("panels: { by: region }\n", "")
      .replace("series: region", "series: null"),
  );
  assert.deepEqual(
    wide.plot.panels[0].marks.targets[0].points.map((point) => point.value),
    [12, 12],
  );
});
