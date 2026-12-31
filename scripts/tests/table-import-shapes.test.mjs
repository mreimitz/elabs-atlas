/** DG-592: the analyser's regions, types, lists and colour rules on small workbooks. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  analyseWorkbook,
  importValue,
} from "../../src/spec/table-import/index.mjs";
import { makeBook, STYLE } from "./helpers/table-import-book.mjs";

const one = async (cells, more = {}) => {
  const plan = await analyseWorkbook(
    makeBook([{ name: "One", cells, ...more }]),
  );
  assert.equal(plan.error, null);
  return plan;
};
const regions = (plan, at = 0) =>
  plan.sheets[at].regions.map((r) => `${r.kind} ${r.range}`);
const labels = (table) => table.columns.map((c) => c.label);
const types = (table) => table.columns.map((c) => c.type);
/** `{ A1: … }` from rows of values, starting at `column` and `row`. */
const grid = (rows, column = "A", row = 1) =>
  Object.fromEntries(
    rows.flatMap((values, down) =>
      values.flatMap((value, across) =>
        value === null
          ? []
          : [
              [
                `${String.fromCharCode(column.charCodeAt(0) + across)}${row + down}`,
                value,
              ],
            ],
      ),
    ),
  );
const PEOPLE = [
  ["Name", "Age"],
  ["Ada", 36],
  ["Grace", 45],
];

test("two tables side by side", async () => {
  const plan = await one({
    ...grid(PEOPLE),
    ...grid([["City"], ["Bern"], ["Basel"]], "D"),
  });
  assert.equal(plan.sheets[0].becomes, "tables");
  assert.deepEqual(
    plan.tables.map((t) => [t.title, t.range, labels(t)]),
    [
      ["One", "A1:B3", ["Name", "Age"]],
      ["One 2", "D1:D3", ["City"]],
    ],
  );
});

test("two tables stacked, each with a heading above", async () => {
  const plan = await one({
    A1: "Staff",
    ...grid(PEOPLE, "A", 2),
    A6: "Rooms",
    ...grid(
      [
        ["Room", "Seats"],
        ["Aare", 4],
      ],
      "A",
      7,
    ),
  });
  assert.deepEqual(
    plan.tables.map((t) => [t.title, t.headerRow, t.rows.count]),
    [
      ["Staff", 1, 2],
      ["Rooms", 6, 1],
    ],
  );
});

test("the header is not in the first row", async () => {
  const plan = await one({
    A1: "Team list of the whole house",
    ...grid(PEOPLE, "B", 4),
  });
  assert.deepEqual(regions(plan), ["title A1", "header B4:C4", "table B4:C6"]);
  assert.equal(plan.tables[0].about, "Team list of the whole house.");
});

test("a sheet with only a note, only a list, or nothing", async () => {
  const plan = await analyseWorkbook(
    makeBook([
      { name: "Note", cells: { B2: "Ask Ada before you change anything" } },
      { name: "Names", cells: grid([["Status"], ["Open"], ["Done"]]) },
      { name: "Empty", cells: {} },
      {
        name: "Work",
        cells: grid([
          ["Task", "State"],
          ["Paint", "Open"],
          ["Sand", "Later"],
        ]),
        after:
          '<dataValidations count="1"><dataValidation type="list" sqref="B2:B3"><formula1>Names!$A$2:$A$3</formula1></dataValidation></dataValidations>',
      },
    ]),
  );
  assert.deepEqual(
    plan.sheets.map((s) => s.becomes),
    ["text", "choices", "nothing", "table"],
  );
  assert.deepEqual(regions(plan, 0), ["title B2"]);
  assert.deepEqual(regions(plan, 1), ["list A1:A3"]);
  const state = plan.tables[0].columns[1];
  assert.deepEqual(state.options, ["Open", "Done"]);
  assert.deepEqual(state.unfit, {
    count: 1,
    cells: [{ ref: "B3", value: "Later" }],
  });
});

test("a one-column list nothing uses stays a table, so nothing is lost", async () => {
  const plan = await one(grid([["Fruit"], ["Apple"], ["Pear"]]));
  assert.deepEqual(
    plan.tables.map((t) => [labels(t), t.rows.count]),
    [[["Fruit"], 2]],
  );
});

test("a data row that begins like a total is a row", async () => {
  const plan = await one(
    grid([
      ["Item", "Amount"],
      ["Paint", 10],
      ["Brush", 5],
      ["Total station hire", 40],
    ]),
  );
  assert.equal(plan.tables[0].rows.count, 3);
  assert.equal(plan.tables[0].totals, null);
});

test("the word Total with a number that is no sum is a row", async () => {
  const plan = await one(
    grid([
      ["Item", "Amount"],
      ["Paint", 10],
      ["Brush", 5],
      ["Total", 40],
    ]),
  );
  assert.equal(plan.tables[0].rows.count, 3);
});

test("totals by formula, by word, and below an empty row", async () => {
  const body = grid([
    ["Item", "Amount"],
    ["Paint", 10],
    ["Brush", 5],
  ]);
  for (const [extra, row] of [
    [{ A4: "All", B4: { v: 15, f: "SUM(B2:B3)" } }, 3],
    [{ A4: "Total", B4: 15 }, 3],
    [{ B5: { v: 15, f: "SUBTOTAL(109,B2:B3)" } }, 4],
  ]) {
    const [table] = (await one({ ...body, ...extra })).tables;
    assert.equal(table.rows.count, 2, JSON.stringify(extra));
    assert.equal(table.totals.row, row);
    assert.deepEqual(
      table.totals.columns.map((c) => [c.key, c.kind]),
      [["amount", "sum"]],
    );
  }
});

test("dates, percentages, money, ids, checks and mixed columns", async () => {
  const plan = await one({
    ...grid([["Id", "Code", "Due", "Share", "Price", "Done", "Size"]]),
    ...grid(
      [
        [
          "007",
          { v: 42, s: STYLE.id },
          { v: 46023, s: STYLE.date },
          { v: 0.25, s: STYLE.percent },
          { v: 1200, s: STYLE.money },
          true,
          3,
        ],
        [
          "010",
          { v: 7, s: STYLE.id },
          { v: 46024, s: STYLE.date },
          { v: 0.075, s: STYLE.percent },
          { v: 5, s: STYLE.money },
          false,
          "large",
        ],
      ],
      "A",
      2,
    ),
  });
  const [table] = plan.tables;
  assert.deepEqual(types(table), [
    "text",
    "text",
    "date",
    "number",
    "number",
    "check",
    "text",
  ]);
  const [, code, due, share, price, , size] = table.columns;
  assert.equal(share.unit, "%");
  assert.equal(price.unit, "CHF");
  assert.equal(size.fallback, "number");
  assert.equal(size.unfit.count, 1);
  const cell = (type, value, shown, format) => ({
    type,
    value,
    shown,
    format,
    row: 1,
    column: 0,
  });
  const plain = { code: "General", kind: "general" };
  assert.deepEqual(
    importValue(cell("number", 42, "000042", { code: "000000" }), code),
    { value: "000042", fits: true },
  );
  assert.deepEqual(
    importValue(cell("date", "2026-01-01", "01-01-26", plain), due),
    { value: "2026-01-01", fits: true },
  );
  assert.deepEqual(
    importValue(cell("number", 0.075, "8%", { kind: "percent" }), share),
    { value: 7.5, fits: true },
  );
  assert.deepEqual(importValue(cell("text", "large", "large", plain), size), {
    value: "large",
    fits: true,
  });
});

test("an Excel table is trusted for its range, empty rows and all", async () => {
  const plan = await one(
    { ...grid(PEOPLE), A5: "Linus", B5: 30, D1: "Beside", D2: 1 },
    {
      tables: [
        '<table name="t" displayName="Crew" ref="A1:B5" headerRowCount="1"><tableColumns><tableColumn id="1" name="Name"/><tableColumn id="2" name="Age"/></tableColumns></table>',
      ],
    },
  );
  assert.deepEqual(
    plan.tables.map((t) => [t.declared, t.range, t.rows.count]),
    [
      ["Crew", "A1:B5", 3],
      [null, "D1:D2", 1],
    ],
  );
});

test("colour rules that are carried, and those that are not", async () => {
  const dxf = (rgb) =>
    `<dxf><fill><patternFill><bgColor rgb="FF${rgb}"/></patternFill></fill></dxf>`;
  const format = (sqref, rule) =>
    `<conditionalFormatting sqref="${sqref}">${rule}</conditionalFormatting>`;
  const plan = await analyseWorkbook(
    makeBook(
      [
        {
          name: "One",
          cells: grid([
            ["Task", "Due", "Cost"],
            ["Paint", { v: 46023, s: STYLE.date }, 10],
            ["Sand", { v: 46030, s: STYLE.date }, 90],
          ]),
          after:
            format(
              "A2:C3",
              '<cfRule type="expression" dxfId="0" priority="1"><formula>$C2&gt;50</formula></cfRule>',
            ) +
            format(
              "B2:B3",
              '<cfRule type="cellIs" operator="lessThan" dxfId="1" priority="2"><formula>TODAY()</formula></cfRule>',
            ) +
            format(
              "C2:C3",
              '<cfRule type="cellIs" operator="between" dxfId="1" priority="3"><formula>1</formula><formula>2</formula></cfRule>',
            ) +
            format(
              "C2:C3",
              '<cfRule type="colorScale" priority="4"><colorScale/></cfRule>',
            ) +
            format(
              "C2",
              '<cfRule type="cellIs" operator="equal" dxfId="1" priority="5"><formula>1</formula></cfRule>',
            ),
        },
      ],
      { dxfs: dxf("C6EFCE") + dxf("FFEB9C") },
    ),
  );
  assert.deepEqual(
    plan.tables[0].colours.map((c) => c.rule),
    [
      { key: "cost", op: "above", tone: "good", scope: "row", value: "50" },
      {
        key: "due",
        op: "before",
        tone: "watch",
        scope: "cell",
        value: "today",
      },
    ],
  );
  assert.deepEqual(
    plan.notBroughtIn.map((x) => [x.ref, x.why]),
    [
      ["C2:C3", "Atlas has no “or equal” or “between” condition"],
      ["C2:C3", "Atlas has no colour scales"],
      ["C2:C3", "It colours only part of the rows"],
    ],
  );
});

test("rows in many batches make the same table", async () => {
  const rows = [["Id", "Amount"]];
  for (let i = 1; i <= 5000; i += 1) rows.push([`id-${i}`, i]);
  rows.push(["Total", { v: (5000 * 5001) / 2, f: "SUM(B2:B5001)" }]);
  const [table] = (await one(grid(rows))).tables;
  assert.deepEqual(table.rows, {
    first: 1,
    last: 5000,
    count: 5000,
    hidden: 0,
  });
  assert.equal(table.totals.row, 5001);
});

test("ranges past the twentieth of a rule are listed, not dropped", async () => {
  const many = Array(21).fill("A2:A3").join(" ");
  const plan = await analyseWorkbook(
    makeBook(
      [
        {
          name: "Ranges",
          cells: { A1: "Days", A2: 1, A3: 2 },
          after:
            `<dataValidations><dataValidation type="list" sqref="${many}"><formula1>"1,2"</formula1></dataValidation></dataValidations>` +
            `<conditionalFormatting sqref="${many}"><cfRule type="cellIs" operator="greaterThan" dxfId="0" priority="1"><formula>0</formula></cfRule></conditionalFormatting>`,
        },
      ],
      {
        dxfs: '<dxf><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf>',
      },
    ),
  );
  assert.deepEqual(plan.tables[0].colours, []);
  assert.deepEqual(
    plan.notBroughtIn.map((x) => x.why),
    [
      "Only the first 20 ranges of a rule are read",
      "It names more than 20 ranges",
    ],
  );
});
