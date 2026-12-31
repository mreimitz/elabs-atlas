/**
 * DG-592: every filled cell lands somewhere in the plan or is listed as not brought in, and
 * what is cut is counted.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  analyseWorkbook,
  importValue,
} from "../../src/spec/table-import/index.mjs";
import { COLUMN_THRESHOLDS } from "../../src/spec/table-import/columns.mjs";
import { cellAt, columnLetters } from "../../src/spec/xlsx/ranges.mjs";
import { openWorkbook } from "../../src/spec/xlsx/read-workbook.mjs";
import { escape, makeBook, STYLE } from "./helpers/table-import-book.mjs";

const read = async (sheets, more, options) => {
  const plan = await analyseWorkbook(makeBook(sheets, more), options);
  assert.equal(plan.error, null);
  // The analyser's own check of itself stays silent on every workbook here.
  assert.deepEqual(left(plan, "cells"), []);
  return plan;
};
const one = (cells, more = {}) => read([{ name: "One", cells, ...more }]);
/** `{ A1: … }`: one column of values from `row` on. */
const down = (column, values, row = 1) =>
  Object.fromEntries(
    values.map((value, at) => [`${column}${row + at}`, value]),
  );
const lists = (...rules) =>
  `<dataValidations>${rules
    .map(
      ([sqref, source]) =>
        `<dataValidation type="list" sqref="${sqref}"><formula1>${escape(source)}</formula1></dataValidation>`,
    )
    .join("")}</dataValidations>`;
const whys = (plan) => plan.notBroughtIn.map((x) => x.why);
const left = (plan, code) => plan.notBroughtIn.filter((x) => x.code === code);
const red =
  '<dxf><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf>';
const below = (sqref, value) =>
  `<conditionalFormatting sqref="${sqref}"><cfRule type="cellIs" operator="lessThan" dxfId="0" priority="1"><formula>${value}</formula></cfRule></conditionalFormatting>`;

const STATUS = ["Status", "Open", "Done", "Late", "Held", "Void"];
const user = {
  name: "Work",
  cells: down("A", ["State", "Open", "Done"]),
  after: lists(["A2:A3", "Names!$A$2:$A$3"]),
};

test("a list's source that covers part of a column leaves it a table", async () => {
  const plan = await read([{ name: "Names", cells: down("A", STATUS) }, user]);
  assert.equal(plan.sheets[0].becomes, "table");
  assert.deepEqual(
    plan.tables.map((t) => [t.sheet, t.rows.count]),
    [
      ["Names", 5],
      ["Work", 2],
    ],
  );
});

test("a list refused as choices leaves its column a table", async () => {
  const names = Array.from({ length: 250 }, (_, i) => `Supplier ${i}`);
  const plan = await read([
    { name: "Names", cells: down("A", ["Supplier", ...names]) },
    { ...user, after: lists(["A2:A3", "Names!$A$2:$A$251"]) },
  ]);
  assert.equal(plan.tables[0].rows.count, 250);
  assert.ok(whys(plan).includes("It has more than 200 choices"));
  assert.deepEqual(plan.lists, []);
});

test("a totals row holds totals and one label, or it is data", async () => {
  const body = down("B", [10, 5], 2);
  const head = { A1: "Item", B1: "Qty", C1: "Amount", ...body };
  const rows = { A2: "Paint", C2: 10, A3: "Brush", C3: 5 };
  const sum = { v: 15, f: "SUM(C2:C3)" };
  const data = await one({
    ...head,
    ...rows,
    A4: "Contingency",
    B4: 7,
    C4: sum,
  });
  assert.equal(data.tables[0].rows.count, 3);
  assert.equal(data.tables[0].totals, null);
  const noted = await one({
    ...head,
    ...rows,
    A4: "Total",
    C4: 15,
    D4: "paid late",
  });
  assert.equal(noted.tables[0].rows.count, 3);
  assert.equal(noted.tables[0].totals, null);
  const totals = await one({ ...head, ...rows, A4: "All", C4: sum });
  assert.equal(totals.tables[0].totals.label, "All");
});

test("the other cells of an Excel totals row are listed", async () => {
  const plan = await one(
    {
      A1: "Item",
      B1: "Note",
      C1: "Amount",
      A2: "Paint",
      C2: 10,
      A3: "Total",
      B3: "paid late",
      C3: { v: 10, f: "SUBTOTAL(109,C2:C2)" },
    },
    {
      tables: [
        '<table name="t" displayName="Costs" ref="A1:C3" headerRowCount="1" totalsRowCount="1"><tableColumns><tableColumn id="1" name="Item" totalsRowLabel="Total"/><tableColumn id="2" name="Note"/><tableColumn id="3" name="Amount" totalsRowFunction="sum"/></tableColumns></table>',
      ],
    },
  );
  assert.equal(plan.tables[0].totals.label, "Total");
  assert.deepEqual(
    left(plan, "totals-row").map((x) => [x.ref, x.what]),
    [["B3", "Cells B3 in the totals row of One"]],
  );
});

test("a title keeps the numbers beside its words", async () => {
  const opening = await one({ A1: "Opening balance", B1: 12000 });
  const [title] = opening.sheets[0].regions;
  assert.equal(title.kind, "title");
  assert.deepEqual(
    title.cells.map((c) => [c.ref, c.value]),
    [["B1", "12000"]],
  );
  const bare = await one({ A1: 5, B1: 7 });
  assert.deepEqual(
    bare.sheets[0].regions[0].cells.map((c) => c.value),
    ["5", "7"],
  );
  const wide = await one(
    Object.fromEntries(
      Array.from({ length: 25 }, (_, i) => [
        `${String.fromCharCode(65 + i)}1`,
        i,
      ]),
    ),
  );
  assert.equal(
    left(wide, "text-cells")[0].what,
    "5 cells beside titles and notes on One",
  );
});

/** The same cells as a row of the import hands them over. */
async function imported(values, column, more) {
  const book = await openWorkbook(
    makeBook([{ name: "One", cells: down("A", ["Value", ...values]) }], more),
  );
  const cells = [];
  await book.readSheet(0, {
    onRows: (rows) => cells.push(...rows.flatMap((row) => row.cells)),
  });
  return cells.slice(1).map((cell) => importValue(cell, column).value);
}

test("text columns take the whole value, not the shown one", async () => {
  const values = [
    [{ v: 1234.5678, s: STYLE.thousands }, "1234.5678"],
    [{ v: (14 * 3600 + 30 * 60 + 45) / 86400, s: STYLE.time }, "14:30:45"],
    [{ v: 1.5 + 7 / 86400, s: STYLE.duration }, "36:00:07"],
    [{ v: 42, s: STYLE.unseen }, "42"],
    [{ v: 0.25, s: STYLE.percent }, "25%"],
    [{ v: 1234.567, s: STYLE.money }, "1234.567 CHF"],
    [{ v: 42, s: STYLE.id }, "000042"],
  ];
  const plan = await one(
    down("A", ["Value", ...values.map(([v]) => v), "a", "b", "c", "d", "e"]),
  );
  const [column] = plan.tables[0].columns;
  assert.equal(column.type, "text");
  assert.deepEqual(
    await imported(
      values.map(([v]) => v),
      column,
    ),
    values.map(([, wanted]) => wanted),
  );
});

/** Every filled cell of `sheets` that the plan neither holds nor lists. */
function lost(plan, sheets) {
  const listed = plan.notBroughtIn.map((x) => `${x.sheet} ${x.what} ${x.ref}`);
  const missing = [];
  const inside = (range, ref) => {
    const [from, to = from] = range.split(":").map((end) => cellAt(end));
    const at = cellAt(ref);
    return (
      at.row >= from.row &&
      at.row <= to.row &&
      at.column >= from.column &&
      at.column <= to.column
    );
  };
  sheets.forEach(({ name, cells }, index) => {
    const sheet = plan.sheets[index];
    for (const [ref, given] of Object.entries(cells)) {
      const value = String(typeof given === "object" ? given.v : given);
      const { row, column } = cellAt(ref);
      const texts = sheet.regions.filter((r) => r.text !== undefined);
      const inText = texts.some(
        (r) =>
          inside(r.range, ref) &&
          (r.text.includes(value) || r.cells?.some((c) => c.ref === ref)),
      );
      const inTable = [...plan.tables, ...plan.summaries].some((table) => {
        if (table.sheetIndex !== index) return false;
        const own = table.columns.find((c) => c.column === column);
        const [from] = table.range.split(":").map((end) => cellAt(end));
        if (table.totals?.row === row)
          return (
            table.totals.label === value ||
            // Typed words are no total: only the label may hold them.
            (typeof given !== "string" &&
              table.totals.columns.some((t) => t.key === own?.key))
          );
        if (table.headerRow === row) return own?.label === value;
        if (table.rows === undefined) return own && row >= from.row;
        return own && row >= table.rows.first && row <= table.rows.last;
      });
      const inList = plan.lists.some(
        (list) =>
          list.sheet === name &&
          inside(list.range, ref) &&
          list.values.includes(value),
      );
      const said = listed.some(
        (line) =>
          line.startsWith(`${name} `) && new RegExp(`\\b${ref}\\b`).test(line),
      );
      const cutOff =
        column >= 200 &&
        plan.notBroughtIn.some((x) => x.sheet === name && x.code === "columns");
      if (!inText && !inTable && !inList && !said && !cutOff)
        missing.push(`${name}!${ref}`);
    }
  });
  return missing;
}

const costs = (totals) => ({
  cells: {
    A1: "Item",
    B1: "Qty",
    C1: "Amount",
    A2: "Paint",
    B2: 1,
    C2: 10,
    ...totals,
    C3: { v: 10, f: "SUBTOTAL(109,C2:C2)" },
  },
  tables: [
    '<table name="t" displayName="Costs" ref="A1:C3" headerRowCount="1" totalsRowCount="1"><tableColumns><tableColumn id="1" name="Item"/><tableColumn id="2" name="Qty" totalsRowFunction="sum"/><tableColumn id="3" name="Amount" totalsRowFunction="sum"/></tableColumns></table>',
  ],
});
const typedTotal = costs({ A3: "Total", B3: "see note" });

/** Added-up figures 205 columns wide. */
const wide = {
  cells: Object.fromEntries(
    Array.from({ length: 205 }, (_, at) => {
      const letter = columnLetters(at);
      const figure = { v: 3, f: 'SUMIFS(Other!A1:A3,Other!B1:B3,"x")' };
      return [
        [`${letter}1`, `H${at}`],
        [`${letter}2`, at ? figure : "North"],
        [`${letter}3`, at ? figure : "South"],
      ];
    }).flat(),
  ),
};

/** Titles over a table, and a column beside it that starts higher and joins late. */
const side = {
  cells: {
    ...down("A", ["One", "Two", "Three", "Four", "Five", "Name"]),
    B6: "Count",
    ...down(
      "A",
      Array.from({ length: 24 }, (_, i) => `Item ${i}`),
      7,
    ),
    ...down(
      "B",
      Array.from({ length: 24 }, (_, i) => i),
      7,
    ),
    ...down(
      "D",
      Array.from({ length: 19 }, (_, i) => (i === 2 ? "Extra" : i + 100)),
      4,
    ),
    C22: 1,
  },
};

test("typed words under a total of an Excel table are kept", async () => {
  const plan = await one(typedTotal.cells, { tables: typedTotal.tables });
  const [table] = plan.tables;
  assert.equal(table.totals.label, "Total");
  assert.deepEqual(
    table.totals.columns.map((total) => total.saved),
    [10],
  );
  assert.deepEqual(
    left(plan, "totals-row").map((x) => x.ref),
    ["B3"],
  );
  const bare = costs({ B3: "see note" });
  const labelled = await one(bare.cells, { tables: bare.tables });
  assert.equal(labelled.tables[0].totals.label, "see note");
});

test("an added-up block says which columns it leaves out", async () => {
  const plan = await one(wide.cells);
  assert.equal(plan.summaries.length, 1);
  assert.deepEqual(
    left(plan, "columns").map((x) => x.what),
    ["5 columns of One!A1:GW3"],
  );
});

test("cells above the first row of a block that joins are headings and notes", async () => {
  const plan = await one(side.cells);
  const [table] = plan.tables;
  assert.equal(table.rows.first, 6);
  assert.equal(
    table.columns.find((column) => column.letter === "D").label,
    "Extra",
  );
  const beside = plan.sheets[0].regions.flatMap((r) => r.cells ?? []);
  assert.deepEqual(
    beside.map((cell) => [cell.ref, cell.value]),
    [
      ["D4", "100"],
      ["D5", "101"],
    ],
  );
  assert.deepEqual(lost(plan, [{ name: "One", ...side }]), []);
});

test("a time of day keeps the days behind it", async () => {
  const values = [45000.5, 1.5, 0.5].map((v) => ({ v, s: STYLE.time }));
  const plan = await one(down("A", ["Value", ...values]));
  assert.deepEqual(await imported(values, plan.tables[0].columns[0]), [
    "2023-03-15 12:00:00",
    "36:00:00",
    "12:00:00",
  ]);
});

test("a time over a year and more is a day, one under it hours", async () => {
  const values = [366.5, 367.5].map((v) => ({ v, s: STYLE.time }));
  const cells = down("A", ["Value", ...values]);
  for (const [date1904, day] of [
    [false, "1901-01-01"],
    [true, "1905-01-02"],
  ]) {
    const plan = await read([{ name: "One", cells }], { date1904 });
    const column = plan.tables[0].columns[0];
    assert.deepEqual(await imported(values, column, { date1904 }), [
      "8796:00:00",
      `${day} 12:00:00`,
    ]);
  }
});

/** A formula as a library saves it that does not calculate. */
const unsaved = (f) => ({ f });
const said = (plan) =>
  left(plan, "unsaved-formulas").map((x) => [x.sheet, x.ref, x.what]);
const entry = (sheet, ref, count) => [
  sheet,
  ref,
  `${count} formulas saved without a result on ${sheet}, the first at ${ref}`,
];

test('unsaved formulas outside the tables are said, a saved "" is not', async () => {
  const plan = await read([
    { name: "Calc", cells: { A1: unsaved("1+1"), A2: unsaved("2+2") } },
    {
      name: "Data",
      cells: {
        A1: "Item",
        B1: "Qty",
        A2: "Paint",
        B2: 1,
        C2: unsaved("B2*2"),
        A3: "Brush",
        B3: 2,
        C3: unsaved("B3*2"),
      },
    },
    // A saved "" is a result.
    { name: "Quiet", cells: { A1: { v: "", f: 'IF(1,"","")' } } },
  ]);
  assert.deepEqual(said(plan), [
    entry("Calc", "A1", 2),
    entry("Data", "C2", 2),
  ]);
});

const inTable = async (cells, more) =>
  said(await read([{ name: "One", cells, ...more }]));
/** A named row for every value, so each stays a row of the table. */
const qty = (values) => ({
  A1: "Qty",
  ...down("A", values, 2),
  B1: "Name",
  ...down(
    "B",
    values.map((_, at) => `Row ${at}`),
    2,
  ),
});
const times = (length) => Array.from({ length }, () => unsaved("1+1"));

test("an unsaved formula in a column of formulas is said", async () => {
  const sums = Array.from({ length: 10 }, (_, at) => ({ v: at, f: "1+1" }));
  const plan = await read([
    { name: "One", cells: qty([...sums, ...times(2)]) },
  ]);
  assert.ok(plan.tables[0].columns[0].formula);
  assert.deepEqual(said(plan), [entry("One", "A12", 2)]);
});

test("an unsaved formula in a typed column is said", async () => {
  const typed = Array.from({ length: 10 }, (_, at) => at);
  const plan = await read([
    { name: "One", cells: qty([...typed, ...times(1)]) },
  ]);
  assert.equal(plan.tables[0].columns[0].formula, null);
  assert.deepEqual(said(plan), [entry("One", "A12", 1)]);
});

test("a column of nothing but unsaved formulas is said", async () => {
  const cells = {
    ...down("A", ["Item", "Paint", "Brush", "Tape"]),
    B1: "Total",
    ...down("B", times(3), 2),
  };
  assert.deepEqual(await inTable(cells), [entry("One", "B2", 3)]);
});

test("unsaved totals cells are said", async () => {
  const rows = { A1: "Item", B1: "Qty", A2: "Paint", B2: 1 };
  assert.deepEqual(
    await inTable({ ...rows, A3: "Total", B3: unsaved("SUM(B2:B2)") }),
    [entry("One", "B3", 1)],
  );
  // An Excel table, with a heading and a row of nothing else.
  const tables = [
    '<table name="t" displayName="Costs" ref="A1:B4" headerRowCount="1" totalsRowCount="1"><tableColumns><tableColumn id="1" name="Item"/><tableColumn id="2" name="Qty" totalsRowFunction="sum"/></tableColumns></table>',
  ];
  const cells = {
    A1: unsaved("1+1"),
    B1: "Qty",
    A2: "Paint",
    B2: 1,
    A3: unsaved("1+1"),
    A4: "Total",
    B4: unsaved("SUBTOTAL(109,B2:B3)"),
  };
  assert.deepEqual(await inTable(cells, { tables }), [entry("One", "A1", 3)]);
});

test("unsaved formulas past the saved values kept are all counted", async () => {
  const many = COLUMN_THRESHOLDS.savedPerColumn + 500;
  assert.deepEqual(await inTable(qty([1, ...times(many)])), [
    entry("One", "A3", many),
  ]);
});

test("words beside a table are not its title", async () => {
  const plan = await one({
    ...side.cells,
    ...down("A", ["One", "Two", "Three", "Four", "Five"]),
    ...down(
      "D",
      Array.from({ length: 19 }, (_, i) => `side${i + 1}`),
      4,
    ),
    ...down("H", ["Name", "Ada", "Bea"]),
  });
  const [table] = plan.tables;
  assert.equal(plan.tables.length, 2);
  assert.equal(table.title, "Five");
  assert.doesNotMatch(table.about, /side/);
  const words = plan.sheets[0].regions.map((region) => region.text);
  assert.ok(words.includes("side1") && words.includes("side2"));
});

const plan4 = { ...down("A", ["Paint", "Brush"], 4), B4: 1, C4: 2, B5: 3 };
/** A table of two columns: in one column a title would be taken as the header. */
const names = (column, row = 3) => ({
  ...down(column, ["Name", "Ada", "Bea"], row),
  ...down(String.fromCharCode(column.charCodeAt(0) + 1), ["Age", 3, 4], row),
});
const described = async (cells) =>
  (await one(cells)).tables.map((table) => [table.title, table.about]);

test("a title over an empty corner, or indented, keeps its place", async () => {
  const body = { ...plan4, C5: 4, B3: "Plan", C3: "Actual", ...names("E") };
  for (const cells of [
    { A2: "Costs 2026", ...body },
    { B2: "Costs 2026", A3: "Item", ...body },
  ])
    assert.deepEqual(await described(cells), [
      ["Costs 2026", "Costs 2026."],
      ["One", ""],
    ]);
});

test("tables side by side each keep their own title", async () => {
  const titles = async (cells) =>
    (await described(cells)).map(([, about]) => about);
  // In the tables' own blocks, and set off by an empty row.
  for (const top of [2, 1]) {
    const cells = {
      [`A${top}`]: "Left title",
      [`E${top}`]: "Right title",
      ...names("A"),
      ...names("E"),
    };
    assert.deepEqual(await titles(cells), ["Left title.", "Right title."]);
  }
  const left = { ...names("A"), ...names("E") };
  for (const top of [2, 1]) {
    const found = await described({ [`A${top}`]: "Left title", ...left });
    // Named after the sheet, and numbered when the left one is too.
    assert.deepEqual(found[1], [top === 2 ? "One" : "One 2", ""]);
    assert.equal(found[0][1], "Left title.");
  }
  // The right one starts higher, so it is read first.
  const higher = { A1: "Left title", ...names("A"), ...names("E", 2) };
  assert.deepEqual(
    (await one(higher)).tables.map((table) => [table.range, table.about]),
    [
      ["E2:F4", ""],
      ["A3:B5", "Left title."],
    ],
  );
});

/** The line stays listed, and no table takes it. */
async function listedOnly(cells, text) {
  const plan = await one(cells);
  assert.deepEqual(
    plan.tables.map((table) => table.about),
    ["", ""],
  );
  assert.ok(plan.sheets[0].regions.some((region) => region.text === text));
}

test("a line between two tables' columns describes neither", async () => {
  await listedOnly(
    { D1: "All costs", ...names("A"), ...names("E") },
    "All costs",
  );
});

test("a line short of the right table's columns describes neither", async () => {
  await listedOnly(
    { D2: "Right title", ...names("A"), ...names("F") },
    "Right title",
  );
});

test("words beside a table's rows do not describe it", async () => {
  const plan = await one({ A2: "Beside the table", ...names("C", 1) });
  assert.equal(plan.tables[0].about, "");
});

test("words right of a table's header do not describe it", async () => {
  const plan = await one({ C1: "Beside the table", ...names("A") });
  assert.equal(plan.tables[0].about, "");
  assert.ok(
    plan.sheets[0].regions.some((region) => region.text === "Beside the table"),
  );
});

test("a long label of a totals row is counted", async () => {
  const label = "Total ".repeat(40);
  const rows = {
    A1: "Item",
    B1: "Qty",
    A2: "Paint",
    B2: 1,
    A3: "Brush",
    B3: 2,
  };
  const found = await one({
    ...rows,
    A4: label,
    B4: { v: 3, f: "SUM(B2:B3)" },
  });
  const bare = costs({ A3: label });
  const declared = await one(bare.cells, { tables: bare.tables });
  // A totals row one empty row below its table.
  const below = await one({
    ...rows,
    A5: label,
    B5: { v: 3, f: "SUM(B2:B3)" },
  });
  for (const plan of [found, declared, below]) {
    assert.ok(plan.tables[0].totals.label.length <= 200);
    assert.deepEqual(
      left(plan, "long-text").map((x) => x.what),
      ["1 headings, titles, notes or total labels on One"],
    );
  }
});

test("a list says how many repeated rows fell together", async () => {
  const names = down("A", ["Status", "Open", "Done", "Open"]);
  const plan = await read([
    { name: "Names", cells: names },
    { ...user, after: lists(["A2:A3", "Names!$A$2:$A$4"]) },
  ]);
  assert.equal(plan.sheets[0].becomes, "choices");
  assert.deepEqual(
    left(plan, "list-repeats").map((x) => x.what),
    ["1 repeated rows in the list Names!A2:A4"],
  );
});

test("a filled cell that no part accounts for is said", async () => {
  // A second heading row of an Excel table has no place: its names come from the table.
  const plan = await analyseWorkbook(
    makeBook([
      {
        name: "One",
        cells: {
          A1: "Item",
          B1: "Amount",
          A2: "what",
          B2: "francs",
          A3: "Paint",
          B3: 10,
        },
        tables: [
          '<table name="t" displayName="Costs" ref="A1:B3" headerRowCount="2"><tableColumns><tableColumn id="1" name="Item"/><tableColumn id="2" name="Amount"/></tableColumns></table>',
        ],
      },
    ]),
  );
  assert.deepEqual(
    left(plan, "cells").map((x) => [x.ref, x.what]),
    [["A2", "2 filled cells on One, the first at A2"]],
  );
});

test("every filled cell of an awkward workbook is in the plan or listed", async () => {
  const sheets = [
    { name: "Names", cells: down("A", STATUS) },
    user,
    {
      name: "Costs",
      cells: {
        A1: "Opening balance",
        B1: 12000,
        A3: "Item",
        B3: "Qty",
        C3: "Amount",
        A4: "Paint",
        B4: 1,
        C4: 10,
        A5: "Brush",
        B5: 2,
        C5: 5,
        A6: "Contingency",
        B6: 7,
        C6: { v: 15, f: "SUM(C4:C5)" },
        A8: 5,
        B8: 7,
      },
    },
    {
      name: "Paid",
      cells: {
        A1: "Item",
        B1: "Amount",
        A2: "Paint",
        B2: 10,
        A3: "Total",
        B3: 10,
        C3: "paid late",
      },
    },
    { name: "Typed", ...typedTotal },
    { name: "Wide", ...wide },
    { name: "Side", ...side },
    { name: "Picks", cells: down("A", ["Colour", "Red", "Blue"]) },
    {
      name: "Form",
      cells: down("A", ["Pick", "Red"]),
      after: lists(["A2", "Picks!$A$2:$A$3"]),
    },
  ];
  assert.deepEqual(lost(await read(sheets), sheets), []);
});

test("a sheet that fails midway fails the whole plan", async () => {
  const plan = await analyseWorkbook(
    makeBook([
      { name: "Small", cells: { A1: "Name", A2: "Ada" } },
      {
        name: "Big",
        cells: down(
          "A",
          Array.from({ length: 3000 }, (_, i) => i),
        ),
      },
    ]),
    { limits: { maxCells: 2000 } },
  );
  assert.equal(typeof plan.error, "string");
  assert.deepEqual(plan.sheets, []);
  assert.deepEqual(plan.tables, []);
});

test("a later read of a sheet that fails fails the whole plan", async () => {
  const book = makeBook([{ name: "Names", cells: down("A", STATUS) }, user]);
  // Each sheet is read once for its facts, a list's sheet once for its values,
  // and every sheet once for its regions.
  for (const [sheet, time] of [
    [0, 2],
    [0, 3],
    [1, 2],
  ]) {
    let reads = 0;
    const open = async (bytes, limits) => {
      const found = await openWorkbook(bytes, limits);
      return {
        ...found,
        async readSheet(index, options) {
          const result = await found.readSheet(index, options);
          if (index !== sheet) return result;
          reads += 1;
          return reads === time ? { error: "Broken here." } : result;
        },
      };
    };
    const plan = await analyseWorkbook(book, { open });
    assert.equal(plan.error, "Broken here.", `sheet ${sheet}, read ${time}`);
    assert.deepEqual(plan.tables, []);
  }
});

test("the 1904 dates", async () => {
  const plan = await read(
    [
      {
        name: "One",
        cells: down("A", ["Due", { v: 44561, s: STYLE.date }]),
        after: below("A2", 44561),
      },
    ],
    { date1904: true, dxfs: red },
  );
  const [table] = plan.tables;
  assert.equal(table.columns[0].type, "date");
  assert.equal(table.colours[0].rule.value, "2026-01-01");
});

test("a comparison of a date with a time of day is listed", async () => {
  const plan = await read(
    [
      {
        name: "One",
        cells: down("A", ["Due", { v: 45000, s: STYLE.date }]),
        after: below("A2", 45000.5),
      },
    ],
    { dxfs: red },
  );
  assert.deepEqual(plan.tables[0].colours, []);
  assert.deepEqual(whys(plan), [
    "It compares a date with something that is not a day",
  ]);
});

test("hidden rows are counted and listed", async () => {
  const plan = await one(down("A", ["Name", "Ada", "Grace"]), { hidden: [2] });
  assert.equal(plan.tables[0].rows.hidden, 1);
  assert.deepEqual(
    left(plan, "hidden-rows").map((x) => x.what),
    ["1 hidden rows in One"],
  );
});

test("two blocks that turn out to be one count all their rows", async () => {
  const numbers = (length) => Array.from({ length }, (_, i) => i);
  const plan = await one(
    {
      ...down("A", ["A", ...numbers(24)], 6),
      ...down("C", ["C", ...numbers(29)]),
      A31: 1,
      B31: 2,
      C31: 3,
    },
    { hidden: [2] },
  );
  const [table] = plan.tables;
  assert.equal(table.rows.count, table.rows.last - table.rows.first + 1);
  assert.equal(table.rows.hidden, 1);
});

test("merged cells are listed", async () => {
  const plan = await one(down("A", ["Name", "Ada", "Grace"]), {
    after: '<mergeCells><mergeCell ref="A2:A3"/></mergeCells>',
  });
  assert.deepEqual(
    left(plan, "merged").map((x) => x.ref),
    ["A2:A3"],
  );
});

test("error cells are named as not fitting", async () => {
  const plan = await one(
    down("A", ["Cost", 1, 2, 3, 4, 5, { v: "#DIV/0!", t: "e" }]),
  );
  const [column] = plan.tables[0].columns;
  assert.equal(column.type, "number");
  assert.deepEqual(column.unfit, {
    count: 1,
    cells: [{ ref: "A7", value: "#DIV/0!" }],
  });
});

test("a pivot table over a block makes it added up", async () => {
  const plan = await one(down("A", ["Kind", "a", "b"]), {
    pivots: [
      '<pivotTableDefinition name="P"><location ref="A1:A3"/></pivotTableDefinition>',
    ],
  });
  assert.deepEqual(plan.tables, []);
  assert.equal(plan.sheets[0].becomes, "added-up");
  assert.equal(left(plan, "pivot").length, 1);
});

test("a list over 200 values is refused, case doubles or not", async () => {
  const pairs = Array.from({ length: 101 }, (_, i) => [`x${i}`, `X${i}`]);
  const more = Array.from({ length: 150 }, (_, i) => `y${i}`);
  const values = [...pairs.flat(), ...more];
  const plan = await read([
    { name: "Names", cells: down("A", values) },
    { ...user, after: lists(["A2:A3", `Names!$A$1:$A$${values.length}`]) },
  ]);
  assert.ok(whys(plan).includes("It has more than 200 choices"));
  assert.deepEqual(plan.lists, []);
});

test("a drop-down that is not used is listed", async () => {
  const state = down("A", ["State", "a", "b", "c", "d", "e"]);
  const short = await one(state, { after: lists(["A2", '"a,b"']) });
  assert.ok(
    whys(short).includes(
      "Its drop-down list covers less than half of the rows, so the column is not a choice",
    ),
  );
  const two = await one(state, {
    after: lists(["A2:A4", '"a,b,c"'], ["A5:A6", '"d,e"']),
  });
  const [column] = two.tables[0].columns;
  assert.equal(column.type, "choice");
  assert.equal(column.unfit.count, 2);
  assert.ok(
    whys(two).includes(
      "It has several drop-down lists; its choices are those of one of them",
    ),
  );
});

test("a zero mixes no units, and real mixing is said plainly", async () => {
  const percent = (v) => ({ v, s: STYLE.percent });
  const zero = await one(down("A", ["Share", 0, percent(0.25)]));
  assert.equal(zero.tables[0].columns[0].unit, "%");
  assert.equal(zero.tables[0].columns[0].scale, 100);
  const mixed = await one(down("A", ["Share", 2, percent(0.25)]));
  assert.equal(mixed.tables[0].columns[0].scale, 1);
  assert.match(left(mixed, "mixed-percent")[0].why, /100 times smaller/);
});

test("what is cut is counted", async () => {
  const many = await one(down("A", ["Name", "Ada"]), {
    after:
      lists(...Array.from({ length: 25 }, () => ["A2", '"Ada"'])) +
      Array.from({ length: 1002 }, () => below("C1", 1)).join(""),
  });
  assert.equal(
    left(many, "drop-down")[0].what,
    "More than 20 drop-down lists over 1 columns of One",
  );
  assert.ok(
    left(many, "colour-rule").some((x) => x.what === "2 colour rules of One"),
  );
  const notes = {};
  for (let i = 0; i < 1003; i += 1) notes[`A${i * 2 + 1}`] = "A note of words";
  const noted = await read(
    Array.from({ length: 6 }, (_, at) => ({
      name: `S${at}`,
      cells: Object.fromEntries(Object.entries(notes).slice(0, 180)),
    })),
  );
  assert.equal(noted.notes.length, 1000);
  assert.deepEqual(
    noted.notBroughtIn
      .filter((x) => x.code === "notes" || x.code === "parts")
      .map((x) => x.what),
    // The first line of each of the six sheets is its title, not a note.
    ["74 further notes", "80 further titles, notes and blocks"],
  );
});

test("blocks past the limit are not read, and are counted", async () => {
  const spread = {};
  for (let i = 0; i < 250; i += 1) {
    spread[`A${i * 3 + 1}`] = "Name";
    spread[`A${i * 3 + 2}`] = i;
  }
  const plan = await one(spread);
  assert.deepEqual(
    left(plan, "blocks").map((x) => x.what),
    ["50 further blocks on One"],
  );
  assert.equal(plan.summaries.length + plan.tables.length, 20, "twenty tables");
});
