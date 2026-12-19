/**
 * DG-555: the edits the chart editor makes (src/chart/chart-edit.mjs) and its undo history
 * (src/chart/chart-history.mjs), on the starter sample. Every edit leaves a chart the format
 * accepts, or returns the format's diagnostics and no chart; the chart given is never changed.
 *
 * Run: node --test scripts/tests/chart-edit.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { loadChart, serializeChart } from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { computeChartValues } from "../../src/spec/chart-values.mjs";
import * as edit from "../../src/chart/chart-edit.mjs";
import {
  canRedo,
  canUndo,
  createHistory,
  recordChart,
  redoChart,
  sealHistory,
  undoChart,
} from "../../src/chart/chart-history.mjs";

function sample(starter = "figures-and-note") {
  const { chart, diagnostics } = loadChart(CHART_STARTERS[starter]);
  assert.deepEqual(diagnostics, []);
  return chart;
}

/** The edited chart of a result that must have succeeded; it survives a write and a read. */
function ok(result) {
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.chart);
  const again = loadChart(serializeChart(result.chart));
  assert.deepEqual(again.diagnostics, []);
  assert.deepEqual(again.chart, result.chart);
  return result.chart;
}

/** The codes of a result that must have been refused. */
function refused(result) {
  assert.equal(result.chart, null);
  assert.ok(result.diagnostics.length > 0);
  assert.equal(edit.editFailed(result), true);
  for (const item of result.diagnostics) {
    assert.equal(item.severity, "error");
    assert.equal(typeof item.message, "string");
  }
  return result.diagnostics.map((item) => item.code);
}

test("an edit never changes the chart it is given", () => {
  const chart = sample();
  const before = JSON.stringify(chart);
  ok(edit.setTitle(chart, "Another name"));
  ok(edit.removeMark(chart, "target"));
  ok(edit.movePart(chart, "figure-lowest", -1));
  ok(edit.setCell(chart, 0, 2, "50"));
  refused(edit.setTitle(chart, ""));
  assert.equal(JSON.stringify(chart), before);
});

test("title: set, and an empty one is refused", () => {
  assert.equal(ok(edit.setTitle(sample(), "Delivery")).title, "Delivery");
  assert.deepEqual(refused(edit.setTitle(sample(), "")), ["out-of-range"]);
});

test("form: a buildable one is set; one that cannot be built yet, or is unknown, is refused", () => {
  assert.equal(ok(edit.setForm(sample(), "area")).form, "area");
  assert.deepEqual(refused(edit.setForm(sample(), "slope")), [
    "form-not-buildable",
  ]);
  assert.ok(refused(edit.setForm(sample(), "nope")).length > 0);
});

test("text slots: set the text, switch a slot off, refuse an unknown placeholder or slot", () => {
  const chart = sample();
  const next = ok(edit.setTextSlot(chart, "headline", "{below.count} late"));
  assert.equal(next.text.headline.text, "{below.count} late");
  assert.equal(ok(edit.setTextSlot(chart, "source", "")).text.source.text, "");
  assert.equal(
    ok(edit.setTextShown(chart, "subheader", false)).text.subheader.show,
    false,
  );
  assert.deepEqual(
    refused(edit.setTextSlot(chart, "headline", "{no.such} value")),
    ["unknown-placeholder"],
  );
  assert.deepEqual(refused(edit.setTextSlot(chart, "footer", "x")), [
    "unknown-reference",
  ]);
  assert.deepEqual(refused(edit.setTextShown(chart, "footer", true)), [
    "unknown-reference",
  ]);
});

test("a mark's value, label and shade; the computed values follow the line", () => {
  const chart = sample();
  const next = ok(
    edit.setMark(chart, "target", { value: 94, label: "Goal", shade: "above" }),
  );
  assert.deepEqual(next.marks[0], {
    id: "target",
    kind: "reference-line",
    value: 94,
    label: "Goal",
    shade: "above",
  });
  assert.equal(computeChartValues(chart).below.count, 2);
  assert.equal(computeChartValues(next).below.count, 4);
});

test("a mark: refused when unknown, on a field it has not, or on a wrong value", () => {
  const chart = sample();
  assert.deepEqual(refused(edit.setMark(chart, "nope", { value: 1 })), [
    "unknown-reference",
  ]);
  assert.deepEqual(refused(edit.setMark(chart, "target", { text: "x" })), [
    "unknown-prop",
  ]);
  assert.deepEqual(refused(edit.setMark(chart, "target", { shade: "left" })), [
    "not-in-enum",
  ]);
  assert.ok(
    refused(edit.setMark(chart, "target", { value: Number.NaN })).length > 0,
  );
});

test("add a reference line, a range and a note, each with an ID of its own", () => {
  let chart = sample();
  chart = ok(edit.addMark(chart, "reference-line"));
  chart = ok(edit.addMark(chart, "reference-line"));
  chart = ok(edit.addMark(chart, "range"));
  chart = ok(edit.addMark(chart, "note"));
  assert.deepEqual(
    chart.marks.map((mark) => [mark.id, mark.kind]),
    [
      ["target", "reference-line"],
      ["line", "reference-line"],
      ["line-2", "reference-line"],
      ["range", "range"],
      ["note-2", "note"],
    ],
  );
  // The mean of the six last values (91.33) as a whole number.
  assert.equal(chart.marks[1].value, 91);
  assert.deepEqual(chart.marks[3].from < chart.marks[3].to, true);
  assert.deepEqual(chart.marks[4].at, { x: "2026-12", series: "North" });
  assert.deepEqual(refused(edit.addMark(chart, "arrow")), ["not-in-enum"]);
  const given = ok(edit.addMark(sample(), "reference-line", { value: 88 }));
  assert.equal(given.marks.at(-1).value, 88);
});

test("a new range covers a fifth of the values shown, so its edges can be dragged", () => {
  const { chart: wide } = loadChart(`chart: 1
title: Orders
form: line
data:
  columns:
    - { key: month, label: Month, type: date }
    - { key: north, label: North, type: number }
  rows:
    - ["2026-01", 100]
    - ["2026-02", 1100]
    - ["2026-03", 600]
encoding: { x: month, y: [north] }
text: { headline: { text: Orders } }
parts: [{ id: chart, kind: chart, width: full }]
`);
  const range = ok(edit.addMark(wide, "range")).marks.at(-1);
  assert.deepEqual([range.axis, range.from, range.to], ["y", 500, 700]);
});

test("more marks than the format holds are refused", () => {
  let chart = sample();
  for (let n = chart.marks.length; n < 30; n += 1)
    chart = ok(edit.addMark(chart, "reference-line"));
  assert.deepEqual(refused(edit.addMark(chart, "reference-line")), [
    "capacity-exceeded",
  ]);
});

test("removing the only reference line takes it out of the steps and switches its rule off", () => {
  const chart = sample();
  const next = ok(edit.removeMark(chart, "target"));
  assert.deepEqual(next.marks, []);
  assert.equal(next.emphasis.mode, "off");
  for (const step of next.steps) {
    assert.ok(step.state.marks === null || step.state.marks.length === 0);
    assert.notEqual(step.state.emphasis?.rule, "furthest-below-reference");
  }
  assert.deepEqual(refused(edit.removeMark(chart, "nope")), [
    "unknown-reference",
  ]);
});

test("removing one of two reference lines keeps the rule", () => {
  const two = ok(edit.addMark(sample(), "reference-line"));
  const next = ok(edit.removeMark(two, "line"));
  assert.equal(next.emphasis.rule, "furthest-below-reference");
  assert.deepEqual(next.steps[1].state.marks, ["target"]);
});

test("emphasis: off, a rule, a picked series; an unknown series or a rule without its line is refused", () => {
  const chart = sample();
  assert.deepEqual(ok(edit.setEmphasis(chart, { mode: "off" })).emphasis, {
    mode: "off",
    rule: null,
    pick: null,
  });
  assert.deepEqual(
    ok(edit.setEmphasis(chart, { mode: "rule", rule: "highest-last" }))
      .emphasis,
    { mode: "rule", rule: "highest-last", pick: null },
  );
  assert.deepEqual(
    ok(edit.setEmphasis(chart, { mode: "pick", pick: "West" })).emphasis,
    { mode: "pick", rule: null, pick: "West" },
  );
  assert.deepEqual(
    refused(edit.setEmphasis(chart, { mode: "pick", pick: "Nowhere" })),
    ["unknown-reference"],
  );
  const noLine = ok(edit.removeMark(chart, "target"));
  assert.deepEqual(
    refused(
      edit.setEmphasis(noLine, {
        mode: "rule",
        rule: "furthest-below-reference",
      }),
    ),
    ["rule-needs-reference"],
  );
});

test("DG-563: emphasis picks single points; pick and picks replace each other, and vanished picks are dropped", () => {
  const chart = sample();
  const picks = [
    { series: "South", x: "2026-12" },
    { x: "2026-01" },
    { series: "West" },
  ];
  const picked = ok(edit.setEmphasis(chart, { mode: "pick", picks }));
  assert.deepEqual(picked.emphasis, {
    mode: "pick",
    rule: null,
    pick: null,
    picks: [
      { series: "South", x: "2026-12" },
      { series: null, x: "2026-01" },
      { series: "West", x: null },
    ],
  });
  // Naming one series replaces the list, and the list replaces the one series.
  assert.deepEqual(
    ok(edit.setEmphasis(picked, { mode: "pick", pick: "East" })).emphasis,
    { mode: "pick", rule: null, pick: "East" },
  );
  assert.deepEqual(
    ok(edit.setEmphasis(picked, { mode: "rule", rule: "largest" })).emphasis,
    { mode: "rule", rule: "largest", pick: null },
  );
  // A point the data no longer holds is dropped; with none left, nothing is emphasised.
  const region = picked.data.columns.findIndex((c) => c.key === "region");
  const month = picked.data.columns.findIndex((c) => c.key === "month");
  const row = picked.data.rows.findIndex(
    (r) => r[region] === "South" && r[month] === "2026-12",
  );
  assert.ok(row >= 0);
  assert.deepEqual(ok(edit.removeRow(picked, row)).emphasis.picks, [
    { series: null, x: "2026-01" },
    { series: "West", x: null },
  ]);
  const onlyPoint = ok(
    edit.setEmphasis(chart, {
      mode: "pick",
      picks: [{ series: "South", x: "2026-12" }],
    }),
  );
  assert.equal(ok(edit.removeRow(onlyPoint, row)).emphasis.mode, "off");
  // A step sets its own picks over the chart's pick.
  const step = picked.steps[0].id;
  const stepped = ok(
    edit.showEmphasis(picked, step, {
      mode: "pick",
      picks: [{ x: "2026-06" }],
    }),
  );
  assert.deepEqual(stepped.steps[0].state.emphasis.picks, [
    { series: null, x: "2026-06" },
  ]);
  assert.deepEqual(
    ok(edit.showEmphasis(stepped, step, { pick: "North" })).steps[0].state
      .emphasis,
    { mode: "pick", rule: null, pick: "North" },
  );
});

test("panels: order, shared scale, off and on again; a number column is refused", () => {
  const chart = sample();
  assert.equal(
    ok(edit.setPanels(chart, { order: "lowest-last-first" })).panels.order,
    "lowest-last-first",
  );
  assert.equal(
    ok(edit.setPanels(chart, { sharedScale: false })).panels.sharedScale,
    false,
  );
  const one = ok(edit.setPanels(chart, null));
  assert.equal(one.panels, null);
  assert.deepEqual(ok(edit.setPanels(one, { by: "region" })).panels, {
    by: "region",
    order: "data",
    sharedScale: true,
    columns: null,
    baseline: null,
    title: null,
  });
  assert.deepEqual(refused(edit.setPanels(chart, { by: "on_time" })), [
    "bad-column-type",
  ]);
  assert.deepEqual(refused(edit.setPanels(chart, { by: "nope" })), [
    "unknown-column",
  ]);
  // DG-563: by series, at most two side by side, a baseline behind every panel.
  const bySeries = ok(
    edit.setPanels(chart, { by: null, columns: 2, baseline: "Central" }),
  ).panels;
  assert.deepEqual(bySeries, {
    by: null,
    order: "data",
    sharedScale: true,
    columns: 2,
    baseline: "Central",
    title: null,
  });
  // A title with values of each panel; an unknown placeholder is refused.
  assert.equal(
    ok(edit.setPanels(chart, { title: "{panel.name} {latest.value}" })).panels
      .title,
    "{panel.name} {latest.value}",
  );
  assert.deepEqual(refused(edit.setPanels(chart, { title: "{panel.size}" })), [
    "unknown-placeholder",
  ]);
  assert.deepEqual(refused(edit.setPanels(chart, { columns: 7 })), [
    "out-of-range",
  ]);
  assert.deepEqual(refused(edit.setPanels(chart, { baseline: "Nowhere" })), [
    "unknown-reference",
  ]);
});

test("a baseline the chart no longer has is let go; the panels stay", () => {
  let chart = ok(edit.setPanels(sample(), { baseline: "Central" }));
  assert.equal(chart.panels.baseline, "Central");
  assert.equal(
    ok(edit.setPanels(chart, { by: null })).panels.baseline,
    "Central",
  );
  // Every row of Central removed: no series of that name is left.
  const region = chart.data.columns.findIndex(
    (column) => column.key === "region",
  );
  for (let row = chart.data.rows.length - 1; row >= 0; row -= 1)
    if (chart.data.rows[row][region] === "Central")
      chart = ok(edit.removeRow(chart, row));
  assert.equal(chart.panels.baseline, null);
  assert.equal(chart.panels.by, "region");
});

test("add a figure: before the chart, the latest value of a series no figure shows yet", () => {
  const chart = sample("chart-only");
  const one = ok(edit.addPart(chart, "figure"));
  assert.deepEqual(
    one.parts.map((part) => part.kind),
    ["figure", "chart"],
  );
  assert.deepEqual(one.parts[0], {
    id: "figure",
    kind: "figure",
    value: "latest",
    series: "North",
    width: "quarter",
    phone: "show",
  });
  const two = ok(edit.addPart(one, "figure"));
  assert.equal(two.parts[1].id, "figure-2");
  assert.deepEqual(
    [two.parts[1].value, two.parts[1].series],
    ["latest", "East"],
    "the next series",
  );
});

test("add a figure (DG-562): once each series has its latest value, the first other value", () => {
  // One series: the figure needs no series of its own.
  const chart = sample("chart-only");
  const [x, series, y] = ["month", "region", "on_time"].map((key) =>
    chart.data.columns.findIndex((column) => column.key === key),
  );
  const rows = chart.data.rows
    .filter((row) => row[series] === "North")
    .map((row) => [row[x], row[y]]);
  const single = ok(
    edit.replaceData(chart, {
      columns: [chart.data.columns[x], chart.data.columns[y]],
      rows,
    }),
  );
  const one = ok(edit.addPart(single, "figure"));
  assert.equal(one.parts[0].value, "latest");
  assert.ok(!one.parts[0].series);
  const two = ok(edit.addPart(one, "figure"));
  assert.notEqual(two.parts[1].value, "latest");
});

test("a figure's series (DG-562): set, cleared, and dropped with a value that takes none", () => {
  const chart = ok(edit.addPart(sample("chart-only"), "figure"));
  const part = (item) => item.parts.find((other) => other.id === "figure");
  const peak = ok(
    edit.setPart(chart, "figure", { value: "peak", series: "South" }),
  );
  assert.deepEqual([part(peak).value, part(peak).series], ["peak", "South"]);
  const total = ok(edit.setPart(peak, "figure", { value: "total" }));
  assert.equal(part(total).series, "South", "kept: a total is about one too");
  assert.ok(!part(ok(edit.setPart(peak, "figure", { series: "" }))).series);
  const lowest = ok(edit.setPart(peak, "figure", { value: "lowest-last" }));
  assert.ok(!part(lowest).series);
  assert.deepEqual(
    refused(edit.setPart(peak, "figure", { series: "Nowhere" })),
    ["unknown-reference"],
  );
});

test("add a text: after the chart, which makes room beside it", () => {
  const next = ok(edit.addPart(sample("chart-only"), "text"));
  assert.deepEqual(
    next.parts.map((part) => [part.kind, part.width]),
    [
      ["chart", "two-thirds"],
      ["text", "third"],
    ],
  );
});

test("parts: a seventh part and an unknown kind are refused (a second chart is allowed since DG-562)", () => {
  const chart = sample();
  assert.equal(chart.parts.length, 6);
  assert.deepEqual(refused(edit.addPart(chart, "figure")), [
    "capacity-exceeded",
  ]);
  assert.deepEqual(refused(edit.addPart(chart, "chart")), [
    "capacity-exceeded",
  ]);
  assert.deepEqual(refused(edit.addPart(sample("chart-only"), "table")), [
    "not-in-enum",
  ]);
});

test("remove a part: the last text gives the chart its full width back; the chart part stays", () => {
  const chart = sample();
  const next = ok(edit.removePart(chart, "note"));
  assert.equal(next.parts.find((part) => part.kind === "chart").width, "full");
  assert.equal(ok(edit.removePart(chart, "figure-gain")).parts.length, 5);
  assert.deepEqual(refused(edit.removePart(chart, "chart")), ["bad-parts"]);
  assert.deepEqual(refused(edit.removePart(chart, "nope")), [
    "unknown-reference",
  ]);
});

test("move a part earlier and later, never past the ends", () => {
  const chart = sample();
  const ids = (item) => item.parts.map((part) => part.id);
  assert.deepEqual(
    ids(ok(edit.movePart(chart, "figure-lowest", -1))).slice(0, 2),
    ["figure-lowest", "figure-below"],
  );
  assert.deepEqual(
    ids(ok(edit.movePart(chart, "figure-below", 1))).slice(0, 2),
    ["figure-lowest", "figure-below"],
  );
  assert.deepEqual(
    ids(ok(edit.movePart(chart, "figure-below", -1))),
    ids(chart),
  );
  assert.deepEqual(ids(ok(edit.movePart(chart, "note", 1))), ids(chart));
  assert.deepEqual(refused(edit.movePart(chart, "nope", 1)), [
    "unknown-reference",
  ]);
});

test("a part's width, phone, value and text; a width its kind has not is refused", () => {
  const chart = sample();
  const figure = ok(
    edit.setPart(chart, "figure-below", {
      width: "half",
      phone: "hide",
      value: "largest-gain",
    }),
  ).parts[0];
  assert.deepEqual(figure, {
    id: "figure-below",
    kind: "figure",
    value: "largest-gain",
    width: "half",
    phone: "hide",
  });
  assert.equal(
    ok(edit.setPart(chart, "note", { text: "Shorter." })).parts.at(-1).text,
    "Shorter.",
  );
  assert.equal(
    ok(edit.setPart(chart, "chart", { width: "full" })).parts[4].width,
    "full",
  );
  assert.deepEqual(
    refused(edit.setPart(chart, "figure-below", { width: "full" })),
    ["not-in-enum"],
  );
  assert.deepEqual(refused(edit.setPart(chart, "chart", { phone: "hide" })), [
    "bad-parts",
  ]);
  assert.deepEqual(refused(edit.setPart(chart, "chart", { value: "peak" })), [
    "unknown-prop",
  ]);
  assert.deepEqual(refused(edit.setPart(chart, "note", { text: "" })), [
    "out-of-range",
  ]);
  assert.deepEqual(refused(edit.setPart(chart, "nope", { width: "half" })), [
    "unknown-reference",
  ]);
  assert.deepEqual(edit.partWidths("figure"), ["quarter", "third", "half"]);
});

test("what shows now: the chart as authored, and each step", () => {
  const chart = sample();
  assert.deepEqual(edit.shownState(chart), {
    marks: ["target"],
    emphasis: { mode: "rule", rule: "furthest-below-reference", pick: null },
    panels: {
      by: "region",
      order: "data",
      sharedScale: true,
      columns: null,
      baseline: null,
      title: null,
    },
    focus: null,
    series: null,
    period: null,
    open: null,
  });
  assert.deepEqual(edit.shownState(chart, "step-overview"), {
    marks: [],
    emphasis: { mode: "off", rule: null, pick: null },
    panels: {
      by: "region",
      order: "data",
      sharedScale: true,
      columns: null,
      baseline: null,
      title: null,
    },
    focus: null,
    series: null,
    period: null,
    open: null,
  });
  assert.equal(edit.shownState(ok(edit.setPanels(chart, null))).panels, "off");
});

test("add a step from what shows now: only what differs from the chart is stored", () => {
  const chart = sample();
  const authored = ok(edit.addStep(chart, edit.shownState(chart)));
  assert.deepEqual(authored.steps.at(-1), {
    id: "step",
    title: "Step 4",
    narration: "",
    state: {
      marks: null,
      emphasis: null,
      panels: null,
      focus: null,
      series: null,
      period: null,
      open: null,
    },
  });
  const overview = ok(
    edit.addStep(chart, edit.shownState(chart, "step-overview"), {
      after: "step-overview",
      title: "Again",
    }),
  );
  assert.deepEqual(
    overview.steps.map((step) => step.id),
    ["step-overview", "step", "step-target", "step-lowest"],
  );
  assert.deepEqual(overview.steps[1].state, {
    marks: [],
    emphasis: { mode: "off", rule: null, pick: null },
    panels: null,
    focus: null,
    series: null,
    period: null,
    open: null,
  });
  assert.deepEqual(
    edit.shownState(overview, "step"),
    edit.shownState(chart, "step-overview"),
  );
});

test("more steps than the format holds are refused", () => {
  let chart = sample();
  for (let n = chart.steps.length; n < 30; n += 1)
    chart = ok(edit.addStep(chart, edit.shownState(chart)));
  assert.deepEqual(refused(edit.addStep(chart, edit.shownState(chart))), [
    "capacity-exceeded",
  ]);
});

test("a step: rename, narration, state, move, remove; an unknown one is refused", () => {
  const chart = sample();
  assert.equal(
    ok(edit.renameStep(chart, "step-target", "The line")).steps[1].title,
    "The line",
  );
  assert.equal(
    ok(edit.setStepNarration(chart, "step-target", "Ninety.")).steps[1]
      .narration,
    "Ninety.",
  );
  const shown = ok(
    edit.setStepState(chart, "step-overview", { marks: ["target"] }),
  );
  assert.equal(shown.steps[0].state.marks, null);
  assert.deepEqual(edit.shownState(shown, "step-overview").marks, ["target"]);
  const single = ok(edit.setStepState(chart, "step-target", { panels: "off" }));
  assert.equal(single.steps[1].state.panels, "off");
  assert.deepEqual(single.steps[1].state.marks, null);
  assert.deepEqual(single.steps[1].state.emphasis, {
    mode: "off",
    rule: null,
    pick: null,
  });
  assert.deepEqual(
    ok(edit.moveStep(chart, "step-lowest", -1)).steps.map((step) => step.id),
    ["step-overview", "step-lowest", "step-target"],
  );
  assert.deepEqual(
    ok(edit.moveStep(chart, "step-lowest", 1)).steps.map((step) => step.id),
    chart.steps.map((step) => step.id),
  );
  assert.equal(ok(edit.removeStep(chart, "step-target")).steps.length, 2);
  for (const result of [
    edit.renameStep(chart, "nope", "x"),
    edit.setStepNarration(chart, "nope", "x"),
    edit.setStepState(chart, "nope", {}),
    edit.moveStep(chart, "nope", 1),
    edit.removeStep(chart, "nope"),
  ])
    assert.deepEqual(refused(result), ["unknown-reference"]);
  assert.deepEqual(
    refused(edit.setStepState(chart, "step-target", { marks: ["nope"] })),
    ["unknown-reference"],
  );
});

test("a data cell: typed text becomes the column's type, and the values follow", () => {
  const chart = sample();
  // Row 11 is North in December (96).
  assert.deepEqual(chart.data.rows[11], ["2026-12", "North", 96]);
  const next = ok(edit.setCell(chart, 11, 2, " 80 "));
  assert.equal(next.data.rows[11][2], 80);
  assert.equal(computeChartValues(next).below.count, 3);
  assert.equal(ok(edit.setCell(chart, 11, 2, "80,5")).data.rows[11][2], 80.5);
  assert.equal(ok(edit.setCell(chart, 5, 2, "")).data.rows[5][2], null);
  assert.equal(
    ok(edit.setCell(chart, 0, 0, "2025-12")).data.rows[0][0],
    "2025-12",
  );
});

test("a data cell that does not fit its column, or is outside the table, is refused", () => {
  const chart = sample();
  assert.deepEqual(refused(edit.setCell(chart, 0, 2, "many")), ["bad-cell"]);
  assert.deepEqual(refused(edit.setCell(chart, 0, 0, "June")), ["bad-cell"]);
  assert.deepEqual(refused(edit.setCell(chart, 0, 0, "")), ["bad-cell"]);
  assert.deepEqual(refused(edit.setCell(chart, 999, 0, "1")), [
    "unknown-reference",
  ]);
  assert.deepEqual(refused(edit.setCell(chart, 0, 9, "1")), [
    "unknown-reference",
  ]);
});

test("rows: add one in the series of the row before it, remove one", () => {
  const chart = sample();
  const added = ok(edit.addRow(chart, 11));
  assert.equal(added.data.rows.length, 73);
  assert.deepEqual(added.data.rows[12], ["2026-12", "North", null]);
  assert.deepEqual(ok(edit.addRow(chart)).data.rows.at(-1), [
    "2026-12",
    "Islands",
    null,
  ]);
  const removed = ok(edit.removeRow(chart, 0));
  assert.equal(removed.data.rows.length, 71);
  assert.deepEqual(removed.data.rows[0], ["2026-02", "North", 92]);
  assert.deepEqual(refused(edit.removeRow(chart, 72)), ["unknown-reference"]);
});

test("removing the rows a note stands on drops the note", () => {
  let chart = ok(
    edit.addMark(sample(), "note", { at: { x: "2026-12", series: "North" } }),
  );
  chart = ok(edit.removeRow(chart, 11));
  assert.deepEqual(
    chart.marks.map((mark) => mark.kind),
    ["reference-line"],
  );
});

test("columns: add, rename, change the type, remove; a drawn column cannot go", () => {
  const chart = sample();
  const added = ok(edit.addColumn(chart, "Orders shipped"));
  assert.deepEqual(added.data.columns.at(-1), {
    key: "orders_shipped",
    label: "Orders shipped",
    type: "number",
    unit: null,
  });
  assert.ok(
    added.data.rows.every((row) => row.length === 4 && row[3] === null),
  );
  assert.equal(
    ok(edit.addColumn(added, "Orders shipped")).data.columns.at(-1).key,
    "orders_shipped_2",
  );
  assert.equal(ok(edit.addColumn(chart)).data.columns.at(-1).label, "Column 4");
  const renamed = ok(edit.renameColumn(chart, 2, "On time"));
  assert.deepEqual(
    [renamed.data.columns[2].key, renamed.data.columns[2].label],
    ["on_time", "On time"],
  );
  const text = ok(edit.setColumnType(added, 3, "text"));
  assert.equal(text.data.columns[3].type, "text");
  assert.equal(text.data.rows[0][3], "");
  assert.equal(ok(edit.removeColumn(added, 3)).data.columns.length, 3);
  assert.ok(refused(edit.removeColumn(chart, 2)).includes("unknown-column"));
  assert.ok(
    refused(edit.setColumnType(chart, 2, "text")).includes("bad-column-type"),
  );
  assert.deepEqual(refused(edit.removeColumn(chart, 7)), ["unknown-reference"]);
  assert.deepEqual(refused(edit.renameColumn(chart, 7, "x")), [
    "unknown-reference",
  ]);
  assert.deepEqual(refused(edit.setColumnType(chart, 7, "text")), [
    "unknown-reference",
  ]);
});

test("pasted cells: tab separated, first row the headers, the types read from the cells", () => {
  const table = edit.parsePastedTable(
    "Month\tRegion\tOn-time %\tShare\n2026-01\tNorth\t91\t12 %\n2026-02\tNorth\t\t13,5 %\r\n\n",
  );
  assert.deepEqual(table.diagnostics, []);
  assert.deepEqual(table.columns, [
    { key: "month", label: "Month", type: "date", unit: null },
    { key: "region", label: "Region", type: "text", unit: null },
    { key: "on_time", label: "On-time %", type: "number", unit: null },
    { key: "share", label: "Share", type: "number", unit: "%" },
  ]);
  assert.deepEqual(table.rows, [
    ["2026-01", "North", 91, 12],
    ["2026-02", "North", null, 13.5],
  ]);
});

test("pasted cells: comma separated with quotes; keys are made unique and start with a letter", () => {
  const table = edit.parsePastedTable(
    'Name,"Value, net",Value net,2026,\n"East, upper",1.5,2,x,\n"Say ""hi""",-3,4,y,z',
  );
  assert.deepEqual(
    table.columns.map((column) => [column.key, column.label, column.type]),
    [
      ["name", "Name", "text"],
      ["value_net", "Value, net", "number"],
      ["value_net_2", "Value net", "number"],
      ["c_2026", "2026", "text"],
      ["column_5", "Column 5", "text"],
    ],
  );
  assert.deepEqual(table.rows, [
    ["East, upper", 1.5, 2, "x", ""],
    ['Say "hi"', -3, 4, "y", "z"],
  ]);
});

test("pasted cells: a column of bare years is a number column; nothing pasted is refused", () => {
  const table = edit.parsePastedTable("Year,Total\n2024,5\n2025,7");
  assert.deepEqual(
    table.columns.map((column) => column.type),
    ["number", "number"],
  );
  assert.equal(edit.parsePastedTable("  \n ").columns, null);
  assert.equal(edit.parsePastedTable("  \n ").diagnostics[0].code, "bad-row");
  assert.equal(edit.parsePastedTable(",,\n1,2,3").columns, null);
});

test("replace the data from pasted text: same columns keep the encoding and everything on it", () => {
  const chart = sample();
  const next = ok(
    edit.replaceDataFromText(
      chart,
      "month\tregion\ton_time\n2026-01\tNorth\t70\n2026-02\tNorth\t95\n2026-01\tSouth\t80\n2026-02\tSouth\t60",
    ),
  );
  assert.deepEqual(next.encoding, chart.encoding);
  assert.equal(next.data.rows.length, 4);
  assert.deepEqual(next.panels, chart.panels);
  assert.equal(next.marks.length, 1);
  assert.equal(computeChartValues(next).below.count, 1);
});

test("replace the data with other columns: a new encoding is read, and what no longer fits is dropped", () => {
  let chart = ok(edit.setEmphasis(sample(), { mode: "pick", pick: "South" }));
  chart = ok(
    edit.addMark(chart, "note", { at: { x: "2026-07", series: "South" } }),
  );
  const next = ok(
    edit.replaceDataFromText(
      chart,
      "Quarter,Plan,Actual\nQ1,10,12\nQ2,11,9\nQ3,12,14",
    ),
  );
  assert.deepEqual(next.encoding, {
    x: "quarter",
    y: ["plan", "actual"],
    series: null,
  });
  assert.equal(next.panels, null);
  assert.equal(next.emphasis.mode, "off");
  assert.deepEqual(
    next.marks.map((mark) => mark.kind),
    ["reference-line"],
  );
  // The steps of the starter still read: their line is still there.
  assert.equal(next.steps.length, 3);
});

test("replace the data: a table without a number column is refused, and so is no table", () => {
  const chart = sample();
  assert.ok(refused(edit.replaceDataFromText(chart, "A,B\nx,y")).length > 0);
  assert.deepEqual(refused(edit.replaceDataFromText(chart, "")), ["bad-row"]);
  assert.deepEqual(refused(edit.replaceData(chart, null)), ["bad-row"]);
});

test("swap rows and columns: a wide table turns into a long one and back", () => {
  const wide = ok(
    edit.replaceDataFromText(
      sample(),
      "Quarter,Q1,Q2,Q3\nPlan,10,11,12\nActual,12,9,14",
    ),
  );
  assert.deepEqual(wide.encoding, {
    x: "quarter",
    y: ["q1", "q2", "q3"],
    series: null,
  });
  const turned = ok(edit.swapRowsAndColumns(wide));
  assert.deepEqual(
    turned.data.columns.map((column) => [column.label, column.type]),
    [
      ["Quarter", "text"],
      ["Plan", "number"],
      ["Actual", "number"],
    ],
  );
  assert.deepEqual(turned.data.rows, [
    ["Q1", 10, 12],
    ["Q2", 11, 9],
    ["Q3", 12, 14],
  ]);
  assert.deepEqual(turned.encoding, {
    x: "quarter",
    y: ["plan", "actual"],
    series: null,
  });
  const back = ok(edit.swapRowsAndColumns(turned));
  assert.deepEqual(back.data.rows, wide.data.rows);
});

test("swap rows and columns: more rows than a chart holds columns is refused", () => {
  assert.deepEqual(refused(edit.swapRowsAndColumns(sample())), [
    "capacity-exceeded",
  ]);
});

test("repair: a valid chart is left as it is", () => {
  const chart = sample();
  assert.deepEqual(ok(edit.repairChart(chart)), chart);
});

// ---------------------------------------------------------------- history

test("history: undo and redo walk whole charts", () => {
  const a = sample();
  const b = ok(edit.setMark(a, "target", { value: 94 }));
  const c = ok(edit.addPart(ok(edit.removePart(b, "note")), "text"));
  let history = createHistory(a);
  assert.equal(canUndo(history), false);
  assert.equal(canRedo(history), false);
  history = recordChart(recordChart(history, b), c);
  assert.equal(history.present, c);
  history = undoChart(history);
  assert.equal(history.present, b);
  assert.equal(canRedo(history), true);
  history = undoChart(history);
  assert.equal(history.present, a);
  assert.equal(undoChart(history), history);
  history = redoChart(redoChart(history));
  assert.equal(history.present, c);
  assert.equal(redoChart(history), history);
});

test("history: consecutive edits to one field are one step", () => {
  const a = sample();
  let history = createHistory(a);
  let chart = a;
  for (const text of ["T", "Th", "The", "The claim"]) {
    chart = ok(edit.setTextSlot(chart, "headline", text));
    history = recordChart(history, chart, { key: "text.headline" });
  }
  assert.equal(history.past.length, 1);
  assert.equal(history.present.text.headline.text, "The claim");
  history = undoChart(history);
  assert.equal(history.present, a);
  history = redoChart(history);
  assert.equal(history.present.text.headline.text, "The claim");
});

test("history: another field, an edit without a key, a seal or an undo starts a new step", () => {
  const a = sample();
  const typed = (chart, text) => ok(edit.setTextSlot(chart, "headline", text));
  let history = recordChart(createHistory(a), typed(a, "One"), { key: "h" });
  history = recordChart(history, ok(edit.setTitle(history.present, "N")), {
    key: "title",
  });
  assert.equal(history.past.length, 2);
  history = recordChart(history, typed(history.present, "Two"), { key: "h" });
  assert.equal(history.past.length, 3);
  history = sealHistory(history);
  history = recordChart(history, typed(history.present, "Three"), { key: "h" });
  assert.equal(history.past.length, 4);
  history = recordChart(history, typed(history.present, "Four"));
  history = recordChart(history, typed(history.present, "Five"));
  assert.equal(history.past.length, 6);
  history = undoChart(history);
  history = recordChart(history, typed(history.present, "Six"), { key: "h" });
  assert.equal(history.past.length, 6);
  assert.equal(canRedo(history), false);
});

test("history: an edit after an undo drops what was undone; the same chart changes nothing", () => {
  const a = sample();
  const b = ok(edit.setTitle(a, "B"));
  const c = ok(edit.setTitle(a, "C"));
  let history = undoChart(recordChart(createHistory(a), b));
  assert.equal(recordChart(history, a), history);
  history = recordChart(history, c);
  assert.equal(canRedo(history), false);
  assert.equal(undoChart(history).present, a);
});

test("history: bounded; the oldest step is dropped", () => {
  let history = createHistory(sample(), { limit: 3 });
  const first = history.present;
  for (let n = 0; n < 5; n += 1)
    history = recordChart(history, ok(edit.setTitle(first, `T${n}`)));
  assert.equal(history.past.length, 3);
  assert.deepEqual(
    history.past.map((chart) => chart.title),
    ["T1", "T2", "T3"],
  );
  assert.equal(history.present.title, "T4");
});

/** DG-563: sales by region against a goal per row. `goal` is optional. */
function goals({ goal = true, mark = goal } = {}) {
  const { chart, diagnostics } = loadChart(`chart: 1
title: Sales against goal
form: line
data:
  columns:
    - { key: month, label: Month, type: date }
    - { key: region, label: Region, type: text }
    - { key: sales, label: Sales, type: number, unit: "€" }
${goal ? "    - { key: goal, label: Goal, type: number }\n" : ""}  rows:
    - [2026-01, North, 10${goal ? ", 12" : ""}]
    - [2026-02, North, 11${goal ? ", 12" : ""}]
encoding: { x: month, y: sales, series: region }
marks:${mark ? "\n  - { id: goal, kind: target, column: goal }" : " []"}
parts:
  - { id: chart, kind: chart, width: full }
`);
  assert.deepEqual(diagnostics, []);
  return chart;
}

test("a target is added on the first number column not drawn, else on a new Target column", () => {
  const on = ok(edit.addMark(goals({ mark: false }), "target"));
  assert.deepEqual(on.marks, [
    { id: "target", kind: "target", column: "goal", label: "" },
  ]);
  assert.equal(on.data.columns.length, 4);
  // Without one, a column of its own that starts at each row's value, in the values' unit.
  const bare = goals({ goal: false });
  const made = ok(edit.addMark(bare, "target"));
  const column = made.data.columns.at(-1);
  assert.deepEqual(column, {
    key: "target",
    label: "Target",
    type: "number",
    unit: "€",
  });
  assert.deepEqual(
    made.data.rows.map((row) => row.at(-1)),
    [10, 11],
  );
  assert.equal(made.marks[0].column, "target");
  // The chart it was given keeps its data.
  assert.equal(bare.data.columns.length, 3);
  assert.equal(bare.data.rows[0].length, 3);
  assert.deepEqual(
    edit.targetColumns(made).map((item) => item.key),
    ["target"],
  );
});

test("a target's tick dragged sets its row's cell; its column and label are set like other fields", () => {
  const chart = goals();
  const moved = ok(edit.setMark(chart, "goal", { row: 1, value: 15 }));
  assert.deepEqual(
    moved.data.rows.map((row) => row[3]),
    [12, 15],
  );
  assert.deepEqual(moved.marks, chart.marks);
  // A row and a value together, nothing else with them.
  refused(edit.setMark(chart, "goal", { row: 1 }));
  refused(edit.setMark(chart, "goal", { row: 1, value: 15, label: "x" }));
  refused(edit.setMark(chart, "goal", { row: 9, value: 15 }));
  const named = ok(edit.setMark(chart, "goal", { label: "Plan" }));
  assert.equal(named.marks[0].label, "Plan");
  // A drawn column is refused by the format.
  assert.ok(
    refused(edit.setMark(chart, "goal", { column: "sales" })).includes(
      "bad-encoding",
    ),
  );
  // Other marks take no row.
  refused(edit.setMark(sample(), "target", { row: 0, value: 1 }));
});

test("a target is let go when its column is removed or no longer holds numbers", () => {
  const chart = goals();
  const gone = ok(edit.removeMark(chart, "goal"));
  assert.deepEqual(gone.marks, []);
  const text = ok(edit.setColumnType(chart, 3, "text"));
  assert.deepEqual(text.marks, []);
});

test("removing a target's column lets the target go", () => {
  const gone = ok(edit.removeColumn(goals(), 3));
  assert.deepEqual(gone.marks, []);
});
