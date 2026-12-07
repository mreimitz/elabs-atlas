/**
 * DG-555: an edited chart written back into the text it came from (src/chart/chart-text.mjs).
 * A value edit changes its one line; an edit that adds or removes a thing keeps every comment
 * and the lines it did not touch; every result reads back as the edited chart; a text the
 * merge cannot keep (a text that does not read) gets the chart written afresh.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  chartSource,
  loadChart,
  serializeChart,
} from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import * as edits from "../../src/chart/chart-edit.mjs";
import { editChartText } from "../../src/chart/chart-text.mjs";

const TYPED = `# Delivery dashboard chart, kept by the operations team.
${CHART_STARTERS["figures-and-note"].replace(
  "encoding:",
  "# Months along the bottom, one line per region.\nencoding:",
)}`;

const read = (text) => {
  const { chart, diagnostics } = loadChart(text);
  assert.deepEqual(diagnostics, []);
  return chart;
};

/** The edit, written into TYPED: the text, and the lines that differ from TYPED. */
function written(edit, typed = TYPED) {
  const before = read(typed);
  const result = edit(before);
  assert.deepEqual(result.diagnostics, []);
  const out = editChartText(typed, before, result.chart);
  assert.equal(
    serializeChart(read(out)),
    serializeChart(result.chart),
    "the text reads back as the edited chart",
  );
  const was = typed.split("\n");
  const now = out.split("\n");
  return {
    out,
    changed: now.filter((line) => !was.includes(line)),
    gone: was.filter((line) => !now.includes(line)),
  };
}

test("a cell edit changes the one row it is in", () => {
  const { out, changed, gone } = written((chart) =>
    edits.setCell(chart, 0, 2, "77"),
  );
  assert.equal(changed.length, 1);
  assert.equal(gone.length, 1);
  assert.match(changed[0], /^ {4}- \[2026-01, North, 77\]$/);
  assert.ok(out.startsWith("# Delivery dashboard chart"));
  assert.ok(out.includes("# Months along the bottom"));
});

test("a changed headline changes its line and keeps its quoting", () => {
  const { changed } = written((chart) =>
    edits.setTextSlot(chart, "headline", "{below.count} regions missed it"),
  );
  assert.deepEqual(changed, ['    text: "{below.count} regions missed it"']);
});

test("a plain value with a comma stays plain, a comma in a row is quoted", () => {
  const plain = written((chart) =>
    edits.setTextSlot(chart, "subheader", "On time, by region."),
  );
  assert.deepEqual(plain.changed, ["    text: On time, by region."]);
  const row = written((chart) => edits.setCell(chart, 0, 1, "North, coast"));
  assert.deepEqual(row.changed, ['    - [2026-01, "North, coast", 91]']);
});

test("adding and removing things keeps every comment and the other lines", () => {
  // Each edit, and how many lines it may change: removing the reference line also switches
  // off the rule that reads it, in the chart and in two steps.
  for (const [edit, lines] of [
    [(chart) => edits.addRow(chart), 1],
    [(chart) => edits.removeRow(chart, 3), 1],
    [(chart) => edits.addMark(chart, "reference-line", { value: 95 }), 1],
    [(chart) => edits.removeMark(chart, "target"), 5],
    [(chart) => edits.setTextShown(chart, "subheader", false), 1],
  ]) {
    const { out, changed, gone } = written(edit);
    assert.ok(out.includes("# Delivery dashboard chart"));
    assert.ok(out.includes("# Months along the bottom"));
    assert.ok(
      Math.max(changed.length, gone.length) <= lines,
      `${edit}: +${changed.join(" | ")} -${gone.join(" | ")}`,
    );
  }
});

test("DG-555: a single value column that becomes a list keeps the comments", () => {
  const typed = `# Kept by the orchard team.
chart: 1
title: Trees
form: bars
data:
  columns:
    - { key: name, label: Name, type: text }
    - { key: cost, label: Cost, type: number }
    - { key: gain, label: Gain, type: number }
  rows:
    - [Elm, 6.5, 7]
encoding:
  x: name
  y: cost # the cost first
parts:
  - { id: chart, kind: chart, width: full }
`;
  const values = (y) => (chart) =>
    edits.setEncoding(chart, { ...chart.encoding, y });
  const { out, changed, gone } = written(values(["cost", "gain"]), typed);
  assert.match(out, /^# Kept by the orchard team\.\n/);
  assert.deepEqual(gone, ["  y: cost # the cost first"]);
  assert.deepEqual(changed, ["  y: [ cost, gain ] # the cost first"]);
  // And back to one column.
  const one = written(values(["cost"]), out);
  assert.deepEqual(one.changed, ["  y: cost # the cost first"]);
});

test("a text the merge cannot keep is written afresh, and still reads back", () => {
  const before = read(TYPED);
  const after = edits.setTitle(before, "Renamed").chart;
  // Text that does not read at all: the edited chart, written by the format.
  assert.equal(
    editChartText(": : not yaml [", before, after),
    serializeChart(after),
  );
  // Text that is not the chart `before` came from: the result still reads as `after`.
  const other = CHART_STARTERS["figures-and-note"].replace(
    "title: On-time delivery 2026",
    "title: Something else",
  );
  const out = editChartText(other, before, after);
  assert.equal(serializeChart(read(out)), serializeChart(after));
});

test("data an edit leaves alone is never read again when the chart came from the text", () => {
  const before = read(TYPED);
  // The same text with a data block no YAML reader accepts: it only comes out whole if the
  // block never reaches one.
  const block = /^data:\n(?:[ \t]+.*\n)+/m;
  assert.match(TYPED, block);
  const unread =
    "data:\n  rows: [ {unread\n# a comment among the rows\n  - ]\n";
  const text = TYPED.replace(block, () => unread);
  const edited = [
    edits.setTitle(before, "Renamed").chart,
    edits.addStep(before, edits.shownState(before, null), { title: "New" })
      .chart,
  ];
  for (const after of edited) {
    const out = editChartText(text, before, after, { loaded: true });
    assert.ok(out.includes(unread), out);
    // With its own data back, the text is what the whole text gives.
    const own = TYPED.match(block)[0];
    assert.equal(
      out.replace(unread, () => own),
      editChartText(TYPED, before, after, { loaded: true }),
    );
    assert.equal(
      serializeChart(read(out.replace(unread, () => own))),
      serializeChart(after),
    );
  }
});

test("a data edit, and a chart written in braces, are written as before", () => {
  const before = read(TYPED);
  const cell = edits.setCell(before, 0, before.data.columns.length - 1, "1");
  assert.ok(cell.chart, JSON.stringify(cell.diagnostics));
  assert.equal(
    editChartText(TYPED, before, cell.chart, { loaded: true }),
    editChartText(TYPED, before, cell.chart),
  );
  const braces = JSON.stringify(chartSource(before), null, 2);
  const same = read(braces);
  const after = edits.setTitle(same, "Renamed").chart;
  const out = editChartText(braces, same, after, { loaded: true });
  assert.equal(out, braces.replace(JSON.stringify(same.title), '"Renamed"'));
});
