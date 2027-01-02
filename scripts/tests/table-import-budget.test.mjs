/**
 * DG-592: the analyser on `budget-2027.xlsx` against the prototype's plan (`BUDGET` in RS-45's
 * prototype/src/imports.jsx). What is expected is written out here from that plan; where the
 * prototype shows more than the file holds, the test states what the file holds and says so.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  analyseWorkbook,
  importValue,
} from "../../src/spec/table-import/index.mjs";
import { validateTable } from "../../src/spec/table-source.mjs";
import { readWorkbook } from "../../src/spec/xlsx/read-workbook.mjs";
import { FIXTURE } from "./helpers/budget-2027-fixture.mjs";

const bytes = new Uint8Array(readFileSync(FIXTURE));
const plan = await analyseWorkbook(bytes, { fileName: "budget-2027.xlsx" });
const table = (title) => plan.tables.find((item) => item.title === title);
const columns = (title) =>
  table(title).columns.map(({ label, type }) => [label, type]);
const column = (title, label) =>
  table(title).columns.find((item) => item.label === label);

test("six sheets and what each becomes", () => {
  assert.equal(plan.error, null);
  assert.equal(plan.name, "Budget 2027");
  assert.deepEqual(
    plan.sheets.map((s) => [s.name, s.becomes, s.hidden]),
    [
      ["Projects", "table", false],
      ["Orders", "table", false],
      ["Suppliers", "tables", false],
      ["Summary", "added-up", false],
      ["Lists", "choices", true],
      ["Chart", "chart", false],
    ],
  );
});

test("the regions of each sheet", () => {
  const regions = Object.fromEntries(
    plan.sheets.map((s) => [
      s.name,
      s.regions.map((r) => `${r.kind} ${r.range}`),
    ]),
  );
  assert.deepEqual(regions, {
    Projects: [
      "title A1",
      "note A2",
      "header A4:F4",
      "table A4:F9",
      "totals A9:F9",
    ],
    Orders: ["header A1:H1", "table A1:H9"],
    Suppliers: ["header A1:E1", "table A1:E6", "header G1:I1", "table G1:I4"],
    Summary: ["summary A1:C5", "note A7:B7"],
    Lists: ["list A1:A4"],
    Chart: [],
  });
});

test("four tables, their titles, rows and words", () => {
  assert.deepEqual(
    plan.tables.map((t) => [t.title, t.one, t.rows.count, t.declared]),
    [
      ["Projects", "project", 4, "tblProjects"],
      ["Orders", "order", 8, null],
      ["Suppliers", "supplier", 5, null],
      // The prototype says "Rate history" and "rate"; the file holds no such words.
      ["Suppliers 2", "supplier", 3, null],
    ],
  );
  assert.equal(
    table("Projects").about,
    "Project budget 2027. All amounts in CHF, before VAT.",
  );
});

test("headers and types", () => {
  // The prototype also shows person, link and rollup columns and the units CHF and "CHF a
  // day". The file has no unit in any number format; persons are not read from a file, and
  // links and rollups come with the formulas (592-C).
  assert.deepEqual(columns("Projects"), [
    ["Project", "text"],
    ["Owner", "text"],
    ["Status", "choice"],
    ["Budget", "number"],
    ["Ordered", "number"],
    ["Left", "number"],
  ]);
  assert.deepEqual(columns("Orders"), [
    ["Order", "text"],
    ["Supplier", "text"],
    ["Project", "text"],
    ["Days", "number"],
    ["Day rate", "number"],
    ["Price", "number"],
    ["Ordered on", "date"],
    ["Note", "text"],
  ]);
  // The prototype makes City a choice; the file gives it no drop-down list.
  assert.deepEqual(columns("Suppliers"), [
    ["Name", "text"],
    ["City", "text"],
    ["Contact", "text"],
    ["Day rate", "number"],
    ["Old code", "text"],
  ]);
  assert.deepEqual(columns("Suppliers 2"), [
    ["Supplier", "text"],
    ["Since", "date"],
    ["Rate", "number"],
  ]);
});

test("choices from a list on a hidden sheet", () => {
  const choices = ["Planned", "Running", "Closed"];
  assert.deepEqual(column("Projects", "Status").options, choices);
  assert.deepEqual(plan.lists, [
    {
      id: "Lists!A2:A4",
      sheet: "Lists",
      range: "A2:A4",
      prefix: "Lists",
      values: choices,
      hidden: true,
      usedBy: [{ table: "a", column: "status" }],
    },
  ]);
});

test("the colour rule", () => {
  assert.deepEqual(
    table("Projects").colours.map((c) => [c.rule, c.words, c.source]),
    [
      [
        {
          key: "left",
          op: "below",
          tone: "attention",
          scope: "cell",
          value: "0",
        },
        "Colour rule: Left is below 0, Needs attention, the cell",
        "Red fill when the cell is below 0",
      ],
    ],
  );
});

test("the totals row becomes sums, not a row", () => {
  assert.deepEqual(
    table("Projects").totals.columns.map((c) => [c.key, c.kind, c.supported]),
    [
      ["budget", "sum", true],
      ["ordered", "sum", true],
      ["left", "sum", true],
    ],
  );
  assert.equal(table("Projects").totals.row, 8);
  // The prototype also sums Days and Price of Orders; the sheet has no totals row.
  assert.equal(table("Orders").totals, null);
});

test("a typed word in a number column is kept and named", () => {
  const days = column("Orders", "Days");
  assert.deepEqual(days.unfit, {
    count: 1,
    cells: [{ ref: "D8", value: "tbc" }],
  });
});

test("formula columns carry what 592-C needs", () => {
  const ordered = column("Projects", "Ordered").formula;
  assert.equal(ordered.text, "SUMIFS(Orders!F:F,Orders!C:C,A5)");
  assert.equal(ordered.at, "E5");
  assert.equal(ordered.otherSheets, true);
  assert.equal(ordered.translation, null);
  assert.deepEqual(
    ordered.saved.map((s) => s.ref),
    ["E5", "E6", "E7", "E8"],
  );
  assert.equal(ordered.exceptions.count, 0);
  const rate = column("Orders", "Day rate").formula;
  assert.equal(rate.externals, true);
  assert.deepEqual(
    rate.exceptions.cells.map((c) => c.ref),
    ["E7"],
  );
});

test("the summary sheet and its note", () => {
  assert.deepEqual(
    plan.summaries.map((s) => [s.sheet, s.range]),
    [["Summary", "A1:C5"]],
  );
  assert.deepEqual(
    plan.notes.map((n) => [n.sheet, n.text, n.table]),
    [
      ["Projects", "All amounts in CHF, before VAT", "a"],
      ["Summary", "Numbers before VAT", "a"],
    ],
  );
});

test("what is not brought in", () => {
  // The prototype's macro module cannot stand in an .xlsx file.
  assert.deepEqual(
    plan.notBroughtIn.map((x) => [x.sheet, x.ref, x.what, x.why]),
    [
      [
        "Projects",
        "A6",
        "Comment on Projects!A6",
        "Atlas does not bring in comments; they stay in your Excel file",
      ],
      [
        "Orders",
        "H7",
        "Comment on Orders!H7",
        "Atlas does not bring in comments; they stay in your Excel file",
      ],
      [
        "Suppliers",
        "E",
        "Column “Old code” in Suppliers, hidden in Excel",
        "Brought in, hidden in the view",
      ],
      [
        "Chart",
        null,
        "Chart “Ordered by project” on Chart",
        "Atlas does not bring in charts; it stays in your Excel file",
      ],
      [
        null,
        null,
        "Link to “Prices.xlsx”",
        "Atlas reads one file; the saved values are kept",
      ],
      [null, null, "Print area and page layout", "Atlas lays pages out itself"],
    ],
  );
  assert.equal(column("Suppliers", "Old code").hidden, true);
  assert.deepEqual(
    plan.comments.map((c) => [c.ref, c.table, c.row]),
    [
      ["A6", "a", 5],
      ["H7", "b", 6],
    ],
  );
});

test("the chart sheet is reported with its series", () => {
  assert.deepEqual(
    plan.charts.map((c) => [c.sheet, c.title, c.types]),
    [["Chart", "Ordered by project", ["bar"]]],
  );
});

test("the plan is plain data and the same every time", async () => {
  assert.deepEqual(JSON.parse(JSON.stringify(plan)), plan);
  const again = await analyseWorkbook(bytes, { fileName: "budget-2027.xlsx" });
  assert.deepEqual(again, plan);
});

test("every table passes the table format's own check", () => {
  for (const item of plan.tables) {
    const source = {
      table: 1,
      title: item.title,
      one: item.one,
      ...(item.about ? { about: item.about } : {}),
      columns: item.columns.map(({ key, label, type, unit, options }) => ({
        key,
        label,
        type,
        ...(unit ? { unit } : {}),
        ...(options ? { options } : {}),
      })),
      views: [{ id: "all", name: "All", kind: "grid" }],
      ...(item.colours.length
        ? { colours: item.colours.map((c) => c.rule) }
        : {}),
    };
    assert.deepEqual(validateTable(source), [], item.title);
  }
});

test("rows become values of the planned columns", async () => {
  const book = await readWorkbook(bytes);
  const { cells } = book.sheets[1];
  const at = (row, label) => {
    const planned = column("Orders", label);
    return importValue(
      cells.find((c) => c.row === row && c.column === planned.column),
      planned,
    );
  };
  assert.deepEqual(at(1, "Days"), { value: 5, fits: true });
  assert.deepEqual(at(7, "Days"), { value: "tbc", fits: false });
  assert.deepEqual(at(1, "Ordered on"), { value: "2026-11-03", fits: true });
  assert.deepEqual(at(1, "Order"), { value: "PO-101", fits: true });
});
