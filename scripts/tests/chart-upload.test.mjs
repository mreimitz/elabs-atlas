/**
 * DG-559 milestone 1: a CSV or Excel file read into a chart's data (src/chart/chart-upload.mjs,
 * src/chart/chart-xlsx.mjs). Separators, quotes, a BOM, the decimal comma, the header row,
 * the limits, the report's words, the edit that keeps the roles of columns named as before,
 * and workbooks built here as real .xlsx bytes (stored and deflated parts, shared strings,
 * dates, percentages, formulas without a saved result, errors, merged ranges, hidden sheets).
 *
 * Run: node --test scripts/tests/chart-upload.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { CHART_LIMITS } from "../../src/spec/chart-schema.mjs";
import { loadChart, serializeChart } from "../../src/spec/chart-source.mjs";
import {
  buildTable,
  decimalMarkOf,
  decodeText,
  detectSeparator,
  firstFilledSheet,
  normalizeNumber,
  parseDelimited,
  readUploadFile,
  uploadData,
  uploadReportLines,
} from "../../src/chart/chart-upload.mjs";
import {
  formatKind,
  plainNumber,
  readXlsx,
  serialText,
} from "../../src/chart/chart-xlsx.mjs";

const bytes = (text) => new TextEncoder().encode(text);

const BARS = `chart: 1
title: Costs and gains
form: bars
data:
  columns:
    - { key: name, label: Name, type: text }
    - { key: region, label: Region, type: text }
    - { key: cost, label: Cost, type: number, unit: EUR }
    - { key: gain, label: Gain, type: number }
  rows:
    - [Alder, North, 3, 5]
    - [Birch, South, 4, 2]
encoding:
  x: name
  y: [cost, gain]
parts:
  - { id: chart, kind: chart, width: full }
`;

function bars() {
  const { chart, diagnostics } = loadChart(BARS);
  assert.deepEqual(diagnostics, []);
  return chart;
}

async function readCsv(text, name = "data.csv") {
  const file = await readUploadFile(name, bytes(text));
  assert.equal(file.error, null);
  return file;
}

// ---------------------------------------------------------------- CSV

test("the separator is found: comma, semicolon, tab, and a sep= line", () => {
  assert.equal(detectSeparator("a,b,c\n1,2,3\n").separator, ",");
  assert.equal(detectSeparator("a;b;c\n1,5;2,5;3\n").separator, ";");
  assert.equal(detectSeparator("a\tb\n1,5\t2;3\n").separator, "\t");
  assert.deepEqual(detectSeparator("sep=;\na,b;c\n"), {
    separator: ";",
    named: true,
  });
});

test("quoted fields hold separators, line breaks and doubled quotes", () => {
  assert.deepEqual(
    parseDelimited(
      'name,note\n"Alder, the tree","said ""hi""\nthen left"\r\nBirch,x',
      ",",
    ),
    [
      ["name", "note"],
      ["Alder, the tree", 'said "hi"\nthen left'],
      ["Birch", "x"],
    ],
  );
});

test("a UTF-8 BOM is dropped; UTF-16 and Windows-1252 text is read", async () => {
  const file = await readUploadFile(
    "bom.csv",
    new Uint8Array([0xef, 0xbb, 0xbf, ...bytes("Name,Value\nA,1\n")]),
  );
  assert.equal(file.sheets[0].grid[0][0], "Name");
  assert.equal(file.encoding, "UTF-8");
  const utf16 = new Uint8Array([
    0xff,
    0xfe,
    ...Buffer.from("Name\tValue\nÄ\t1\n", "utf16le"),
  ]);
  assert.deepEqual(decodeText(utf16).text, "Name\tValue\nÄ\t1\n");
  const latin = decodeText(new Uint8Array([0x4d, 0xfc, 0x6c, 0x6c]));
  assert.deepEqual(latin, { text: "Müll", encoding: "Windows-1252" });
});

test("with a semicolon the comma is the decimal mark; grouping marks go", async () => {
  const file = await readCsv(
    "Region;Share;Total\nNorth;12,5;1.234,5\nSouth;7,25;987\n",
  );
  assert.equal(file.separator, ";");
  assert.equal(file.decimalComma, true);
  const { table, report } = buildTable(file.sheets[0].grid, {
    decimalComma: file.decimalComma,
  });
  assert.deepEqual(
    table.columns.map((column) => column.type),
    ["text", "number", "number"],
  );
  assert.deepEqual(table.rows, [
    ["North", 12.5, 1234.5],
    ["South", 7.25, 987],
  ]);
  assert.equal(report.rowsRead, 2);
  assert.equal(report.columnsRead, 3);
  assert.equal(normalizeNumber("1,234.5", false), "1234.5");
  assert.equal(normalizeNumber("-1 234,5 %", true), "-1234.5%");
  assert.equal(normalizeNumber("12.5.2020", true), "12.5.2020");
});

/** A text file's rows and report, read as the Data view reads them. */
async function readTable(text) {
  const file = await readCsv(text);
  const { table, report } = buildTable(file.sheets[0].grid, file);
  return {
    rows: table.rows,
    details: uploadReportLines({
      ...report,
      fileName: "data.csv",
      separator: file.separator,
    }).details,
  };
}

test("the values decide the decimal mark, not the separator alone", async () => {
  // Decimal points in a semicolon file: 0.125 is never 125.
  const points = await readTable("Name;Share\nA;0.125\nB;0.250\nC;12.345\n");
  assert.deepEqual(points.rows, [
    ["A", 0.125],
    ["B", 0.25],
    ["C", 12.345],
  ]);
  assert.equal(points.details[0], "Semicolon separated, decimal point.");
  // Decimal commas in a tab file: 1,250 is 1.25 beside 6,5.
  const commas = await readTable("Name\tCost\nA\t6,5\nB\t1,250\n");
  assert.deepEqual(commas.rows, [
    ["A", 6.5],
    ["B", 1.25],
  ]);
  assert.equal(commas.details[0], "Tab separated, decimal comma.");
  // A column without a clear value follows the rest of the table.
  const follows = await readTable("Name;A;B\nx;0.5;12.345\ny;0.7;45.678\n");
  assert.deepEqual(follows.rows, [
    ["x", 0.5, 12.345],
    ["y", 0.7, 45.678],
  ]);
  // Nothing clear anywhere: the separator decides.
  const german = await readTable("Name;Cost\nA;1.250\nB;3.400\n");
  assert.deepEqual(german.rows, [
    ["A", 1250],
    ["B", 3400],
  ]);
  const english = await readTable('Name,Cost\nA,"1,250"\nB,"3,400"\n');
  assert.deepEqual(english.rows, german.rows);
});

test("a column with its own decimal mark is read with it, and the report names it", async () => {
  const { rows, details } = await readTable(
    "Name;Cost;Gain;Rate\nA;6,5;7,25;0.125\nB;1.250;3,5;1.375\n",
  );
  assert.deepEqual(rows, [
    ["A", 6.5, 7.25, 0.125],
    ["B", 1250, 3.5, 1.375],
  ]);
  assert.equal(details[0], "Semicolon separated, decimal comma.");
  assert.equal(details[1], "Read with a decimal point instead: Rate.");
});

test("a value tells its decimal mark only when it can be read one way", () => {
  for (const text of ["6,5", "0,125", "-,5", "1.234,5", "1 234,567", "1.2.3"])
    assert.equal(decimalMarkOf(text), text === "1.2.3" ? null : "comma", text);
  for (const text of ["6.5", "0.125", "1234.567", "1,234.5", "1,234,567"])
    assert.equal(decimalMarkOf(text), "point", text);
  assert.equal(decimalMarkOf("1.234.567 %"), "comma");
  for (const text of ["1.250", "1,250", "1250", "", "Elm", "12.5.2020"])
    assert.equal(decimalMarkOf(text), null, text);
});

test("numbers with an exponent are read as numbers", async () => {
  const { rows } = await readTable("Name,V\nA,1.5E+05\nB,-1e-7\n");
  assert.deepEqual(rows, [
    ["A", 150000],
    ["B", -1e-7],
  ]);
  assert.equal(normalizeNumber("12E3", false), "12E3");
  assert.equal(plainNumber(1e-7), "0.0000001");
  assert.equal(plainNumber(1.5e21), "1500000000000000000000");
  assert.equal(plainNumber(0.1 + 0.2), "0.3");
});

test("the header row is detected; a first row of data is not taken as names", () => {
  const named = buildTable([
    ["Month", "Region", "Share"],
    ["2026-01", "North", "91"],
  ]);
  assert.equal(named.report.header, true);
  assert.deepEqual(
    named.table.columns.map((column) => column.label),
    ["Month", "Region", "Share"],
  );
  const data = buildTable([
    ["2026-01", "North", "91"],
    ["2026-02", "South", "88"],
  ]);
  assert.equal(data.report.header, false);
  assert.equal(data.report.headerFound, false);
  assert.deepEqual(
    data.table.columns.map((column) => column.label),
    ["Column 1", "Column 2", "Column 3"],
  );
  assert.equal(data.table.rows.length, 2);
  // A row of years names the columns of a wide table.
  const wide = buildTable([
    ["Country", "2024", "2025"],
    ["Austria", "4", "5"],
  ]);
  assert.equal(wide.report.header, true);
  // The author's choice wins.
  const chosen = buildTable(
    [
      ["2026-01", "North", "91"],
      ["2026-02", "South", "88"],
    ],
    { header: true },
  );
  assert.equal(chosen.report.header, true);
  assert.equal(chosen.report.headerFound, false);
  assert.deepEqual(
    chosen.table.columns.map((column) => column.label),
    ["2026-01", "North", "91"],
  );
});

test("title lines, empty rows and empty columns are skipped and counted", () => {
  const { table, report } = buildTable([
    ["Sales by region", "", ""],
    [],
    ["Region", "", "Total"],
    ["North", "", "3"],
    ["", "", ""],
    ["South", "", "4"],
  ]);
  assert.deepEqual(
    table.columns.map((column) => column.label),
    ["Region", "Total"],
  );
  assert.equal(report.skipped.titleLines, 1);
  assert.equal(report.skipped.emptyRows, 2);
  assert.equal(report.skipped.emptyColumns, 1);
  assert.equal(table.rows.length, 2);
});

test("rows and columns beyond the limits are skipped; long texts are cut", () => {
  const wide = [
    Array.from({ length: CHART_LIMITS.columns + 3 }, (_, i) => `C${i}`),
  ];
  wide.push(wide[0].map((_, i) => String(i)));
  const across = buildTable(wide);
  assert.equal(across.report.columnsRead, CHART_LIMITS.columns);
  assert.equal(across.report.skipped.columnsOverLimit, 3);
  const tall = [["Name", "Value"]];
  for (let i = 0; i < CHART_LIMITS.rows + 7; i += 1)
    tall.push([`n${i}`, String(i)]);
  const down = buildTable(tall);
  assert.equal(down.report.rowsRead, CHART_LIMITS.rows);
  assert.equal(down.report.skipped.rowsOverLimit, 7);
  const long = buildTable([
    ["Name", "Value"],
    ["x".repeat(CHART_LIMITS.cell + 10), "1"],
  ]);
  assert.equal(long.table.rows[0][0].length, CHART_LIMITS.cell);
  assert.equal(long.report.skipped.cutCells, 1);
});

test("a file of no values, an .xls and an oversized file are refused in words", async () => {
  const empty = buildTable([[""], []]);
  assert.equal(empty.table, null);
  assert.match(empty.report.error, /no values/);
  const xls = await readUploadFile(
    "old.xls",
    new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]),
  );
  assert.match(xls.error, /older Excel file/);
  const big = await readUploadFile("big.csv", new Uint8Array(21 * 1024 * 1024));
  assert.match(big.error, /up to 20 MB/);
});

// ---------------------------------------------------------------- edit

test("an upload replaces the data in one edit and keeps the roles of columns named as before", async () => {
  const file = await readCsv(
    "name;Gain;Cost;Note\nCedar;7;6,5;new\nDogwood;4;5;old\n",
  );
  const { table } = buildTable(file.sheets[0].grid, { decimalComma: true });
  const result = uploadData(bars(), table);
  assert.deepEqual(result.diagnostics, []);
  const chart = result.chart;
  assert.deepEqual(
    chart.data.columns.map((column) => column.key),
    ["name", "gain", "cost", "note"],
  );
  assert.equal(chart.data.columns[2].unit, "EUR");
  assert.deepEqual(chart.encoding, {
    x: "name",
    y: ["cost", "gain"],
    series: null,
  });
  assert.deepEqual(chart.data.rows[0], ["Cedar", 7, 6.5, "new"]);
  const again = loadChart(serializeChart(chart));
  assert.deepEqual(again.diagnostics, []);
});

test("an upload keeps the part of the encoding whose columns remain", () => {
  const { table } = buildTable([
    ["Name", "Cost", "Profit"],
    ["Elm", "1", "2"],
  ]);
  const chart = uploadData(bars(), table).chart;
  assert.equal(chart.encoding.x, "name");
  assert.deepEqual(chart.encoding.y, ["cost"]);
});

test("an upload that would pass the byte limit is refused with a plain sentence", () => {
  const grid = [["Name", "Note"]];
  for (let i = 0; i < CHART_LIMITS.rows; i += 1)
    grid.push([`n${i}`, "y".repeat(CHART_LIMITS.cell)]);
  grid[0].push("Value");
  for (const row of grid.slice(1)) row.push("1");
  const { table } = buildTable(grid);
  const result = uploadData(bars(), table);
  assert.equal(result.chart, null);
  assert.equal(result.diagnostics[0].code, "capacity-exceeded");
  assert.match(result.diagnostics[0].message, /holds at most 1,000,000/);
});

test("the report names what was read and what was skipped", () => {
  const { report } = buildTable([
    ["Title"],
    ["Region", "", "Total"],
    ["North", "", "3"],
    [],
  ]);
  const lines = uploadReportLines({
    ...report,
    fileName: "sales.csv",
    sheet: null,
    separator: ";",
    decimalComma: true,
    encoding: "UTF-8",
  });
  assert.equal(lines.summary, "Read 1 row and 2 columns from “sales.csv”.");
  assert.deepEqual(lines.details, [
    "Semicolon separated, decimal comma.",
    "The first row names the columns.",
    "Columns: Region (text), Total (number).",
    "Skipped 1 line above the table that held a single value, such as a title.",
    "Skipped 1 empty row.",
    "Skipped 1 empty column.",
  ]);
  const book = uploadReportLines({
    ...report,
    fileName: "book.xlsx",
    sheet: "Sales",
    counts: { formulaWithoutValue: 2, errorCells: 1, mergedRanges: 1 },
    notOffered: 1,
  });
  assert.match(book.summary, /from sheet “Sales” of “book\.xlsx”/);
  assert.ok(
    book.details.some((line) => line.startsWith("Left 2 formula cells empty")),
  );
  assert.ok(book.details.some((line) => line.includes("error value")));
  assert.ok(
    book.details.some((line) => line.startsWith("Found 1 merged range")),
  );
  assert.ok(
    book.details.includes("1 sheet hidden or without cells is not offered."),
  );
});

// ---------------------------------------------------------------- Excel

/** A ZIP archive of `files` (name to text); `deflate` packs them, else they are stored. */
function zip(files, { deflate = true } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, "utf8");
    const data = deflate ? deflateRawSync(raw) : raw;
    const nameBytes = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

const NS =
  'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function workbook({ deflate = true } = {}) {
  return zip(
    {
      "[Content_Types].xml": "<Types/>",
      "_rels/.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      "xl/workbook.xml": `<?xml version="1.0"?><workbook ${NS}><sheets><sheet name="Notes" sheetId="1" r:id="rId1"/><sheet name="Sales &amp; costs" sheetId="2" r:id="rId2"/><sheet name="Secret" sheetId="3" state="hidden" r:id="rId3"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/worksheet" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${REL}/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId5" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
      "xl/sharedStrings.xml": `<sst ${NS}><si><t>Month</t></si><si><t>Region</t></si><si><r><t>Sha</t></r><r><t xml:space="preserve">re</t></r></si><si><t>North &lt;N&gt;</t></si><si><t>Sales report</t></si></sst>`,
      "xl/styles.xml": `<styleSheet ${NS}><numFmts count="1"><numFmt numFmtId="164" formatCode="mmm\\ yyyy"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="9"/></cellXfs></styleSheet>`,
      "xl/worksheets/sheet1.xml": `<worksheet ${NS}><sheetData/></worksheet>`,
      "xl/worksheets/sheet2.xml": `<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>
<x:row r="1"><x:c r="A1" t="s"><x:v>4</x:v></x:c></x:row>
<x:row r="3"><x:c r="A3" t="s"><x:v>0</x:v></x:c><x:c r="B3" t="s"><x:v>1</x:v></x:c><x:c r="C3" t="s"><x:v>2</x:v></x:c><x:c r="D3" t="inlineStr"><x:is><x:t>Note</x:t></x:is></x:c></x:row>
<x:row r="4"><x:c r="A4" s="1"><x:v>46023</x:v></x:c><x:c r="B4" t="s"><x:v>3</x:v></x:c><x:c r="C4" s="2"><x:v>0.125</x:v></x:c><x:c r="D4" t="b"><x:v>1</x:v></x:c></x:row>
<x:row r="5"><x:c r="A5" s="1"><x:v>46054</x:v></x:c><x:c r="B5" t="str"><x:f>"So"&amp;"uth"</x:f><x:v>South</x:v></x:c><x:c r="C5" s="2"><x:f>C4*2</x:f></x:c><x:c r="D5" t="e"><x:v>#DIV/0!</x:v></x:c></x:row>
</x:sheetData><x:mergeCells count="1"><x:mergeCell ref="A1:D1"/></x:mergeCells></x:worksheet>`,
      "xl/worksheets/sheet3.xml": `<worksheet ${NS}><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`,
    },
    { deflate },
  );
}

test("an .xlsx workbook is read: visible sheets, strings, dates, percentages, booleans", async () => {
  for (const deflate of [true, false]) {
    const book = await readXlsx(workbook({ deflate }));
    assert.equal(book.error, null);
    assert.deepEqual(
      book.sheets.map((sheet) => sheet.name),
      ["Notes", "Sales & costs"],
    );
    assert.equal(book.notOffered, 1);
    const sales = book.sheets[1];
    assert.deepEqual(sales.grid, [
      ["Sales report"],
      [],
      ["Month", "Region", "Share", "Note"],
      ["2026-01", "North <N>", "12.5%", "TRUE"],
      ["2026-02", "South"],
    ]);
    assert.deepEqual(sales.counts, {
      formulaWithoutValue: 1,
      errorCells: 1,
      mergedRanges: 1,
    });
  }
});

test("an uploaded workbook opens on its first sheet with values and becomes a typed table", async () => {
  const file = await readUploadFile("book.xlsx", workbook());
  assert.equal(file.kind, "xlsx");
  assert.equal(file.error, null);
  const index = firstFilledSheet(file.sheets);
  assert.equal(index, 1);
  const { table, report } = buildTable(file.sheets[index].grid);
  assert.deepEqual(
    table.columns.map((column) => [column.label, column.type, column.unit]),
    [
      ["Month", "date", null],
      ["Region", "text", null],
      ["Share", "number", "%"],
      ["Note", "text", null],
    ],
  );
  assert.deepEqual(table.rows[0], ["2026-01", "North <N>", 12.5, "TRUE"]);
  assert.equal(report.skipped.titleLines, 1);
});

test("number formats and date serials read as the sheet shows them", () => {
  assert.equal(formatKind(14), "day");
  assert.equal(formatKind(9), "percent");
  assert.equal(formatKind(164, "yyyy"), "year");
  assert.equal(formatKind(164, '[$-409]d"."m"."yyyy'), "day");
  assert.equal(formatKind(164, "h:mm"), "time");
  assert.equal(formatKind(164, "#,##0.00"), "number");
  assert.equal(serialText(45658, "day"), "2025-01-01");
  assert.equal(serialText(1, "day"), "1900-01-01");
  assert.equal(serialText(0, "day", true), "1904-01-01");
  assert.equal(serialText(0.75, "time"), "18:00");
  // A month name alone is a month, not its serial number.
  assert.equal(formatKind(164, "mmm"), "month");
  assert.equal(formatKind(164, "[$-407]mmmm"), "month");
  // A length of time keeps its hours past a day.
  assert.equal(formatKind(46), "elapsed");
  assert.equal(formatKind(164, "[h]:mm"), "elapsed");
  assert.equal(serialText(30.25 / 24, "elapsed"), "30:15");
  assert.equal(formatKind(164, "[Red]#,##0"), "number");
});

test("empty shared strings keep their place, and empty text runs add nothing", async () => {
  const book = await readXlsx(
    zip({
      "_rels/.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      "xl/workbook.xml": `<workbook ${NS}><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
      "xl/sharedStrings.xml": `<sst ${NS}><si/><si><t>One</t></si><si><r><t/></r><r><t>Two</t></r></si></sst>`,
      "xl/worksheets/sheet1.xml": `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="s"><v>1</v></c><c r="B1" t="s"><v>2</v></c><c r="C1"><v>1E-7</v></c></row></sheetData></worksheet>`,
    }),
  );
  assert.equal(book.error, null);
  assert.deepEqual(book.sheets[0].grid, [["One", "Two", "0.0000001"]]);
});

test("a file that is not a workbook, and a password-protected one, are refused in words", async () => {
  const broken = await readUploadFile(
    "broken.xlsx",
    new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2]),
  );
  assert.match(broken.error, /not a readable Excel file/);
  const locked = workbook({ deflate: false });
  // Set the encrypted flag of every central entry.
  const view = Buffer.from(locked.buffer);
  const signature = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
  for (
    let at = view.indexOf(signature);
    at >= 0;
    at = view.indexOf(signature, at + 4)
  )
    view.writeUInt16LE(1, at + 8);
  const refused = await readUploadFile("locked.xlsx", new Uint8Array(view));
  assert.match(refused.error, /password/);
});
