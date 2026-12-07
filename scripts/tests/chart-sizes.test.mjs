/**
 * DG-562, milestone 5: one chart in narrow places. The chart format stores what differs from
 * the automatic arrangement at a size (`phone`/`column: hide` on a part, `sizes` on the chart);
 * chart-sizes.mjs works out the arrangement; the edits change one size and never the wide one.
 */
import assert from "node:assert/strict";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import chartSchema from "../../src/spec/chart-json-schema.mjs";
import {
  loadChart,
  parseChart,
  serializeChart,
  validateChart,
} from "../../src/spec/chart-source.mjs";
import {
  CHART_CARD_STARTERS,
  CHART_STARTERS,
} from "../../src/spec/chart-starters.mjs";
import * as edit from "../../src/chart/chart-edit.mjs";
import { editChartText } from "../../src/chart/chart-text.mjs";
import { chartSheetModel } from "../../src/chart/chart-sheet-model.mjs";
import {
  followWidth,
  sheetWidthFor,
  sizeAdjusted,
  sizeLayout,
  sizeRows,
} from "../../src/chart/chart-sizes.mjs";

const starter = (name) => loadChart(CHART_STARTERS[name]).chart;
/** A starter with these parts (and `sizes`), as the format reads it. */
function withParts(parts, sizes) {
  const { value } = parseChart(CHART_STARTERS["chart-only"]);
  return { ...value, parts, ...(sizes === undefined ? {} : { sizes }) };
}
function chartOf(parts, sizes) {
  const text = JSON.stringify(withParts(parts, sizes));
  const { chart, diagnostics } = loadChart(text);
  assert.deepEqual(diagnostics, []);
  return chart;
}
const problems = (parts, sizes) =>
  validateChart(withParts(parts, sizes)).map((item) => [item.code, item.path]);

const figure = (id, width = "quarter", more = {}) => ({
  id,
  kind: "figure",
  value: "below-count",
  width,
  ...more,
});
const words = (id, width = "third", more = {}) => ({
  id,
  kind: "text",
  text: "A sentence.",
  width,
  ...more,
});
const plot = (id = "chart", width = "full", more = {}) => ({
  id,
  kind: "chart",
  width,
  ...more,
});
/** Three figures over a chart with a text beside it: two rows. */
const TWO_ROWS = [
  figure("a"),
  figure("b"),
  figure("c"),
  plot("chart", "two-thirds"),
  words("note"),
];
const ok = (result) => {
  assert.deepEqual(result.diagnostics, []);
  return result.chart;
};
const refused = (result) => {
  assert.equal(result.chart, null);
  return result.diagnostics.map((item) => item.code);
};
const laid = (chart, size) =>
  sizeLayout(chart, size).map(({ part, span }) => [part.id, span]);
const rowIds = (chart, size) =>
  sizeRows(chart, size).map((row) => row.parts.map((part) => part.id));

// ── Format ─────────────────────────────────────────────────────────────────

test("a chart without settings for a size is written back without any", () => {
  for (const name of Object.keys(CHART_STARTERS)) {
    const chart = starter(name);
    assert.equal(Object.hasOwn(chart, "sizes"), false, name);
    assert.doesNotMatch(serializeChart(chart), /sizes:|column:/, name);
  }
});

test("what a size changes reads, writes and reads again; what says nothing is left out", () => {
  const chart = chartOf(
    [
      figure("a", "quarter", { column: "hide" }),
      figure("b", "quarter", { column: "show" }),
      plot("chart", "half", { phone: "show" }),
      plot("second", "half", { phone: "hide" }),
    ],
    {
      phone: { order: ["chart", "a"], beside: [], stacked: ["a"] },
      column: {},
    },
  );
  assert.deepEqual(chart.sizes, {
    phone: { order: ["chart", "a"], stacked: ["a"] },
  });
  assert.equal(chart.parts[0].column, "hide");
  assert.equal(Object.hasOwn(chart.parts[1], "column"), false);
  assert.equal(Object.hasOwn(chart.parts[2], "phone"), false);
  assert.equal(chart.parts[3].phone, "hide");
  const text = serializeChart(chart);
  assert.deepEqual(loadChart(text).chart, chart);
  assert.equal(serializeChart(loadChart(text).chart), text);
});

test("wrong settings for a size are refused with their code and place", () => {
  const cases = [
    [{ tablet: {} }, "unknown-prop", "sizes.tablet"],
    [[], "wrong-type", "sizes"],
    [{ phone: { hide: ["a"] } }, "unknown-prop", "sizes.phone.hide"],
    [{ phone: { order: "a" } }, "wrong-type", "sizes.phone.order"],
    [{ phone: { order: [3] } }, "wrong-type", "sizes.phone.order[0]"],
    [
      { column: { beside: ["x"] } },
      "unknown-reference",
      "sizes.column.beside[0]",
    ],
    [{ phone: { order: ["a", "a"] } }, "duplicate-id", "sizes.phone.order[1]"],
    [
      { phone: { beside: ["a"], stacked: ["a"] } },
      "duplicate-id",
      "sizes.phone.stacked[0]",
    ],
  ];
  for (const [sizes, code, path] of cases)
    assert.deepEqual(problems(TWO_ROWS, sizes), [[code, path]], path);
  assert.deepEqual(problems([plot("chart", "full", { column: "no" })]), [
    ["not-in-enum", "parts[0].column"],
  ]);
});

test("every size shows at least one chart", () => {
  for (const size of ["phone", "column"]) {
    assert.deepEqual(problems([plot("chart", "full", { [size]: "hide" })]), [
      ["bad-parts", "parts"],
    ]);
    assert.deepEqual(
      problems([
        plot("chart", "half", { [size]: "hide" }),
        plot("second", "half"),
      ]),
      [],
    );
  }
});

test("a card chart keeps phone: hide alone; it has no settings for a size", () => {
  const { value } = parseChart(Object.values(CHART_CARD_STARTERS)[0]);
  assert.deepEqual(
    validateChart({ ...value, sizes: { phone: {} } }).map((item) => item.path),
    ["sizes"],
  );
});

test("the published schema takes the same settings", () => {
  const check = new Ajv2020({ strict: false, allErrors: true }).compile(
    chartSchema,
  );
  const parts = [...TWO_ROWS];
  parts[3] = plot("chart", "two-thirds", { phone: "show", column: "show" });
  parts[4] = words("note", "third", { column: "hide" });
  assert.equal(
    check(
      withParts(parts, {
        phone: { order: ["chart"], beside: ["chart"], stacked: ["a"] },
        column: { stacked: ["chart"] },
      }),
    ),
    true,
    JSON.stringify(check.errors),
  );
  assert.equal(check(withParts(parts, { tablet: {} })), false);
  assert.equal(check(withParts(parts, { phone: { order: [1] } })), false);
});

// ── Arrangement ────────────────────────────────────────────────────────────

test("a phone by itself: figures two in a row, an odd one and everything else the whole row", () => {
  const chart = chartOf(TWO_ROWS);
  assert.deepEqual(laid(chart, "phone"), [
    ["a", 6],
    ["b", 6],
    ["c", 12],
    ["chart", 12],
    ["note", 12],
  ]);
  const small = chartOf([
    figure("a"),
    plot("chart", "three-quarters"),
    plot("s1", "third"),
    plot("s2", "third"),
    plot("s3", "third"),
  ]);
  assert.deepEqual(
    laid(small, "phone").map(([, span]) => span),
    [12, 12, 12, 12, 12],
  );
});

test("a text column by itself: figures and small charts keep their width", () => {
  assert.deepEqual(laid(chartOf(TWO_ROWS), "column"), [
    ["a", 3],
    ["b", 3],
    ["c", 3],
    ["chart", 12],
    ["note", 12],
  ]);
});

test("in a text column what stood beside a large chart fills a row of its own", () => {
  const spans = (parts) =>
    laid(chartOf(parts), "column").map(([, span]) => span);
  assert.deepEqual(
    spans([figure("a"), figure("b"), plot("chart", "half")]),
    [6, 6, 12],
  );
  assert.deepEqual(
    spans([plot("small", "third"), plot("chart", "two-thirds")]),
    [12, 12],
  );
});

test("a hidden part leaves its size only, and the parts beside it fill the row", () => {
  const chart = chartOf([
    figure("a", "quarter", { column: "hide" }),
    figure("b"),
    figure("c"),
    figure("d", "quarter", { phone: "hide" }),
    plot(),
  ]);
  assert.deepEqual(laid(chart, "column"), [
    ["b", 4],
    ["c", 4],
    ["d", 4],
    ["chart", 12],
  ]);
  assert.deepEqual(laid(chart, "phone"), [
    ["a", 6],
    ["b", 6],
    ["c", 12],
    ["chart", 12],
  ]);
  assert.deepEqual(laid(chart, "full"), [
    ["a", 3],
    ["b", 3],
    ["c", 3],
    ["d", 3],
    ["chart", 12],
  ]);
});

test("side by side and stacked are set per row, by any part of it", () => {
  const chart = chartOf(TWO_ROWS, {
    phone: { beside: ["note"], stacked: ["b"] },
    column: { beside: ["chart"] },
  });
  assert.deepEqual(laid(chart, "phone"), [
    ["a", 12],
    ["b", 12],
    ["c", 12],
    ["chart", 8],
    ["note", 4],
  ]);
  assert.deepEqual(laid(chart, "column"), [
    ["a", 3],
    ["b", 3],
    ["c", 3],
    ["chart", 8],
    ["note", 4],
  ]);
});

test("a row moves as one; a row the list does not name follows the row it follows on the page", () => {
  const parts = [figure("a"), figure("b"), figure("c"), figure("d")].concat(
    plot(),
    words("note", "full"),
  );
  const order = (list) =>
    rowIds(chartOf(parts, { phone: { order: list } }), "phone");
  assert.deepEqual(order(["chart", "a"]), [
    ["chart"],
    ["note"],
    ["a", "b", "c", "d"],
  ]);
  // Named by a later part of the row, and inside the row the parts keep their order.
  assert.deepEqual(order(["note", "d", "a"]), [
    ["note"],
    ["a", "b", "c", "d"],
    ["chart"],
  ]);
  // Two parts of one row in the list: the first one named places the row.
  assert.deepEqual(order(["b", "chart", "a", "note"]), [
    ["a", "b", "c", "d"],
    ["chart"],
    ["note"],
  ]);
  const chart = chartOf(parts, { phone: { order: ["chart", "a"] } });
  assert.deepEqual(rowIds(chart, "column"), rowIds(chart, "full"));
});

test("the panels keep their columns when a size puts a small chart before them", () => {
  const small = plot("small", "third", { series: "North" });
  const parts = [plot(), small, figure("a")];
  const columns = (sizes) =>
    chartSheetModel(chartOf(parts, sizes), { width: "column" }).plot.columns;
  assert.ok(columns() > 1);
  assert.equal(columns({ column: { order: ["small", "chart"] } }), columns());
});

test("each row after the first starts a new line, so two short rows never run together", () => {
  const chart = chartOf([
    figure("a"),
    plot("chart", "full"),
    figure("b", "half"),
  ]);
  const starts = (size, of = chart) =>
    sizeLayout(of, size).map((item) => item.start);
  assert.deepEqual(starts("phone"), [false, true, true]);
  const reordered = chartOf([figure("a"), plot(), figure("b", "half")], {
    column: { order: ["a", "b", "chart"] },
  });
  assert.deepEqual(laid(reordered, "column"), [
    ["a", 3],
    ["b", 6],
    ["chart", 12],
  ]);
  assert.deepEqual(starts("column", reordered), [false, true, true]);
});

test("the rows say what is set and what the automatic rule does", () => {
  const chart = chartOf(TWO_ROWS, { phone: { stacked: ["a"] } });
  const fits = (size) =>
    sizeRows(chart, size).map((row) => [row.fit, row.automatic]);
  assert.deepEqual(fits("phone"), [
    ["stacked", "pairs"],
    [null, "stacked"],
  ]);
  assert.deepEqual(fits("column"), [
    [null, "beside"],
    [null, "stacked"],
  ]);
});

test("a size is adjusted when something differs, not when a setting says nothing", () => {
  assert.equal(sizeAdjusted(chartOf(TWO_ROWS), "phone"), false);
  const adjusted = (sizes, size = "phone") =>
    sizeAdjusted(chartOf(TWO_ROWS, sizes), size);
  assert.equal(adjusted({ phone: { order: ["chart", "a"] } }), true);
  assert.equal(adjusted({ phone: { order: ["chart", "a"] } }, "column"), false);
  assert.equal(adjusted({ phone: { order: ["a", "chart"] } }), false);
  assert.equal(adjusted({ phone: { beside: ["chart"] } }), true);
  assert.equal(
    sizeAdjusted(chartOf([plot()], { phone: { beside: ["chart"] } }), "phone"),
    false,
    "a row of one part is neither",
  );
  assert.equal(
    sizeAdjusted(
      chartOf([figure("a", "quarter", { phone: "hide" }), plot()]),
      "phone",
    ),
    true,
  );
});

test("the sheet draws the arrangement of its size", () => {
  const chart = chartOf(TWO_ROWS, { phone: { order: ["chart", "a"] } });
  const ids = (width) =>
    chartSheetModel(chart, { width }).parts.map((part) => part.id);
  assert.deepEqual(ids("phone"), ["chart", "note", "a", "b", "c"]);
  assert.deepEqual(ids("full"), ["a", "b", "c", "chart", "note"]);
});

test("the width a sheet is given decides its size, and a scrollbar cannot flip it", () => {
  assert.equal(sheetWidthFor(976), "full");
  assert.equal(sheetWidthFor(760), "full");
  assert.equal(sheetWidthFor(759), "column");
  assert.equal(sheetWidthFor(632), "column");
  assert.equal(sheetWidthFor(560), "column");
  assert.equal(sheetWidthFor(559), "phone");
  assert.equal(sheetWidthFor(320), "phone");
  for (const unknown of [0, -1, NaN, undefined])
    assert.equal(sheetWidthFor(unknown), "full");
  const sizes = (...widths) => {
    let last = null;
    return widths.map((pixels) => (last = followWidth(last, pixels))?.size);
  };
  // A scrollbar takes 15 pixels and gives them back.
  assert.deepEqual(sizes(765, 750, 765), ["full", "full", "full"]);
  assert.deepEqual(sizes(750, 765, 750), ["column", "column", "column"]);
  // A place that really changes is followed, also in small steps.
  assert.deepEqual(sizes(765, 755, 745, 735), [
    "full",
    "full",
    "full",
    "column",
  ]);
  assert.deepEqual(sizes(480, 562, 976), ["phone", "column", "full"]);
  // Not laid out yet, and hidden for a while.
  assert.deepEqual(sizes(0, 390, 0, 390), [
    undefined,
    "phone",
    "phone",
    "phone",
  ]);
});

// ── Edits ──────────────────────────────────────────────────────────────────

test("hiding a part at a size, also a chart; never the last one shown", () => {
  const chart = chartOf([plot("chart", "half"), plot("second", "half")]);
  const hidden = ok(edit.setPart(chart, "second", { phone: "hide" }));
  assert.equal(hidden.parts[1].phone, "hide");
  assert.deepEqual(refused(edit.setPart(hidden, "chart", { phone: "hide" })), [
    "bad-parts",
  ]);
  ok(edit.setPart(hidden, "chart", { column: "hide" }));
  assert.deepEqual(
    ok(edit.setPart(hidden, "second", { phone: "show" })),
    chart,
  );
});

test("a row moves up or down at one size, past rows hidden there; back in place leaves no trace", () => {
  const parts = [figure("a", "half"), figure("b", "half")].concat(
    words("gone", "full", { phone: "hide" }),
    plot(),
  );
  const chart = chartOf(parts);
  const moved = ok(edit.moveSizeRow(chart, "phone", "chart", -1));
  assert.deepEqual(moved.parts, chart.parts, "the wide arrangement stays");
  const shown = (of) => sizeLayout(of, "phone").map(({ part }) => part.id);
  assert.deepEqual(shown(moved), ["chart", "a", "b"]);
  const back = ok(edit.moveSizeRow(moved, "phone", "chart", 1));
  assert.deepEqual(shown(back), ["a", "b", "chart"]);
  assert.equal(sizeAdjusted(moved, "column"), false);
  // At the end nothing happens.
  assert.deepEqual(ok(edit.moveSizeRow(chart, "phone", "chart", 1)), chart);
  assert.deepEqual(refused(edit.moveSizeRow(chart, "phone", "nope", 1)), [
    "unknown-reference",
  ]);
  const plain = chartOf(TWO_ROWS);
  const there = ok(edit.moveSizeRow(plain, "phone", "note", -1));
  assert.deepEqual(ok(edit.moveSizeRow(there, "phone", "note", 1)), plain);
});

test("a row is set side by side, stacked or automatic again at one size", () => {
  const chart = chartOf(TWO_ROWS);
  const beside = ok(edit.setSizeRow(chart, "phone", "note", "beside"));
  assert.deepEqual(beside.sizes, { phone: { beside: ["chart"] } });
  const stacked = ok(edit.setSizeRow(beside, "phone", "note", "stacked"));
  assert.deepEqual(stacked.sizes, { phone: { stacked: ["chart"] } });
  assert.deepEqual(ok(edit.setSizeRow(stacked, "phone", "chart", null)), chart);
  assert.deepEqual(refused(edit.setSizeRow(chart, "phone", "a", "wide")), [
    "not-in-enum",
  ]);
  assert.deepEqual(refused(edit.setSizeRow(chart, "poster", "a", "beside")), [
    "not-in-enum",
  ]);
});

test("back to automatic: one edit undoes everything a size changed, and only that size", () => {
  let chart = chartOf(TWO_ROWS);
  const other = ok(edit.setSizeRow(chart, "column", "a", "stacked"));
  chart = ok(edit.setPart(other, "note", { phone: "hide" }));
  chart = ok(edit.moveSizeRow(chart, "phone", "chart", -1));
  chart = ok(edit.setSizeRow(chart, "phone", "a", "stacked"));
  assert.equal(sizeAdjusted(chart, "phone"), true);
  const back = ok(edit.resetSize(chart, "phone"));
  assert.equal(sizeAdjusted(back, "phone"), false);
  assert.deepEqual(back, other);
});

test("a removed part leaves the settings of every size, and a chart always stays", () => {
  const chart = chartOf(
    [
      plot("chart", "half"),
      plot("second", "half", { phone: "hide" }),
      figure("a"),
    ],
    {
      phone: { order: ["a", "chart", "second"] },
      column: { stacked: ["chart"] },
    },
  );
  const without = ok(edit.removePart(chart, "chart"));
  assert.deepEqual(without.sizes, { phone: { order: ["a", "second"] } });
  assert.equal(
    Object.hasOwn(without.parts[0], "phone"),
    false,
    "the only chart left is shown again",
  );
  const same = ok(
    edit.setParts(
      chart,
      chart.parts.filter((part) => part.id !== "chart"),
    ),
  );
  assert.deepEqual(same.sizes, without.sizes);
});

test("the settings of a size go in and out of the text, comments and all the rest kept", () => {
  const source = CHART_STARTERS["figures-and-note"].replace(
    "parts:",
    "# The arrangement\nparts:",
  );
  const chart = loadChart(source).chart;
  const moved = ok(edit.moveSizeRow(chart, "phone", "chart", -1));
  const text = editChartText(source, chart, moved);
  assert.match(text, /# The arrangement\nparts:/);
  assert.match(text, /\nsizes:/);
  assert.deepEqual(loadChart(text).chart, moved);
  assert.equal(editChartText(text, moved, chart), source);
});
