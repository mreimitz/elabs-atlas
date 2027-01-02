/**
 * DG-591: the Excel and CSV files of a download, made from one plan and read back: the same
 * columns and rows in each, real numbers and dates, no formula, and nothing a customer must not
 * get.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-download-files.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { inflateRawSync, crc32 as zlibCrc32 } from "node:zlib";
import { runnerImport } from "vite";
import { readXlsx } from "../../src/chart/chart-xlsx.mjs";
import {
  customerPlan,
  internalPlan,
  oneTable,
  SECRETS,
} from "./helpers/table-download-fixture.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}src/managed/table-download/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const model = await load("download-model.ts");
const { buildCsv } = await load("csv-file.ts");
const { buildXlsx, sheetNames, dateSerial } = await load("xlsx-file.ts");

const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

/** The archive's parts, unpacked by Node, with size and CRC checked. */
function unzip(bytes) {
  const data = Buffer.from(bytes);
  const end = data.length - 22;
  assert.equal(data.readUInt32LE(end), 0x06054b50);
  let at = data.readUInt32LE(end + 16);
  const parts = new Map();
  for (let i = 0; i < data.readUInt16LE(end + 10); i += 1) {
    const packed = data.readUInt32LE(at + 20);
    const nameLength = data.readUInt16LE(at + 28);
    const offset = data.readUInt32LE(at + 42);
    const name = data.toString("utf8", at + 46, at + 46 + nameLength);
    const start = offset + 30 + nameLength;
    const raw = inflateRawSync(data.subarray(start, start + packed));
    assert.equal(raw.length, data.readUInt32LE(at + 24), `${name}: size`);
    assert.equal(zlibCrc32(raw), data.readUInt32LE(at + 16), `${name}: CRC`);
    parts.set(name, raw.toString("utf8"));
    at += 46 + nameLength;
  }
  return parts;
}

/** A strict reading of CSV into rows of fields. */
function parseCsv(text) {
  assert.ok(text.endsWith("\r\n"));
  const rows = [[]];
  for (const [, quoted, bare, end] of text.matchAll(
    /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n)/g,
  )) {
    rows
      .at(-1)
      .push(quoted === undefined ? bare : quoted.replaceAll('""', '"'));
    if (end === "\r\n") rows.push([]);
  }
  rows.pop();
  return rows;
}

const csvText = async (blob) =>
  new TextDecoder("utf-8", { ignoreBOM: true }).decode(await bytesOf(blob));

/** What every format must hold: per table its labels and each row's cells as text. */
const expected = ({ plan, rows }) =>
  plan.tables.map((table) => ({
    id: table.id,
    grid: [
      table.columns.map((c) => c.label),
      ...rows[table.id].map((row) =>
        table.columns.map((c) => model.cellText(row.cells[c.key])),
      ),
    ],
  }));

/**
 * One reader per format, each answering the shape of `expected`. The page and the PDF add theirs
 * here.
 */
const FORMATS = {
  async xlsx(download) {
    const read = await readXlsx(
      await bytesOf(await buildXlsx(download.plan, download.rows)),
    );
    assert.equal(read.error, null);
    return download.plan.tables.map((table, i) => ({
      id: table.id,
      grid: read.sheets[i].grid
        .slice(0, download.rows[table.id].length + 1)
        .map((row) => table.columns.map((_, at) => row[at] ?? "")),
    }));
  },
  async csv(download) {
    const tables = [];
    for (const table of download.plan.tables) {
      const one = oneTable(download, table.id);
      const grid = parseCsv(
        (await csvText(buildCsv(one.plan, one.rows))).slice(1),
      );
      // The apostrophe in front of a would-be formula is CSV's alone.
      tables.push({
        id: table.id,
        grid: grid.map((row) => row.map((v) => v.replace(/^'(?==)/, ""))),
      });
    }
    return tables;
  },
};

for (const [name, read] of Object.entries(FORMATS))
  for (const [audience, make] of [
    ["our organization", internalPlan],
    ["a customer", customerPlan],
  ])
    test(`${name} for ${audience} holds the plan's columns and rows`, async () => {
      const download = make();
      assert.deepEqual(await read(download), expected(download));
    });

test("a customer's files hold none of the omitted values", async () => {
  const everything = async ({ plan, rows }) => {
    const one = oneTable({ plan, rows });
    return [
      ...unzip(await bytesOf(await buildXlsx(plan, rows))).values(),
      await csvText(buildCsv(one.plan, one.rows)),
    ].join("\n");
  };
  const internal = await everything(internalPlan());
  const customer = await everything(customerPlan());
  for (const secret of SECRETS) {
    // As a whole value: digits inside a style or a width are not it.
    const found = new RegExp(
      `(?<![\\d.])${secret.replace(".", "\\.")}(?![\\d.])`,
    );
    assert.match(internal, found, `the internal files hold ${secret}`);
    assert.doesNotMatch(customer, found, `${secret} stays out`);
  }
});

test("a row key the plan does not name is not written", async () => {
  const { plan, rows } = customerPlan();
  rows.projects[0].cells.rate = 1777;
  const one = oneTable({ plan, rows });
  const parts = unzip(await bytesOf(await buildXlsx(plan, rows)));
  assert.doesNotMatch([...parts.values()].join(), />1777</);
  assert.doesNotMatch(await csvText(buildCsv(one.plan, one.rows)), /1777/);
});

test("Excel holds numbers, dates, units, fills, a frozen header and no formula", async () => {
  const { plan, rows } = internalPlan();
  const blob = await buildXlsx(plan, rows, { timeZone: "UTC" });
  const parts = unzip(await bytesOf(blob));
  const sheet = parts.get("xl/worksheets/sheet1.xml");
  const styles = parts.get("xl/styles.xml");
  for (const xml of parts.values()) assert.doesNotMatch(xml, /<f[ >/]/);
  assert.match(sheet, /<pane ySplit="1"[^>]*state="frozen"/);
  assert.match(sheet, /<c r="B2" s="\d+"><v>10<\/v><\/c>/);
  assert.match(sheet, /<c r="E2" s="\d+"><v>46027<\/v><\/c>/);
  assert.match(sheet, /<c r="A2" s="\d+" t="inlineStr">.*=HYPERLINK/);
  assert.match(styles, /formatCode="#,##0.00&quot; days&quot;"/);
  assert.match(styles, /formatCode="#,##0.00&quot; CHF&quot;"/);
  assert.match(styles, /formatCode="#,##0&quot; CHF&quot;"/);
  assert.match(styles, /formatCode="yyyy-mm-dd"/);
  assert.match(styles, /<fgColor rgb="FFFFE0DC"\/>/);
  assert.match(styles, /<fgColor rgb="FFD8E8DF"\/>/);
  // Totals under an empty line, as values: a sum of days and an average of cost.
  assert.match(sheet, /<row r="6">.*Total.*<v>9.5<\/v>.*<v>11383.75<\/v>/);
  const read = await readXlsx(await bytesOf(blob));
  assert.deepEqual(
    read.sheets.map((s) => s.name),
    ["Projects", "Companies", "About"],
  );
  assert.equal(
    read.sheets[2].grid[0][0],
    "Delivery. Values as of 18 December 2026 at 01:52; the file is never updated.",
  );
  assert.deepEqual(read.sheets[2].grid[6], [
    "Projects",
    "Cost",
    "Calculated: {Days} × {Day rate}, in CHF. The line under the table holds the average",
  ]);
  // Before March 1900, and before Excel's first day (kept as text).
  assert.equal(read.sheets[1].grid[1][1], "1900-02-28");
  assert.equal(read.sheets[1].grid[2][1], "1900-03-01");
  assert.equal(read.sheets[0].grid[3][4], "1899-12-31");
});

test("row and cell colours follow the first rule that holds", () => {
  const { plan, rows } = internalPlan();
  const [projects] = plan.tables;
  const tones = (i) => model.rowTones(plan, projects, rows.projects[i]);
  assert.deepEqual(tones(0), { row: "attention", cells: {} });
  assert.deepEqual(tones(1), { cells: { open: "good" } });
  const mine = {
    colours: [
      { key: "who", op: "is", value: "@me", tone: "note", scope: "row" },
    ],
  };
  assert.equal(model.rowTones(plan, mine, rows.projects[0]).row, undefined);
  assert.equal(
    model.rowTones(plan, mine, rows.projects[0], "Ada Example").row,
    "note",
  );
  const linked = {
    colours: [
      { key: "sponsor", op: "is", value: "Board", tone: "watch", scope: "row" },
    ],
  };
  assert.equal(model.rowTones(plan, linked, rows.projects[0]).row, "watch");
});

test("a colour rule reads a row's own cells only, whatever a column is keyed", () => {
  const { plan } = internalPlan();
  const rule = (key, op, scope, value) => ({
    colours: [{ key, op, value, tone: "note", scope }],
  });
  for (const key of ["constructor", "__proto__"])
    assert.equal(
      model.rowTones(plan, rule(key, "empty", "row"), { id: "r", cells: {} })
        .row,
      "note",
      `${key} without a cell is empty`,
    );
  const row = { id: "r", cells: JSON.parse('{"__proto__":"x"}') };
  const { cells } = model.rowTones(
    plan,
    rule("__proto__", "is", "cell", "x"),
    row,
  );
  assert.deepEqual(Object.entries(cells), [["__proto__", "note"]]);
});

test("control characters, escapes and long names survive", async () => {
  const { plan, rows } = internalPlan();
  const odd = "a\u0001b\r\nc _x0041_ d _x0041\u0001 e _x0041\r \uD800 ]]> 😀";
  rows.projects[0].cells.name = odd;
  plan.tables[0].title = `A/B: "very" long [title] of a table*?`;
  plan.tables[1].title = "about";
  const read = await readXlsx(await bytesOf(await buildXlsx(plan, rows)));
  assert.equal(read.sheets[0].grid[1][0], odd.replace("\uD800", "\uFFFD"));
  assert.deepEqual(
    read.sheets.map((s) => s.name),
    ['A B  "very" long  title  of a t', "about (2)", "About"],
  );
  const long = "x".repeat(40);
  assert.deepEqual(sheetNames([long, long, "'", "History"]), [
    "x".repeat(31),
    `${"x".repeat(27)} (2)`,
    "Table",
    "History (2)",
  ]);
  assert.equal(dateSerial("1900-01-01"), 1);
  assert.equal(dateSerial("1900-02-28"), 59);
  assert.equal(dateSerial("1900-03-01"), 61);
  assert.equal(dateSerial("2026-02-30"), null);
});

test("CSV has a byte order mark and no runnable formula", async () => {
  const one = oneTable(internalPlan());
  one.rows.projects[1].cells.name = "@SUM(A1)";
  one.rows.projects[1].cells.who = "-5";
  const text = await csvText(buildCsv(one.plan, one.rows));
  assert.equal(text.charCodeAt(0), 0xfeff);
  const grid = parseCsv(text.slice(1));
  assert.equal(grid[1][0], `'=HYPERLINK("x";"y") & <b>`);
  assert.equal(grid[2][0], "'@SUM(A1)");
  assert.equal(grid[2][6], "-5");
  assert.equal(grid[3][1], "-3");
  assert.equal(grid[1][4], "2026-01-05");
  assert.equal(grid[1][7], "North, Ltd; South");
  assert.throws(() => buildCsv(internalPlan().plan, {}), /one table/);
});

test("the window's sentences name what stays out", () => {
  const { plan } = customerPlan();
  assert.equal(
    model.leftOutSentence(plan),
    "Left out: Day rate (marked “Only for us”), Cost (worked out from Days and Day rate) and 1 private answer from a form.",
  );
  assert.equal(model.leftOutSentence(internalPlan().plan), null);
  const many = internalPlan().plan;
  many.tables[0].privateAnswers = 1200;
  assert.equal(
    model.leftOutSentence(many),
    "Left out: 1,200 private answers from forms.",
  );
  assert.equal(
    model.namesOnlySentence(plan),
    "Sponsor shows names only; its table is not in this file.",
  );
  assert.match(
    model.factsSentence(plan, "UTC"),
    /^Delivery\.xlsx · Projects: 2 projects, 7 columns · Companies: 2 companies, 2 columns\. Values as of /,
  );
});

test("a sheet of 100,000 rows holds every row in order", async () => {
  const { plan, rows } = internalPlan();
  const [first] = rows.projects;
  rows.projects = Array.from({ length: 100_000 }, (_, i) => ({
    id: `r${i}`,
    cells: { ...first.cells, name: `Row ${i}`, days: i },
  }));
  const read = await readXlsx(await bytesOf(await buildXlsx(plan, rows)));
  assert.equal(read.error, null);
  const { grid } = read.sheets[0];
  // The header, the rows, an empty line and the totals.
  assert.equal(grid.length, 100_003);
  const [{ columns }] = plan.tables;
  const wrong = rows.projects.findIndex(
    (row, i) =>
      JSON.stringify(columns.map((_, at) => grid[i + 1][at] ?? "")) !==
      JSON.stringify(columns.map((c) => model.cellText(row.cells[c.key]))),
  );
  assert.equal(wrong, -1, `row ${wrong} differs`);
});

/** What an Excel with ";" as its list separator could take for the start of a formula. */
const startsFormula = (piece) =>
  /^"*[=@+\-＝＠＋－]/.test(piece) &&
  // A signed number that starts a line, followed by nothing or by a comma and a quote.
  !/^("?)[+-]\d+([.,]\d+)?\1($|,")/.test(piece);

test("CSV has no formula where a ';' Excel cuts a line", async () => {
  const one = oneTable(internalPlan());
  const hostile = [
    "a;=1+1;",
    "b\n=2+2",
    "a;-1+cmd",
    "\n=3+3",
    'a;"=4+4"',
    "c\r\n@SUM(A1)\t+5+5;＝6",
    "d;－7+7",
  ];
  one.plan.tables[0].columns[0].label = "Name;=8+8\n-9+9";
  one.rows.projects = hostile.map((name, i) => ({
    id: `h${i}`,
    cells: { name, who: name },
  }));
  const text = (await csvText(buildCsv(one.plan, one.rows))).slice(1);
  assert.deepEqual(text.split(/[;\t\r\n]/).filter(startsFormula), []);
  const grid = parseCsv(text);
  assert.equal(grid[0][0], "Name;'=8+8\n'-9+9");
  assert.equal(grid[1][0], "a;'=1+1;");
  assert.equal(grid[2][0], "b\n'=2+2");
  assert.equal(grid[3][0], "a;'-1+cmd");
  assert.equal(grid[4][0], "'\n'=3+3");

  // Three columns: what runs may stand behind a harmless second field.
  const [table] = one.plan.tables;
  const all = table.columns;
  const call = "5+cmd|' /C calc'!A0";
  table.columns = [all[0], all[6], all[1]];
  one.rows.projects = ["1+1", "2026-01-05", -2, ""].map((who, i) => ({
    id: `t${i}`,
    cells: { name: -3, who, days: call },
  }));
  const three = (await csvText(buildCsv(one.plan, one.rows))).slice(1);
  assert.deepEqual(three.split(/[;\t\r\n]/).filter(startsFormula), []);
  assert.deepEqual(
    parseCsv(three)
      .slice(1)
      .map((row) => row[1]),
    ["1+1", "2026-01-05", "-2", ""],
  );

  // Two columns, so what follows a value is the second field of its line.
  const run = "&cmd|' /C calc'!A0;";
  const sum = "1+cmd|' /C calc'!A0";
  const pairs = [
    ["x;-", run],
    ["x;+", run],
    ["x;- ", run],
    ["x;+ ", run],
    ["a;- 2+3+cmd|' /C calc'!A0", ""],
    [-3, sum],
    ["+41", sum],
    ["-3,1", sum],
  ];
  table.columns = [all[0], all[6]];
  table.columns[0].label = "+1";
  table.columns[1].label = "f(x)";
  one.rows.projects = pairs.map(([name, who], i) => ({
    id: `p${i}`,
    cells: { name, who },
  }));
  const two = (await csvText(buildCsv(one.plan, one.rows))).slice(1);
  assert.deepEqual(two.split(/[;\t\r\n]/).filter(startsFormula), []);
  const written = parseCsv(two);
  assert.deepEqual(written[0], ["+1", "f(x)"]);
  assert.deepEqual(
    written.slice(6, 9).map((row) => row[1]),
    [sum, sum, sum],
  );
});

test("CSV keeps an ordinary list and plain signed numbers as typed", async () => {
  const one = oneTable(internalPlan());
  const [first, second] = one.rows.projects;
  first.cells.name = "- one\n- two\n-\n+ three; - four";
  first.cells.who = "+41";
  second.cells.name = "-2,5";
  second.cells.days = -2.5;
  const grid = parseCsv((await csvText(buildCsv(one.plan, one.rows))).slice(1));
  assert.equal(grid[1][0], "'- one\n'- two\n'-\n'+ three; - four");
  assert.equal(grid[1][6], "+41");
  assert.equal(grid[2][0], "-2,5");
  assert.equal(grid[2][1], "-2.5");

  const [table] = one.plan.tables;
  table.columns = [table.columns[0], table.columns[6]];
  one.rows.projects = [
    ["+41", ""],
    [-2.5, "Anna"],
    [-3, "Anna"],
    [-3, "Zurich (HQ)"],
  ].map(([name, who], i) => ({ id: `o${i}`, cells: { name, who } }));
  const two = (await csvText(buildCsv(one.plan, one.rows))).slice(1);
  assert.deepEqual(two.split("\r\n").slice(1, -1), [
    '+41,""',
    '-2.5,"Anna"',
    '-3,"Anna"',
    '-3,"Zurich (HQ)"',
  ]);
  assert.equal(parseCsv(two)[4][1], "Zurich (HQ)");
});

test("no part holds a character XML forbids", async () => {
  const { plan, rows } = internalPlan();
  const [table] = plan.tables;
  table.title = "Pro\uFFFFjects\u0001\uD800";
  plan.title = "De\u0002livery\uFFFE";
  table.columns[1].unit = "da\u0003ys\uFFFF";
  table.columns[0].label = "Na\u0004me";
  const parts = unzip(await bytesOf(await buildXlsx(plan, rows)));
  for (const [name, xml] of parts)
    assert.doesNotMatch(
      xml,
      /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u,
      name,
    );
  assert.match(
    parts.get("xl/workbook.xml"),
    /<bookViews><workbookView\/><\/bookViews><sheets>/,
  );
});

test("totals over no numbers read as the table's footer does", async () => {
  const { plan, rows } = internalPlan();
  for (const row of rows.projects) row.cells.days = row.cells.cost = null;
  const [table] = plan.tables;
  assert.deepEqual(
    [...model.totalsOf(table, rows.projects)],
    [
      ["days", 0],
      ["cost", null],
    ],
  );
  const read = await readXlsx(await bytesOf(await buildXlsx(plan, rows)));
  const totals = read.sheets[0].grid[5];
  assert.equal(totals[1], "0");
  assert.equal(totals[3] ?? "", "");
});

test("a column keyed as an object's own word is an empty cell in CSV and Excel", async () => {
  const keys = ["constructor", "toString", "valueOf", "__proto__"];
  const columns = ["name", ...keys].map((key) => ({
    key,
    label: key,
    type: "text",
    unit: "CHF",
    shows: { type: "text", many: false },
  }));
  const rule = (key, op, value) => [
    { key, op, value, tone: "note", scope: "cell" },
  ];
  for (const colours of [
    [],
    rule("name", "is", "a"),
    rule("toString", "empty"),
  ]) {
    const { plan } = internalPlan();
    plan.tables = [{ ...plan.tables[1], colours, columns }];
    const rows = { companies: [{ id: "r", cells: { name: "a" } }] };
    const csv = await csvText(buildCsv(plan, rows));
    assert.equal(parseCsv(csv.slice(1))[1].join("|"), "a||||");
    const read = await readXlsx(await bytesOf(await buildXlsx(plan, rows)));
    assert.equal(read.error, null);
    assert.deepEqual(
      keys.map((_, i) => read.sheets[0].grid[1][i + 1] ?? ""),
      ["", "", "", ""],
    );
  }
});

test("an unreadable column is said, and totals read a row's own cells only", () => {
  const { plan, rows } = internalPlan();
  plan.tables[0].omitted = [{ label: "Rate", reason: "unreadable" }];
  assert.match(model.leftOutSentence(plan), /its table could not be read/);
  const [table] = plan.tables;
  const columns = [{ ...table.columns[1], key: "constructor" }];
  assert.deepEqual(
    [...model.totalsOf({ ...table, columns }, rows.projects)],
    [["constructor", 0]],
  );
  // No server row can show the difference (nothing inherited by a JSON object is a number), so the
  // row here inherits one on purpose.
  const inherited = { id: "r", cells: Object.create({ constructor: 5 }) };
  assert.equal(
    model.totalsOf({ ...table, columns }, [inherited]).get("constructor"),
    0,
  );
});
