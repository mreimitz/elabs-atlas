/**
 * DG-564: the table of a chart. The format's `table` key (src/spec/chart-table.mjs: its checks,
 * defaults and the text written back), what a table draws (src/chart/chart-table-model.mjs), the
 * editor's table edits (src/chart/chart-edit.mjs), the phone check `table-too-wide`
 * (src/chart/chart-checks.mjs), the starter of the form `table-with-small-charts` and the MCP
 * operation `setTable` (server/managed/chart-operations.mjs).
 *
 * Run: node --test scripts/tests/chart-table.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stringify } from "yaml";
import { applyChartOperations } from "../../server/managed/chart-operations.mjs";
import { checkChart } from "../../src/chart/chart-checks.mjs";
import {
  addStep,
  addTableColumn,
  moveTableColumn,
  removeColumn,
  removeTableColumn,
  setEmphasis,
  setTableColumn,
  setTableColumnKind,
  setTableNarrow,
  setTableSort,
  shownState,
} from "../../src/chart/chart-edit.mjs";
import { chartSheetModel } from "../../src/chart/chart-sheet-model.mjs";
import {
  TABLE_COLUMN_PX,
  TABLE_NAME_PX,
  tableColumns,
  tableDrawing,
} from "../../src/chart/chart-table-model.mjs";
import { CHART_LIMITS, setsValuesApart } from "../../src/spec/chart-schema.mjs";
import {
  loadChart,
  serializeChart,
  validateChart,
} from "../../src/spec/chart-source.mjs";
import { CHART_FORM_STARTERS } from "../../src/spec/chart-starters.mjs";

const PALETTE = ["#1f5fbf", "#e8890c", "#2a9d5c"];
const STARTER = CHART_FORM_STARTERS["table-with-small-charts"];

const load = (text) => {
  const { chart, diagnostics } = loadChart(text);
  assert.deepEqual(diagnostics, []);
  return chart;
};
const ok = (result) => {
  assert.deepEqual(result.diagnostics, []);
  return result.chart;
};
const codes = (value) => validateChart(value).map((d) => [d.code, d.path]);

/** A small table chart as a plain value; a test changes one thing in it. */
const plain = (table) => ({
  chart: 1,
  title: "Regions",
  form: "table-with-small-charts",
  data: {
    columns: [
      { key: "region", type: "text" },
      { key: "q1", type: "number" },
      { key: "q2", type: "number" },
      { key: "goal", type: "number" },
    ],
    rows: [
      ["North", 4, 6, 5],
      ["South", 7, 3, 5],
      ["East", 5, 5, 6],
    ],
  },
  encoding: { x: "region", y: ["q2"] },
  parts: [{ id: "chart", kind: "chart" }],
  ...(table === undefined ? {} : { table }),
});

test("an unknown kind of table column and a key the data lacks have their own codes", () => {
  assert.deepEqual(
    codes(plain({ columns: [{ kind: "sparkle", key: "q1" }] })),
    [["unknown-column-kind", "table.columns[0].kind"]],
  );
  assert.deepEqual(codes(plain({ columns: [{ kind: "number", key: "q3" }] })), [
    ["unknown-column", "table.columns[0].key"],
  ]);
  assert.deepEqual(
    codes(plain({ columns: [{ kind: "line", values: ["q1", "q4"] }] })),
    [["unknown-column", "table.columns[0].values[1]"]],
  );
  assert.deepEqual(
    codes(plain({ columns: [{ kind: "status", key: "q2", target: "aim" }] })),
    [["unknown-column", "table.columns[0].target"]],
  );
  assert.deepEqual(codes(plain({ sort: { key: "q9" } })), [
    ["unknown-column", "table.sort.key"],
  ]);
  // A kind that is not text at all is the wrong type, not an unknown kind.
  assert.deepEqual(codes(plain({ columns: [{ kind: 3, key: "q1" }] })), [
    ["wrong-type", "table.columns[0].kind"],
  ]);
});

test("the table's other refusals: fields, counts, a text column for a number", () => {
  const refused = [
    [{ columns: [{ kind: "number", key: "region" }] }, "bad-column-type"],
    [
      { columns: [{ kind: "number", key: "q1", colour: "red" }] },
      "unknown-prop",
    ],
    [{ columns: [] }, "missing-prop"],
    [{ columns: [{ kind: "line", values: ["q1"] }] }, "out-of-range"],
    [
      {
        columns: [
          { kind: "line", values: ["q1", "q2", "goal"], compare: ["q1", "q2"] },
        ],
      },
      "out-of-range",
    ],
    [{ columns: [{ kind: "line", values: ["q1", "q1"] }] }, "bad-encoding"],
    [
      { columns: [{ kind: "status", key: "q2", target: 5, near: -1 }] },
      "out-of-range",
    ],
    [{ narrow: "squeeze" }, "not-in-enum"],
    [
      {
        columns: Array.from({ length: CHART_LIMITS.tableColumns + 1 }, () => ({
          kind: "number",
          key: "q1",
        })),
      },
      "capacity-exceeded",
    ],
  ];
  for (const [table, code] of refused)
    assert.deepEqual(
      validateChart(plain(table)).map((d) => d.code),
      [code],
      JSON.stringify(table),
    );
  // With a series column the table form has one column per series, so its own columns are
  // refused: a chart switched to the table keeps its data and its encoding.
  const long = [
    "chart: 1",
    "title: Orders",
    "form: table-with-small-charts",
    "data:",
    "  columns:",
    "    - { key: month, type: text }",
    "    - { key: region, type: text }",
    "    - { key: orders, type: number }",
    "  rows:",
    "    - [Jan, North, 4]",
    "    - [Jan, South, 6]",
    "    - [Feb, North, 5]",
    "    - [Feb, South, 3]",
    "encoding: { x: month, y: orders, series: region }",
    "parts:",
    "  - { id: chart, kind: chart }",
    "",
  ].join("\n");
  const bySeries = load(long);
  assert.deepEqual(
    tableColumns(bySeries).map((column) => [column.key, column.series]),
    [
      ["North", true],
      ["South", true],
    ],
  );
  assert.deepEqual(
    loadChart(
      `${long}table: { columns: [{ kind: number, key: orders }] }\n`,
    ).diagnostics.map((d) => [d.code, d.path]),
    [["bad-encoding", "table.columns"]],
  );
});

test("a table is normalized with its defaults and written back as authored", () => {
  const source = [
    "chart: 1",
    "title: Regions",
    "form: table-with-small-charts",
    "data:",
    "  columns:",
    "    - { key: region, type: text }",
    "    - { key: q1, type: number }",
    "    - { key: q2, type: number }",
    "    - { key: goal, type: number }",
    "  rows:",
    "    - [North, 4, 6, 5]",
    "encoding: { x: region, y: [q2] }",
    "parts:",
    "  - { id: chart, kind: chart }",
    "table:",
    "  columns:",
    "    - { kind: line, values: [q1, q2], phone: hide }",
    "    - { kind: status, key: q2, target: goal, near: 1 }",
    "  sort: { key: q2, order: lowest-first }",
    "",
  ].join("\n");
  const chart = load(source);
  assert.deepEqual(chart.table.columns[1], {
    kind: "status",
    key: "q2",
    target: "goal",
    good: "up",
    near: 1,
    label: null,
    width: "narrow",
    phone: "show",
    column: "show",
  });
  assert.equal(chart.table.narrow, "drop");
  const written = serializeChart(chart);
  assert.match(
    written,
    /table:\n {2}columns:\n {4}- \{kind: line, values: \[q1, q2\], phone: hide\}\n {4}- \{kind: status, key: q2, target: goal, near: 1\}\n/,
  );
  assert.match(written, /sort:\n {4}key: q2\n {4}order: lowest-first\n/);
  assert.doesNotMatch(
    written,
    /narrow:|good: up|width: narrow/,
    "defaults stay unwritten",
  );
  assert.deepEqual(load(written).table, chart.table);
  // A chart without a table writes none.
  assert.doesNotMatch(serializeChart(load(stringify(plain()))), /^table:/m);
});

test("a table draws its cells, sorts its rows and sets a row apart", () => {
  const chart = load(STARTER);
  const full = tableDrawing(chart, { size: "full" });
  assert.deepEqual(
    full.columns.map((column) => column.kind),
    ["line", "number", "change", "status"],
  );
  assert.deepEqual(
    full.rows.map((row) => row.name),
    ["North", "East", "Central", "West", "South", "Islands"],
    "sorted by June, highest first",
  );
  const south = full.rows.find((row) => row.name === "South");
  assert.equal(south.setApart, true);
  assert.equal(
    full.rows.filter((row) => row.setApart).length,
    1,
    "only the row picked",
  );
  const change = south.cells[2];
  assert.equal(change.kind, "change");
  assert.equal(change.direction, "down");
  assert.equal(change.tone, "negative");
  assert.equal(change.text, "−2 points");
  const status = south.cells[3];
  assert.equal(status.kind, "status");
  assert.ok(["met", "near", "missed"].includes(status.state));
  const line = south.cells[0];
  assert.equal(line.kind, "line");
  assert.equal(line.points.length, 6);

  // The phone leaves out the line (phone: hide), or draws cards.
  const phone = tableDrawing(chart, { size: "phone" });
  assert.deepEqual(
    phone.columns.map((column) => column.kind),
    ["number", "change", "status"],
  );
  assert.equal(phone.hidden, 1);
  assert.equal(phone.cards, false);
  const cards = tableDrawing(ok(setTableNarrow(chart, "cards")), {
    size: "phone",
  });
  assert.equal(cards.cards, true);
  assert.equal(cards.columns.length, 4);
});

test("a column or one cell is set apart; the table is a drawing that sets values apart", () => {
  assert.ok(setsValuesApart("table-with-small-charts"));
  const chart = load(STARTER);
  const column = tableDrawing(
    ok(
      setEmphasis(chart, {
        mode: "pick",
        pick: null,
        picks: [{ series: "jun" }],
      }),
    ),
  );
  assert.deepEqual(
    column.columns.map((item) => item.setApart),
    [true, true, false, true],
    "every column that shows June: the line through it too",
  );
  const cell = tableDrawing(
    ok(
      setEmphasis(chart, {
        mode: "pick",
        pick: null,
        picks: [{ series: "jun", x: "West" }],
      }),
    ),
  );
  const set = cell.rows.flatMap((row) =>
    row.cells.filter((item) => item.setApart).map(() => row.name),
  );
  assert.deepEqual(
    set,
    ["West", "West", "West"],
    "line, number and status of June",
  );
  assert.equal(cell.rows.find((row) => row.name === "West").setApart, false);
});

test("a walkthrough step focuses a row or a column of the table; the chart as authored keeps its own", () => {
  const chart = load(STARTER);
  const stepWith = (id, picks) => ({
    ...shownState(chart),
    emphasis: { mode: "pick", pick: null, picks },
  });
  const row = ok(
    addStep(chart, stepWith("west", [{ x: "West" }]), { id: "west" }),
  );
  const both = ok(
    addStep(row, stepWith("june", [{ series: "jun" }]), { id: "june" }),
  );
  const apartRows = (drawing) =>
    drawing.rows.filter((item) => item.setApart).map((item) => item.name);
  assert.deepEqual(apartRows(tableDrawing(both)), ["South"], "as authored");
  assert.deepEqual(apartRows(tableDrawing(both, { step: "west" })), ["West"]);
  assert.deepEqual(
    tableDrawing(both, { step: "june" }).columns.map((item) => item.setApart),
    [true, true, false, true],
  );
  assert.deepEqual(apartRows(tableDrawing(both, { step: "june" })), []);
  // The walkthrough draws a step through the chart sheet, which hands the step to the table.
  assert.deepEqual(
    apartRows(chartSheetModel(both, { step: "west" }).plot.table),
    ["West"],
  );
});

test("a combined chart draws the table in a part of its own, beside a chart of another form", () => {
  const combined = load(
    STARTER.replace("form: table-with-small-charts", "form: bars").replace(
      "parts:\n  - { id: chart, kind: chart }",
      [
        "parts:",
        "  - { id: chart, kind: chart, width: half }",
        "  - { id: rows, kind: chart, form: table-with-small-charts, width: half }",
      ].join("\n"),
    ),
  );
  const parts = chartSheetModel(combined).parts;
  assert.deepEqual(
    parts.map((part) => [part.id, part.view.plot.table ? "table" : "drawn"]),
    [
      ["chart", "drawn"],
      ["rows", "table"],
    ],
  );
  const rows = parts[1].view.plot.table;
  assert.deepEqual(
    rows.columns.map((column) => column.kind),
    ["line", "number", "change", "status"],
    "the part draws the chart's own table",
  );
  assert.deepEqual(
    rows.rows.filter((row) => row.setApart).map((row) => row.name),
    ["South"],
    "and the whole chart's emphasis",
  );
});

test("the editor adds, changes, moves and removes table columns", () => {
  let chart = load(STARTER);
  const kinds = () => tableColumns(chart).map((column) => column.kind);
  chart = ok(addTableColumn(chart, "bar"));
  assert.deepEqual(kinds(), ["line", "number", "change", "status", "bar"]);
  chart = ok(moveTableColumn(chart, 4, -4));
  assert.deepEqual(kinds(), ["bar", "line", "number", "change", "status"]);
  chart = ok(setTableColumn(chart, 0, { label: "June bar", width: "wide" }));
  assert.equal(chart.table.columns[0].label, "June bar");
  chart = ok(setTableColumnKind(chart, 0, "target"));
  assert.equal(chart.table.columns[0].kind, "target");
  assert.equal(chart.table.columns[0].label, "June bar", "the name is kept");
  chart = ok(setTableColumnKind(chart, 0, "line"));
  assert.equal(chart.table.columns[0].kind, "line");
  assert.ok(chart.table.columns[0].values.length >= 2);
  chart = ok(removeTableColumn(chart, 0));
  assert.deepEqual(kinds(), ["line", "number", "change", "status"]);
  chart = ok(setTableSort(chart, { key: "change", order: "lowest-first" }));
  assert.equal(tableDrawing(chart).rows[0].name, "South");
  chart = ok(setTableSort(chart, null));
  assert.equal(chart.table.sort, null);
  // A table without a list lists one number column per y column.
  const bare = load(stringify(plain()));
  assert.deepEqual(
    tableColumns(bare).map((column) => [column.kind, column.key]),
    [["number", "q2"]],
  );
});

test("removing a data column takes it out of the table, and the chart stays valid", () => {
  let chart = load(STARTER);
  const index = (key) => chart.data.columns.findIndex((c) => c.key === key);
  chart = ok(removeColumn(chart, index("jan")));
  assert.ok(!chart.table.columns[0].values.includes("jan"));
  assert.equal(chart.table.columns[0].values.length, 5, "only that point goes");
  chart = ok(removeColumn(chart, index("change")));
  assert.ok(chart.table.columns.every((column) => column.key !== "change"));
  assert.deepEqual(validateChart(chart), []);
});

test("table-too-wide warns when the columns a phone shows are wider than a phone", () => {
  const starter = load(STARTER);
  const ids = (chart) =>
    checkChart(chart, { palette: PALETTE }).results.map((item) => item.id);
  assert.ok(!ids(starter).includes("table-too-wide"));
  const wide = ok(setTableColumn(starter, 0, { phone: "show" }));
  const result = checkChart(wide, { palette: PALETTE }).results.find(
    (item) => item.id === "table-too-wide",
  );
  assert.ok(result, "the line shown on a phone makes it too wide");
  const width =
    TABLE_NAME_PX +
    tableDrawing(wide, { size: "phone" }).columns.reduce(
      (sum, column) => sum + TABLE_COLUMN_PX[column.width],
      0,
    );
  assert.equal(result.detail.width, width);
  assert.deepEqual(result.route, { view: "chart", section: "table" });
  // Cards on a phone have no width to overrun.
  assert.ok(!ids(ok(setTableNarrow(wide, "cards"))).includes("table-too-wide"));
});

test("the starter is valid and passes every check", () => {
  const chart = load(STARTER);
  assert.equal(chart.form, "table-with-small-charts");
  assert.deepEqual(checkChart(chart, { palette: PALETTE }).results, []);
});

test("MCP setTable sets the table as the format writes it, refuses a bad one and takes it away", () => {
  const text = STARTER;
  const set = applyChartOperations(text, [
    {
      op: "setTable",
      table: { columns: [{ kind: "bar", key: "jun" }], narrow: "cards" },
    },
  ]);
  assert.equal(set.ok, true);
  const chart = load(set.text);
  assert.deepEqual(
    chart.table.columns.map((column) => column.kind),
    ["bar"],
  );
  assert.equal(chart.table.narrow, "cards");
  const refused = applyChartOperations(text, [
    { op: "setTable", table: { columns: [{ kind: "sparkle", key: "jun" }] } },
  ]);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "invalid");
  assert.equal(refused.diagnostics[0].code, "unknown-column-kind");
  const stray = applyChartOperations(text, [
    { op: "setTable", table: { rows: 3 } },
  ]);
  assert.equal(stray.ok, false);
  assert.equal(stray.reason, "bad-argument");
  const gone = applyChartOperations(text, [{ op: "setTable", table: null }]);
  assert.equal(gone.ok, true);
  assert.equal(load(gone.text).table, undefined);
});
