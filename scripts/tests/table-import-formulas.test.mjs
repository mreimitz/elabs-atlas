/**
 * DG-592: Excel formulas made into Atlas columns. Each rule has a case that must be followed and
 * one that must not. The numbers written into the books are worked out by hand as Excel does it,
 * and `followed` holds Atlas's own result against them.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { analyseWorkbook } from "../../src/spec/table-import/index.mjs";
import { compareWorkbook } from "../../src/spec/table-import/compare.mjs";
import {
  NotTranslated,
  parseExcelFormula,
} from "../../src/spec/table-import/excel-formula.mjs";
import { translatePlan } from "../../src/spec/table-import/formulas.mjs";
import { validateTable } from "../../src/spec/table-source.mjs";
import { pointedAt, tablesTogether } from "../../src/spec/table-workbook.mjs";
import { cellName } from "../../src/spec/xlsx/ranges.mjs";
import { FIXTURE } from "./helpers/budget-2027-fixture.mjs";
import { makeBook, STYLE } from "./helpers/table-import-book.mjs";

const budget = await analyseWorkbook(new Uint8Array(readFileSync(FIXTURE)), {
  fileName: "budget-2027.xlsx",
});

/** Every table is valid once its connections point at documents, and goes in together as it is. */
function assertSound({ tables, problems }) {
  assert.deepEqual(problems, []);
  const given = tables.map(({ key, definition }) => ({
    key,
    yaml: JSON.stringify(definition),
  }));
  const together = tablesTogether(given);
  assert.deepEqual(together.changed, []);
  const ids = new Map(
    tables.map(({ key }, i) => [
      key,
      `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`,
    ]),
  );
  for (const { yaml } of given)
    assert.deepEqual(validateTable(JSON.parse(pointedAt(yaml, ids))), []);
}

const grid = (rows) =>
  Object.fromEntries(
    rows.flatMap((row, r) =>
      row.flatMap((value, c) =>
        value === null || value === undefined ? [] : [[cellName(r, c), value]],
      ),
    ),
  );
const f = (formula, v, more = {}) => ({ f: formula, v, ...more });
const crewTable = (name, ref, columns) =>
  `<table name="${name}" displayName="${name}" ref="${ref}" headerRowCount="1"><tableColumns>${columns
    .map((column, i) => `<tableColumn id="${i + 1}" name="${column}"/>`)
    .join("")}</tableColumns></table>`;

async function run(sheets, book = {}, options = {}) {
  const file = makeBook(sheets, book);
  const plan = await analyseWorkbook(file);
  assert.equal(plan.error, null);
  const made = translatePlan(plan, options);
  assertSound(made);
  return { file, plan, made };
}
const entryOf = (made, label) =>
  made.entries.find(
    (entry) =>
      ["column", "summary"].includes(entry.kind) &&
      entry.column === label.toLowerCase().replaceAll(" ", "_"),
  );

/** The column is followed and gives what Excel gives in every row. */
async function followed(sheets, label, book) {
  const { file, plan, made } = await run(sheets, book);
  const entry = entryOf(made, label);
  assert.equal(entry?.ok, true, entry?.words ?? `${label} is not there`);
  const compared = await compareWorkbook(file, plan, made);
  assert.ok(compared.calculated.compared + compared.shown.compared > 0);
  assert.deepEqual(
    [
      ...compared.causes.flatMap((c) => c.places),
      ...compared.unexplained.places,
    ],
    [],
  );
  return { entry, made };
}
/** The column keeps its saved values, with the reason. */
async function kept(sheets, label, reason, book) {
  const { made } = await run(sheets, book);
  const entry = entryOf(made, label);
  assert.equal(entry?.ok, false, entry?.words ?? `${label} is not there`);
  assert.match(entry.reason, reason);
  assert.match(entry.words, /^Kept as /);
  assert.equal(entry.becomes, null);
  return { entry, made };
}

const day = (v) => ({ v, s: STYLE.date });
const part = (v) => ({ v, s: STYLE.percent });
/** Three rows with a name, two numbers, a word, a day, a share, and `formula` in column G. */
const sheet = (formula, values, style) => [
  {
    name: "S",
    cells: grid([
      ["Item", "Count", "Each", "Word", "Start", "Share", "Result"],
      ...[
        ["Lamp", 2, 10, "red", day(46023), part(0.25)],
        ["Desk", 3, 5.5, "Blue", day(46054), part(0.5)],
        ["Rug", 4, 8, "green", day(46082), part(0.1)],
      ].map((row, i) => {
        const text = formula.replaceAll("#", String(i + 2));
        const value = values[i];
        return [
          ...row,
          value?.error
            ? f(text, value.error, { t: "e" })
            : f(text, value, style ? { s: style } : {}),
        ];
      }),
    ]),
  },
];

test("budget-2027.xlsx: what every formula becomes, word for word", () => {
  const made = translatePlan(budget);
  assertSound(made);
  assert.deepEqual(
    made.entries.map(({ sheet: on, ref, ok, words }) => [
      `${on}!${ref}`,
      ok,
      words,
    ]),
    [
      [
        "Projects!E5",
        true,
        "Ordered: Price added up from Orders, for each project; Project becomes a connection",
      ],
      ["Projects!F5", true, "Left = Budget − Ordered"],
      ["Projects!D9", true, "Sum at the bottom of Budget, Ordered and Left"],
      [
        "Orders!E2",
        true,
        "Day rate shown from Suppliers; Supplier becomes a connection",
      ],
      ["Orders!F2", true, 'Price = if(blank(Days), "", Days × Day rate)'],
      [
        "Orders!E7",
        false,
        "Reads another file. Atlas takes Day rate from Suppliers like in every other row",
      ],
      [
        "Summary!B2",
        true,
        "Already in Projects: Price added up from Orders, for each project",
      ],
      [
        "Summary!C2",
        true,
        "Not brought in: the share of each row in all Ordered",
      ],
      [
        "Summary!B7",
        false,
        "Kept as a value: a cell address built from text cannot be followed",
      ],
    ],
  );
  assert.deepEqual(
    made.connections.map(({ words }) => words),
    [
      "Project in Orders becomes a connection to Projects",
      "Supplier in Orders becomes a connection to Suppliers",
    ],
  );
  const price = made.entries.find((entry) => entry.ref === "F2");
  assert.equal(price.newRows, 1, "F8 held no formula");
  assert.equal(price.formula, '=IF(D2="","",D2*E2)');
  assert.deepEqual(
    translatePlan(budget),
    made,
    "the same file, the same answer",
  );
  assert.equal(budget.tables[0].columns[4].formula.translation, null);
});

test("a table that is switched off: what points there keeps its values and says so", () => {
  const suppliers = budget.tables.find((table) => table.title === "Suppliers");
  const made = translatePlan(budget, { leave: [suppliers.key] });
  assertSound(made);
  assert.equal(made.tables.length, 3);
  assert.equal(made.connections.length, 1);
  const rate = made.entries.find((entry) => entry.ref === "E2");
  assert.equal(rate.ok, false);
  assert.match(rate.words, /Suppliers is switched off/);
  const orders = made.tables.find((t) => t.definition.title === "Orders");
  assert.deepEqual(
    orders.definition.columns
      .filter((c) => ["supplier", "day_rate"].includes(c.key))
      .map((c) => c.type),
    ["text", "number"],
  );
  // The price still follows: it reads the kept rates.
  assert.equal(made.entries.find((e) => e.ref === "F2").ok, true);
});

test("the parser reads sheets, signs, ranges and brackets, and never text in quotes", () => {
  const quoted = parseExcelFormula("'It''s, a (sheet)'!$B$2+1");
  assert.equal(quoted.left.sheet, "It's, a (sheet)");
  assert.deepEqual([quoted.left.top, quoted.left.left], [1, 1]);
  assert.deepEqual(parseExcelFormula('"A1+Sheet!B2"'), {
    type: "text",
    value: "A1+Sheet!B2",
  });
  const whole = parseExcelFormula("SUM(B:D)");
  assert.deepEqual([whole.args[0].left, whole.args[0].right], [1, 3]);
  const bracket = parseExcelFormula("Crew[[#This Row],[Day Rate]]*[@Days]");
  assert.equal(bracket.left.part, "this row");
  assert.deepEqual(bracket.left.names, ["Day Rate"]);
  assert.deepEqual(bracket.right.names, ["Days"]);
  assert.equal(bracket.right.table, null);
  // Excel reads -2^2 as (-2)^2.
  assert.equal(parseExcelFormula("-2^2").op, "^");
});

test("a formula of the own row becomes a formula, with Excel's values", async () => {
  const cases = [
    ["B#*C#", [20, 16.5, 32]],
    ["$B#+C#-1", [11, 7.5, 11]],
    ["-B#^2", [4, 9, 16]],
    ["2^B#^2", [16, 64, 256]],
    ["10-(B#-C#)", [18, 12.5, 14]],
    ["B#/(C#/2)", [0.4, 3 / 2.75, 1]],
    ['IF(B#>2,"many","few")', ["few", "many", "many"]],
    ['A#&" & B2"', ["Lamp & B2", "Desk & B2", "Rug & B2"]],
    ["ROUND(C#/B#,1)", [5, 1.8, 2]],
    ["SUM(B#:C#)", [12, 8.5, 12]],
    ["IFERROR(1/(B#-2),0)", [0, 1, 0.5]],
    ["B#*100%", [2, 3, 4]],
    ["_xlfn.CONCAT(A#,D#)", ["Lampred", "DeskBlue", "Ruggreen"]],
    ['IF(D#="blue",1,0)', [0, 1, 0]],
  ];
  for (const [formula, values] of cases) {
    const { entry } = await followed(sheet(formula, values), "Result");
    assert.equal(entry.becomes, "formula", formula);
  }
});

test("what is not of the own row, or not in Atlas, keeps its values", async () => {
  const cases = [
    ["$B$2*C#", /same row/],
    // Copied down without the signs, every cell reads another distance away: no rule for all.
    ["B2*C#", /differ from row to row/],
    ["B#*$K$1", /single cell S!K1/],
    ["OFFSET(B#,0,1)", /./],
    ["NOSUCHTHING(B#)", /no function NOSUCHTHING/],
    ["B#*[1]Other!$B$2", /another file/i],
    ["B#*Rate", /name “Rate”/],
    ["Nowhere!B#", /sheet “Nowhere”/],
  ];
  for (const [formula, reason] of cases)
    await kept(sheet(formula, [1, 2, 3]), "Result", reason);
});

test("a percentage is held a hundred times larger, on both sides", async () => {
  await followed(sheet("B#*F#", [0.5, 1.5, 0.4]), "Result");
  await followed(sheet("F#*2", [0.5, 1, 0.2], STYLE.percent), "Result");
  await followed(sheet("B#/C#", [0.2, 3 / 5.5, 0.5], STYLE.percent), "Result");
  await followed(
    sheet("IF(B#>2,F#,0.05)", [0.05, 0.5, 0.1], STYLE.percent),
    "Result",
  );
  await followed(sheet("SUM(F#,F#)", [0.5, 1, 0.2], STYLE.percent), "Result");
  await kept(sheet("SUM(B#,F#)", [2.25, 3.5, 4.1]), "Result", /mixes percent/);
});

test("days: a shifted day is a day, and a file counting from 1904 is followed only where it cannot show", async () => {
  await followed(sheet("E#+30", [46053, 46084, 46112], STYLE.date), "Result");
  await followed(sheet("YEAR(E#)", [2026, 2026, 2026]), "Result");
  const from1904 = { date1904: true };
  await followed(
    sheet("E#+30", [46053, 46084, 46112], STYLE.date),
    "Result",
    from1904,
  );
  await kept(sheet("E#*1", [46023, 46054, 46082]), "Result", /1904/, from1904);
  // Counted from 1900 the same number is the same in Atlas.
  await followed(sheet("E#*1", [46023, 46054, 46082]), "Result");
});

test("column names in brackets, of the own Excel table", async () => {
  const labels = ["Person", "Days", "Day Rate", "Cost"];
  const book = (formulas) => [
    {
      name: "Crew list",
      cells: grid([
        labels,
        ["Ada", 2, 100, f(formulas, 200)],
        ["Ben", 3, 50, f(formulas, 150)],
      ]),
      tables: [crewTable("Crew", "A1:D3", labels)],
    },
  ];
  await followed(book("[@Days]*[@[Day Rate]]"), "Cost");
  await followed(
    book("Crew[[#This Row],[Days]]*Crew[[#This Row],[Day Rate]]"),
    "Cost",
  );
  await kept(book("Other[@Days]*2"), "Cost", /“Other”/);
  await kept(book("[@Nothing]*2"), "Cost", /“Nothing”/);
});

const RATES = (rows, more = {}) => ({
  name: "Rate list",
  cells: grid([["Role", "Rate", "Code"], ...rows]),
  ...more,
});
const rates = [
  ["Painter", 60, "P1"],
  ["Plumber", 80, "P2"],
  ["Roofer", 90, "R1"],
];
const jobs = (formula, values, style) => ({
  name: "Jobs",
  cells: grid([
    ["Job", "Role", "Code", "Fee"],
    ...[
      ["Wall", "Painter", "P1"],
      ["Sink", "Plumber", "P2"],
      ["Roof", "Roofer", "R1"],
      ["Tap", "Plumber", "P2"],
    ].map((row, i) => [
      ...row,
      f(
        formula.replaceAll("#", String(i + 2)),
        values[i],
        style ? { s: style } : {},
      ),
    ]),
  ]),
});
const fees = [60, 80, 90, 80];

test("an exact search by name shows the value from the other table", async () => {
  for (const formula of [
    "_xlfn.XLOOKUP(B#,'Rate list'!A:A,'Rate list'!B:B)",
    "XLOOKUP(B#,'Rate list'!$A$2:$A$4,'Rate list'!$B$2:$B$4,\"\")",
    "VLOOKUP(B#,'Rate list'!$A$2:$C$4,2,FALSE)",
    "VLOOKUP(B#,'Rate list'!A:C,2,0)",
    "INDEX('Rate list'!B:B,MATCH(B#,'Rate list'!A:A,0))",
    "IFNA(VLOOKUP(B#,'Rate list'!A:C,2,FALSE),\"\")",
    'IF(B#="","",VLOOKUP(B#,\'Rate list\'!A:C,2,FALSE))',
  ]) {
    const { entry, made } = await followed(
      [jobs(formula, fees), RATES(rates)],
      "Fee",
    );
    assert.equal(entry.becomes, "shown-from", formula);
    assert.match(
      entry.words,
      /^Rate shown from .+; Role becomes a connection$/,
    );
    assert.equal(made.connections.length, 1);
  }
});

test("a search that is not by the same name keeps its values", async () => {
  const cases = [
    ["VLOOKUP(B#,'Rate list'!A:C,2)", /nearest/],
    ["VLOOKUP(B#,'Rate list'!A:C,2,TRUE)", /nearest/],
    ["XLOOKUP(B#,'Rate list'!A:A,'Rate list'!B:B,0)", /another value/],
    ["XLOOKUP(B#,'Rate list'!A:A,'Rate list'!B:B,,2)", /nearest/],
    ["XLOOKUP(B#,'Rate list'!A:A,'Rate list'!B:B,,0,-1)", /another order/],
    ["XLOOKUP(C#,'Rate list'!C:C,'Rate list'!B:B)", /not what names the rows/],
    ["XLOOKUP(B#&\"\",'Rate list'!A:A,'Rate list'!B:B)", /worked out/],
    ["XLOOKUP(B#,'Rate list'!$A$2:$A$3,'Rate list'!$B$2:$B$3)", /only some/],
    ["XLOOKUP(B#,'Rate list'!$A$1:$A$4,'Rate list'!$B$2:$B$5)", /same rows/],
  ];
  for (const [formula, reason] of cases) {
    const { made } = await kept(
      [jobs(formula, fees), RATES(rates)],
      "Fee",
      reason,
    );
    assert.deepEqual(made.connections, []);
  }
});

/** People with a number from Work, whose rows are 5 and 7 hours of Ada and 4 of Ben. */
const team = (formula, values, style) => [
  {
    name: "Team",
    cells: grid([
      ["Person", "Result", "City"],
      ...["Ada", "Ben"].map((name, i) => [
        name,
        f(
          formula.replaceAll("#", String(i + 2)),
          values[i],
          style ? { s: style } : {},
        ),
        ["Bern", "Chur"][i],
      ]),
    ]),
  },
  {
    name: "Work",
    cells: grid([
      ["Task", "Who", "Hours", "State", "Remark"],
      ["Draw", "Ada", 5, "Open", "a long remark"],
      ["Build", "Ada", 7, "Done", "another remark"],
      ["Paint", "Ben", 4, "Open", "one more remark"],
      ["Check", "Ben", 1, "Done", "a last remark"],
      ["Clean", "Ada", 2, "Open", "a note on it"],
      ["Pack", "Ben", 3, "Open", "and the end"],
    ]),
    after:
      '<dataValidations count="1"><dataValidation type="list" sqref="D2:D7"><formula1>"Open,Done"</formula1></dataValidation></dataValidations>',
  },
];

test("adding up by name becomes an added-up column", async () => {
  const cases = [
    ["SUMIFS(Work!C:C,Work!B:B,A#)", [14, 8], "sum"],
    ["SUMIF(Work!B:B,A#,Work!C:C)", [14, 8], "sum"],
    ["COUNTIFS(Work!B:B,A#)", [3, 3], "count"],
    ["COUNTIF(Work!B$2:B$7,A#)", [3, 3], "count"],
    ["AVERAGEIFS(Work!C:C,Work!B:B,A#)", [14 / 3, 8 / 3], "average"],
    ["AVERAGEIF(Work!B:B,A#,Work!C:C)", [14 / 3, 8 / 3], "average"],
    ["_xlfn.MAXIFS(Work!C:C,Work!B:B,A#)", [7, 4], "largest"],
    ['SUMIFS(Work!C:C,Work!B:B,A#,Work!D:D,"Open")', [7, 7], "sum"],
    ['SUMIFS(Work!C:C,Work!D:D,"open",Work!B:B,A#)', [7, 7], "sum"],
  ];
  for (const [formula, values, agg] of cases) {
    const { entry, made } = await followed(team(formula, values), "Result");
    assert.equal(entry.becomes, "added-up", formula);
    const column = made.tables[0].definition.columns[1];
    assert.equal(column.agg, agg, formula);
    assert.deepEqual(
      column.where,
      /open/i.test(formula) ? { key: "state", value: "Open" } : undefined,
      formula,
    );
  }
});

test("adding up in another way keeps its values", async () => {
  const cases = [
    ['SUMIFS(Work!C:C,Work!B:B,"Ada")', /for the row it stands in/],
    ['SUMIFS(Work!C:C,Work!B:B,A#,Work!C:C,">3")', /fixed word/],
    ['SUMIFS(Work!C:C,Work!B:B,A#,Work!D:D,"Op*")', /fixed word/],
    ['SUMIFS(Work!C:C,Work!B:B,A#,Work!E:E,"and the end")', /no fixed choices/],
    [
      'SUMIFS(Work!C:C,Work!B:B,A#,Work!D:D,"Open",Work!E:E,"x")',
      /more than one further/,
    ],
    ["SUMIFS(Work!C2:C4,Work!B2:B4,A#)", /only some/],
    ["SUMIFS(Work!C:C,Work!B:B,A#)+1", /inside a longer/],
  ];
  for (const [formula, reason] of cases)
    await kept(team(formula, [1, 1]), "Result", reason);
});

test("a sum over the whole own column, but only over exactly the rows", async () => {
  const { entry } = await followed(
    sheet("B#/SUM(B$2:B$4)", [2 / 9, 3 / 9, 4 / 9]),
    "Result",
  );
  assert.match(entry.formulaAtlas, /ALLROWS\(\{count\}\)/);
  await kept(
    sheet("B#/SUM(B$2:B$3)", [0.4, 0.6, 0.8]),
    "Result",
    /some of the rows/,
  );
});

test("the totals row becomes a total, but only of exactly the rows above it", async () => {
  const book = (formula) => [
    {
      name: "S",
      cells: grid([
        ["Item", "Count", "Each"],
        ["Lamp", 2, 10],
        ["Desk", 3, 5],
        ["Rug", 4, 8],
        ["Total", f(formula, 9), f("SUM(C2:C4)", 23)],
      ]),
    },
  ];
  const { made } = await run(book("SUBTOTAL(9,B2:B4)"));
  assert.deepEqual(
    made.entries.map(({ kind, ok, words }) => [kind, ok, words]),
    [["total", true, "Sum at the bottom of Count and Each"]],
  );
  assert.deepEqual(
    made.tables[0].definition.columns.map((column) => column.total),
    [undefined, "sum", "sum"],
  );
  const part_ = await run(book("SUM(B2:B3)"));
  const count = part_.made.entries.find((entry) => entry.ref === "B5");
  assert.equal(count.ok, false);
  assert.match(count.reason, /exactly the rows above/);
  assert.equal(part_.made.tables[0].definition.columns[1].total, undefined);
});

test("an added-up block becomes a column of the table it describes", async () => {
  const work = team("COUNTIF(Work!B:B,A#)", [3, 3]);
  const block = {
    name: "Overview",
    cells: grid([
      ["Person", "Hours"],
      ["Ada", f("SUMIFS(Work!C:C,Work!B:B,A2)", 14)],
      ["Ben", f("SUMIFS(Work!C:C,Work!B:B,A3)", 8)],
    ]),
  };
  const { file, plan, made } = await run([...work, block]);
  if (plan.summaries.length) {
    const entry = made.entries.find((one) => one.kind === "summary");
    assert.equal(entry.ok, true, entry.words);
    assert.equal(entry.into.table, "a");
    const compared = await compareWorkbook(file, plan, made);
    assert.equal(compared.unchecked.length, 1);
  } else assert.fail("the block was not read as added up");
});

test("one column has one rule: the exceptions are named, and how many cells follow it now", async () => {
  const cells = grid([
    ["Item", "Count", "Double"],
    ...Array.from({ length: 10 }, (_, i) => [
      `Item ${i}`,
      i + 1,
      f(`B${i + 2}*2`, (i + 1) * 2),
    ]),
  ]);
  cells.C5 = 99;
  cells.C7 = f("B7*3", 18);
  delete cells.C9;
  const { made } = await run([{ name: "S", cells }]);
  assert.deepEqual(
    made.entries.map(({ kind, ref, ok, reason }) => [kind, ref, ok, reason]),
    [
      ["column", "C2", true, null],
      ["cell", "C5", false, "Holds a typed value."],
      ["cell", "C7", false, "Has a formula of its own."],
    ],
  );
  assert.equal(made.entries[0].newRows, 3);
});

test("the rows that newly follow a column's rule are counted from all its cells", async () => {
  const newRows = async (rows, cell) => {
    const { made } = await run([
      {
        name: "S",
        cells: grid([
          ["Item", "Count", "Double"],
          ...Array.from({ length: rows }, (_, i) => [
            `Item ${i}`,
            i + 1,
            cell(i) ?? f(`B${i + 2}*2`, (i + 1) * 2),
          ]),
        ]),
      },
    ]);
    return entryOf(made, "Double").newRows;
  };
  // Only C2 has another formula: the rule is that of the other rows.
  const first = (i) => (i ? null : f("B2*3", 3));
  // C2's formula stays the rule, 60 other rows have a formula each of their own.
  const own = (i) =>
    i > 0 && i <= 60 ? f(`B${i + 2}*${i + 2}`, (i + 1) * (i + 2)) : null;
  const typed = (count) => (i) => (i > 0 && i <= count ? 9 : null);
  assert.deepEqual(
    [
      await newRows(40, first),
      await newRows(51, first),
      // The analyser lists 50 of the 59 cells unlike C2, so how many follow is not known.
      await newRows(60, first),
      await newRows(200, own),
      await newRows(130, typed(60)),
      await newRows(130, typed(40)),
    ],
    [1, 1, undefined, 60, 60, 40],
  );
});

test("columns that go round in a circle keep their values", async () => {
  const cells = grid([
    ["Item", "First", "Second", "Third"],
    ...[2, 3, 4].map((r) => [
      `Item ${r}`,
      f(`C${r}+1`, 0),
      f(`B${r}+1`, 0),
      f("1+1", 2),
    ]),
  ]);
  const { made } = await run([{ name: "S", cells }]);
  const [first, second, third] = made.entries;
  assert.equal(first.ok && second.ok, false);
  assert.match(first.reason ?? second.reason, /circle|itself|each other/i);
  assert.equal(third.ok, true, third.words);
});

test("a circle through two tables is found too", async () => {
  const { made } = await run([
    {
      name: "Team",
      cells: grid([
        ["Person", "Hours", "City"],
        ...["Ada", "Ben"].map((name, i) => [
          name,
          f(`SUMIFS(Work!C:C,Work!B:B,A${i + 2})`, 1),
          "Bern",
        ]),
      ]),
    },
    {
      name: "Work",
      cells: grid([
        ["Task", "Who", "Time"],
        ...["Ada", "Ben"].map((name, i) => [
          `Task ${i}`,
          name,
          f(`XLOOKUP(B${i + 2},Team!A:A,Team!B:B)`, 1),
        ]),
      ]),
    },
  ]);
  const entries = ["hours", "time"].map((label) => entryOf(made, label));
  assert.deepEqual(
    entries.map((entry) => entry.words),
    Array(2).fill(
      "Kept as saved values: it goes round in a circle, because the result is needed to work out the result",
    ),
  );
});

test("a hostile file: long, deep and oddly named formulas are refused with a reason", async () => {
  assert.throws(
    () => parseExcelFormula(`1${"+1".repeat(20_000)}`),
    NotTranslated,
  );
  assert.throws(
    () => parseExcelFormula(`${"(".repeat(5000)}1${")".repeat(5000)}`),
    NotTranslated,
  );
  for (const text of [
    "",
    "1+",
    "SUM(",
    "'open!A1",
    "[@",
    '"open',
    "A1 B1",
    "{1,2}",
  ])
    assert.throws(() => parseExcelFormula(text), NotTranslated, text);
  await kept(sheet("__proto__(B#)", [1, 2, 3]), "Result", /./);
  await kept(sheet("constructor*B#", [1, 2, 3]), "Result", /./);
  await kept(sheet("toString!B#", [1, 2, 3]), "Result", /./);
  // Longer in Atlas than a formula there may be.
  await kept(sheet(`B#${"+B#".repeat(120)}`, [1, 2, 3]), "Result", /./);
});

test("a long formula without brackets is refused, and stops nothing else", async () => {
  const flat = {
    "2,700 references": Array(2700).fill("B#").join("+"),
    "a reference and 4,000 ones": `B#${"+1".repeat(4000)}`,
    "8,000 percent signs": `B#${"%".repeat(8000)}`,
    "joined texts": `B#${"&B#".repeat(2000)}`,
    comparisons: `B#${"=B#".repeat(2000)}`,
    powers: `B#${"^1".repeat(3000)}`,
  };
  for (const [name, formula] of Object.entries(flat)) {
    assert.throws(
      () => parseExcelFormula(formula.replaceAll("#", "2")),
      { constructor: NotTranslated, message: /too many steps in a row/ },
      name,
    );
    await kept(sheet(formula, [1, 2, 3]), "Result", /too many steps in a row/);
  }
  // Signs before a value are held by the limit of brackets.
  for (const sign of ["-", "+"])
    assert.throws(
      () => parseExcelFormula(`${sign.repeat(8000)}B2`),
      NotTranslated,
    );
  // As long as a formula of a table may be: still followed.
  const { entry } = await followed(
    sheet(`B#${"+1".repeat(120)}`, [122, 123, 124]),
    "Result",
  );
  assert.ok(entry.formulaAtlas.length > 480);

  // One such row in a good column, and one in no table at all.
  const cells = grid([
    ["Item", "Count", "Double"],
    ...[1, 2, 3, 4].map((n) => [
      `Item ${n}`,
      n,
      n === 3
        ? f(Array(2700).fill("B4").join("+"), 8100)
        : f(`B${n + 1}*2`, n * 2),
    ]),
  ]);
  const { file, plan, made } = await run([
    { name: "S", cells },
    {
      name: "Notes",
      cells: { A1: f(flat["2,700 references"].replaceAll("#", "2"), 1) },
    },
  ]);
  assert.equal(entryOf(made, "Double").ok, true);
  assert.deepEqual(
    made.entries
      .filter((one) => one.kind === "cell" && one.sheet === "S")
      .map((one) => [one.ref, one.reason]),
    [["C4", "Has a formula of its own."]],
  );
  const compared = await compareWorkbook(file, plan, made);
  assert.deepEqual(
    [compared.calculated.same, compared.calculated.different],
    [3, 1],
  );
});

test("more formula columns than a table may have: the rest keep their values", async () => {
  const many = 55;
  const cells = {};
  cells.A1 = "Item";
  cells.B1 = "Count";
  for (let r = 1; r <= 3; r += 1) {
    cells[cellName(r, 0)] = `Item ${r}`;
    cells[cellName(r, 1)] = r;
  }
  for (let c = 0; c < many; c += 1) {
    cells[cellName(0, c + 2)] = `Plus ${c}`;
    for (let r = 1; r <= 3; r += 1)
      cells[cellName(r, c + 2)] = f(`B${r + 1}+${c}`, r + c);
  }
  const { made } = await run([{ name: "S", cells }]);
  assert.equal(made.entries.filter((entry) => entry.ok).length, 50);
  assert.equal(made.entries.filter((entry) => !entry.ok).length, many - 50);
});
