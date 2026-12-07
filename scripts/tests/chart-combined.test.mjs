/**
 * DG-562: combined charts. A chart holds up to six parts in up to three rows (four at most in
 * one row), with one or more chart parts that may draw their own form, one series or a small
 * chart; its frame texts (headline, subheader, note, source line, byline, data download, logo)
 * switch on and off; a placement may leave the headline and the subheader out.
 *
 * Run: node --test scripts/tests/chart-combined.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  CHART_LIMITS,
  FRAME_SWITCHES,
  FRAME_TEXTS,
  PARTS_PER_ROW,
  PART_COLUMNS,
  TEXT_SLOTS,
  partRows,
} from "../../src/spec/chart-schema.mjs";
import {
  loadChart,
  normalizeChart,
  readChart,
  serializeChart,
  validateChart,
} from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import * as edit from "../../src/chart/chart-edit.mjs";
import {
  chartSheetModel,
  partChart,
} from "../../src/chart/chart-sheet-model.mjs";
import {
  FRAME_TEXT_LABELS,
  chartDataCsv,
  chartDataFileName,
  chartDataHref,
  hiddenFrameTexts,
} from "../../src/chart/chart-frame.mjs";

function sample(starter = "figures-above") {
  const { chart, diagnostics } = loadChart(CHART_STARTERS[starter]);
  assert.deepEqual(diagnostics, []);
  return chart;
}

/** The chart of an edit that must have succeeded; it survives a write and a read. */
function ok(result) {
  assert.deepEqual(result.diagnostics, []);
  const again = loadChart(serializeChart(result.chart));
  assert.deepEqual(again.diagnostics, []);
  assert.deepEqual(again.chart, result.chart);
  return result.chart;
}

/** The source of a starter as a plain value, changed by `change`. */
function changed(change, starter = "figures-above") {
  const value = structuredClone(sample(starter));
  change(value);
  return value;
}

/** The byte order mark that opens the download, so a spreadsheet reads it as UTF-8. */
const BOM = String.fromCharCode(0xfeff);
const codes = (diagnostics) => diagnostics.map((d) => `${d.code} ${d.path}`);

// ---------------------------------------------------------------- rows and limits

test("parts fill rows of twelve columns in reading order", () => {
  const p = (width, kind = "figure") => ({ kind, width });
  const widths = (rows) => rows.map((row) => row.map((part) => part.width));
  assert.deepEqual(
    widths(partRows([p("quarter"), p("quarter"), p("half"), p("third")])),
    [["quarter", "quarter", "half"], ["third"]],
  );
  // A part that does not fit what is left of the row starts the next one.
  assert.deepEqual(
    widths(partRows([p("two-thirds", "chart"), p("half", "text")])),
    [["two-thirds"], ["half"]],
  );
  // A missing width counts at its kind's default: a chart is full, a figure a quarter.
  assert.equal(partRows([{ kind: "chart" }, { kind: "figure" }]).length, 2);
  assert.deepEqual(partRows([]), []);
});

test("four parts at most share a row: the quarter is the narrowest width", () => {
  assert.equal(PARTS_PER_ROW, 4);
  assert.equal(12 / Math.min(...Object.values(PART_COLUMNS)), PARTS_PER_ROW);
  const quarters = Array.from({ length: 6 }, () => ({
    kind: "figure",
    width: "quarter",
  }));
  assert.deepEqual(
    partRows(quarters).map((row) => row.length),
    [4, 2],
  );
});

test("six parts in three rows are accepted; a seventh part or a fourth row is refused", () => {
  assert.equal(CHART_LIMITS.parts, 6);
  assert.equal(CHART_LIMITS.partRows, 3);
  // Three rows: a full chart, two half charts, a full text (four parts).
  const threeRows = changed((v) => {
    v.parts = [
      { id: "a", kind: "chart", width: "full" },
      { id: "b", kind: "chart", width: "half" },
      { id: "c", kind: "chart", width: "half" },
      { id: "d", kind: "text", text: "Words", width: "full" },
    ];
  });
  assert.deepEqual(validateChart(threeRows), []);

  const fourRows = changed((v) => {
    v.parts = [
      { id: "a", kind: "chart", width: "full" },
      { id: "b", kind: "text", text: "One", width: "full" },
      { id: "c", kind: "text", text: "Two", width: "full" },
      { id: "d", kind: "text", text: "Three", width: "full" },
    ];
  });
  const rows = validateChart(fourRows);
  assert.deepEqual(codes(rows), ["capacity-exceeded parts"]);
  assert.equal(rows[0].limit, "partRows");
  assert.equal(
    rows[0].message,
    "The chart has 4 rows of parts; the limit is 3. Beyond that the work is a document: place the charts in a document instead.",
  );

  const seven = changed((v) => {
    v.parts = [
      ...Array.from({ length: 4 }, (_, n) => ({
        id: `f${n}`,
        kind: "figure",
        value: "below-count",
        width: "quarter",
      })),
      { id: "a", kind: "chart", width: "third" },
      { id: "b", kind: "chart", width: "third" },
      { id: "c", kind: "chart", width: "third" },
    ];
  });
  const parts = validateChart(seven);
  assert.deepEqual(codes(parts), ["capacity-exceeded parts"]);
  assert.equal(parts[0].limit, "parts");
  assert.equal(
    parts[0].message,
    "The chart has 7 parts; the limit is 6. Beyond that the work is a document: place the charts in a document instead.",
  );
});

test("a stored chart past three rows still reads for drawing, naming the problem; a save refuses it", () => {
  const fourRows = serializeChart(
    normalizeChart(
      changed((v) => {
        v.parts = [
          { id: "a", kind: "chart", width: "full" },
          { id: "b", kind: "text", text: "One", width: "full" },
          { id: "c", kind: "text", text: "Two", width: "full" },
          { id: "d", kind: "text", text: "Three", width: "full" },
        ];
      }),
    ),
  );
  // A save (and the editor) loads with loadChart: refused.
  const saved = loadChart(fourRows);
  assert.equal(saved.chart, null);
  assert.deepEqual(codes(saved.diagnostics), ["capacity-exceeded parts"]);
  // A reader's drawing reads it, with the same problem named.
  const read = readChart(fourRows);
  assert.ok(read.chart, "the chart is drawn");
  assert.deepEqual(
    read.chart.parts.map((part) => part.id),
    ["a", "b", "c", "d"],
  );
  assert.equal(partRows(read.chart.parts).length, 4);
  assert.deepEqual(codes(read.diagnostics), ["capacity-exceeded parts"]);
  assert.equal(read.diagnostics[0].limit, "partRows");
  assert.equal(chartSheetModel(read.chart).parts.length, 4);
  // Any other problem still keeps it from being drawn.
  const seven = readChart(
    fourRows.replace("parts:\n", "parts:\n  - { id: x, kind: bogus }\n"),
  );
  assert.equal(seven.chart, null);
  // A valid chart reads the same either way.
  assert.deepEqual(
    readChart(CHART_STARTERS["two-charts"]),
    loadChart(CHART_STARTERS["two-charts"]),
  );
});

test("a chart needs at least one chart part", () => {
  const none = changed((v) => {
    v.parts = [{ id: "t", kind: "text", text: "Only words" }];
  });
  assert.deepEqual(codes(validateChart(none)), ["bad-parts parts"]);
});

// ---------------------------------------------------------------- chart parts

test("chart parts take a small width, their own form and one series, and round-trip", () => {
  for (const starter of ["two-charts", "small-charts"]) {
    const chart = sample(starter);
    assert.deepEqual(loadChart(serializeChart(chart)).chart, chart);
  }
  const chart = sample("two-charts");
  assert.deepEqual(
    chart.parts.filter((part) => part.kind === "chart"),
    [
      { id: "chart", kind: "chart", width: "half" },
      {
        id: "chart-south",
        kind: "chart",
        width: "half",
        form: "columns",
        series: "South",
      },
    ],
  );
  const bad = changed((v) => {
    v.parts[4].form = "pie";
    v.parts.push({ id: "x", kind: "chart", width: "quarter", series: "Mars" });
  }, "figures-above");
  assert.deepEqual(codes(validateChart(bad)), [
    "not-in-enum parts[4].form",
    "unknown-reference parts[5].series",
  ]);
  // A form and a series belong to chart parts only.
  const onText = changed((v) => {
    v.parts.push({ id: "t", kind: "text", text: "x", form: "line" });
  }, "chart-only");
  assert.deepEqual(codes(validateChart(onText)), [
    "unknown-prop parts[1].form",
  ]);
});

test("a part's own chart: its form, its one series, small without panels", () => {
  const chart = sample("figures-above");
  const whole = chart.parts.find((part) => part.kind === "chart");
  assert.equal(partChart(chart, whole), chart);
  const south = partChart(chart, {
    id: "s",
    kind: "chart",
    width: "third",
    form: "columns",
    series: "South",
  });
  assert.equal(south.form, "columns");
  assert.equal(south.panels, null);
  const at = chart.data.columns.findIndex((c) => c.key === "region");
  assert.ok(south.data.rows.length > 0);
  assert.ok(south.data.rows.every((row) => row[at] === "South"));
  assert.equal(south.emphasis.mode, "off");
});

test("the sheet model draws each chart part: small ones low, own ones in their form", () => {
  const model = chartSheetModel(sample("small-charts"), { width: "wide" });
  const charts = model.parts.filter((part) => part.kind === "chart");
  assert.deepEqual(
    charts.map((part) => [part.id, part.span, part.small, part.series]),
    [
      ["chart", 12, false, null],
      ["chart-south", 4, true, "South"],
      ["chart-north", 4, true, "North"],
      ["chart-east", 4, true, "East"],
    ],
  );
  assert.equal(charts[0].view.plot, model.plot);
  for (const part of charts.slice(1)) {
    assert.notEqual(part.view.plot, model.plot);
    assert.equal(part.view.plot.small, true);
  }
  const two = chartSheetModel(sample("two-charts"), { width: "wide" });
  const [first, second] = two.parts.filter((part) => part.kind === "chart");
  assert.equal(first.view.form, two.form);
  assert.equal(second.view.form.id ?? second.view.form, "columns");
});

test("a small chart beside a large one is as tall as it; on its own it stays low", () => {
  const chart = ok({
    diagnostics: [],
    chart: loadChart(
      serializeChart({
        ...sample("two-charts"),
        parts: [
          { id: "large", kind: "chart", width: "two-thirds" },
          { id: "beside", kind: "chart", width: "third", form: "columns" },
          { id: "low", kind: "chart", width: "third", form: "columns" },
        ],
      }),
    ).chart,
  });
  const low = (width) =>
    chartSheetModel(chart, { width })
      .parts.filter((part) => part.small)
      .map((part) => [part.id, part.view.plot.small]);
  assert.deepEqual(low("full"), [
    ["beside", false],
    ["low", true],
  ]);
  // In a text column the large chart takes the row, so the small one has a row of its own.
  assert.deepEqual(low("column"), [
    ["beside", true],
    ["low", true],
  ]);
});

// ---------------------------------------------------------------- edits

test("addPart adds a second chart beside a full one, and a small chart of one series", () => {
  const start = sample("chart-only");
  const two = ok(edit.addPart(start, "chart"));
  assert.deepEqual(
    two.parts.map((part) => [part.kind, part.width]),
    [
      ["chart", "half"],
      ["chart", "half"],
    ],
  );
  const small = ok(
    edit.addPart(start, "chart", { width: "third", series: "South" }),
  );
  assert.deepEqual(small.parts[1], {
    id: small.parts[1].id,
    kind: "chart",
    width: "third",
    series: "South",
  });
  assert.equal(small.parts[0].width, "full");
  // Up to the limits, then refused with the format's message.
  const full = sample("two-charts");
  const refused = edit.addPart(full, "chart");
  assert.equal(refused.chart, null);
  assert.deepEqual(
    refused.diagnostics.map((d) => d.code),
    ["capacity-exceeded"],
  );
  assert.match(
    refused.diagnostics[0].message,
    /Beyond that the work is a document/,
  );
});

test("removePart keeps at least one chart part and gives the last one the full width", () => {
  const two = sample("two-charts");
  const one = ok(edit.removePart(two, "chart-south"));
  const charts = one.parts.filter((part) => part.kind === "chart");
  assert.deepEqual(
    charts.map((part) => [part.id, part.width]),
    [["chart", "full"]],
  );
  const none = edit.removePart(one, "chart");
  assert.equal(none.chart, null);
  assert.deepEqual(
    none.diagnostics.map((d) => d.code),
    ["bad-parts"],
  );
});

test("setPart sets and clears a chart part's form and series", () => {
  const chart = sample("two-charts");
  const bars = ok(
    edit.setPart(chart, "chart", { form: "bars", series: "North" }),
  );
  assert.equal(bars.parts[4].form, "bars");
  assert.equal(bars.parts[4].series, "North");
  const back = ok(edit.setPart(bars, "chart", { form: null, series: "" }));
  assert.equal("form" in back.parts[4], false);
  assert.equal("series" in back.parts[4], false);
  const unknown = edit.setPart(chart, "chart", { series: "Mars" });
  assert.deepEqual(
    unknown.diagnostics.map((d) => d.code),
    ["unknown-reference"],
  );
});

test("a data change drops a chart part's series the data no longer has", () => {
  const chart = sample("two-charts");
  const at = chart.data.columns.findIndex((c) => c.key === "region");
  const renamed = structuredClone(chart);
  for (const row of renamed.data.rows)
    if (row[at] === "South") row[at] = "Southwest";
  const repaired = ok(edit.repairChart(renamed));
  const south = repaired.parts.find((part) => part.id === "chart-south");
  assert.equal("series" in south, false);
  assert.equal(south.form, "columns");
});

// ---------------------------------------------------------------- frame texts

test("seven frame texts: five written ones shown by default, two switches off", () => {
  assert.deepEqual(TEXT_SLOTS, [
    "headline",
    "subheader",
    "note",
    "source",
    "byline",
  ]);
  assert.deepEqual(FRAME_SWITCHES, ["download", "logo"]);
  assert.deepEqual(FRAME_TEXTS, [...TEXT_SLOTS, ...FRAME_SWITCHES]);
  assert.deepEqual(Object.keys(FRAME_TEXT_LABELS), FRAME_TEXTS);
  const chart = sample();
  assert.deepEqual(chart.text.note, { text: "", show: true });
  assert.deepEqual(chart.text.byline, { text: "", show: true });
  assert.deepEqual(chart.text.download, { show: false });
  assert.deepEqual(chart.text.logo, { show: false });
  // The on-chart line that shows them again lists the switches while they are off.
  assert.deepEqual(hiddenFrameTexts(chart), ["download", "logo"]);
});

test("a chart written before the new frame texts is written back unchanged", () => {
  for (const starter of ["chart-only", "figures-above", "figures-and-note"]) {
    const written = serializeChart(sample(starter));
    assert.doesNotMatch(written, /note:\s*\{|byline|download|logo/);
    assert.match(written, /headline:/);
    assert.match(written, /subheader:/);
    assert.match(written, /source:/);
  }
});

test("every frame text switches off and on, and round-trips", () => {
  let chart = sample();
  for (const slot of FRAME_TEXTS) {
    const before = chart.text[slot].show;
    chart = ok(edit.setTextShown(chart, slot, !before));
    assert.equal(chart.text[slot].show, !before);
  }
  assert.deepEqual(hiddenFrameTexts(chart), TEXT_SLOTS);
  assert.equal(chart.text.download.show, true);
  assert.equal(chart.text.logo.show, true);
  const written = serializeChart(chart);
  assert.match(written, /download:/);
  assert.match(written, /logo:/);
  const missing = edit.setTextShown(chart, "footer", false);
  assert.equal(missing.chart, null);
});

test("the note and byline take text; the switches refuse it", () => {
  const chart = sample();
  const noted = ok(
    edit.setTextSlot(chart, "note", "{below.count} below target"),
  );
  const signed = ok(edit.setTextSlot(noted, "byline", "Chart: Data desk"));
  const model = chartSheetModel(signed);
  assert.match(model.note.text, /^\d+ below target$/);
  assert.equal(model.byline.text, "Chart: Data desk");
  for (const slot of FRAME_SWITCHES) {
    const refused = edit.setTextSlot(chart, slot, "words");
    assert.equal(refused.chart, null);
    assert.deepEqual(
      refused.diagnostics.map((d) => d.code),
      ["unknown-prop"],
    );
    // The editor says why in plain words, not as a format error.
    assert.match(
      refused.diagnostics[0].message,
      /has no text; it is only switched on or off\.$/,
    );
  }
  const bad = changed((v) => {
    v.text.logo = { text: "Ours", show: true };
  });
  assert.deepEqual(codes(validateChart(bad)), ["unknown-prop text.logo.text"]);
});

test("the sheet model leaves hidden frame texts out and reports the switches", () => {
  let chart = sample();
  chart = ok(edit.setTextSlot(chart, "byline", "Chart: Data desk"));
  const shown = chartSheetModel(chart);
  assert.ok(shown.headline && shown.subheader && shown.source);
  assert.equal(shown.note, null, "an empty note draws nothing");
  assert.equal(shown.download, false);
  assert.equal(shown.logo, false);
  chart = ok(edit.setTextShown(chart, "source", false));
  chart = ok(edit.setTextShown(chart, "byline", false));
  chart = ok(edit.setTextShown(chart, "download", true));
  chart = ok(edit.setTextShown(chart, "logo", true));
  const model = chartSheetModel(chart);
  assert.equal(model.source, null);
  assert.equal(model.byline, null);
  assert.equal(model.download, true);
  assert.equal(model.logo, true);
});

// ---------------------------------------------------------------- placement

test("a placement with heading false leaves the headline and subheader out there only", () => {
  const chart = sample();
  const placed = chartSheetModel(chart, { heading: false });
  assert.equal(placed.headline, null);
  assert.equal(placed.subheader, null);
  assert.ok(placed.source, "the source line stays");
  // The chart keeps its accessible name, and the chart itself is unchanged.
  assert.equal(placed.name, chartSheetModel(chart).name);
  const own = chartSheetModel(chart);
  assert.ok(own.headline && own.subheader);
});

// ---------------------------------------------------------------- data download

test("the data download is the chart's data as CSV, safe to open in a spreadsheet", () => {
  const chart = sample();
  const csv = chartDataCsv(chart);
  const lines = csv.split("\r\n");
  assert.equal(lines.length, chart.data.rows.length + 1);
  assert.equal(lines[0], "Month,Region,On-time delivery (%)");
  const risky = structuredClone(chart);
  risky.data.columns[1].label = 'Region, "named"';
  const at = risky.data.columns.findIndex((c) => c.key === "region");
  risky.data.rows[0][at] = "=HYPERLINK(1)";
  risky.data.rows[1][at] = "+1";
  risky.data.rows[2][at] = "@sum";
  const [head, first, second, third] = chartDataCsv(risky).split("\r\n");
  assert.equal(head.split(",")[1], '"Region');
  assert.match(head, /"Region, ""named"""/);
  assert.match(first, /,'=HYPERLINK\(1\),/);
  assert.match(second, /,'\+1,/);
  assert.match(third, /,'@sum,/);
  assert.equal(
    chartDataFileName({ title: "On-time delivery: 2026!" }),
    "on-time-delivery-2026.csv",
  );
  assert.equal(chartDataFileName({ title: "" }), "chart-data.csv");
  const href = chartDataHref(chart);
  assert.ok(href.startsWith("data:text/csv;charset=utf-8,"));
  assert.equal(
    decodeURIComponent(href.slice("data:text/csv;charset=utf-8,".length)),
    BOM + csv,
  );
});
