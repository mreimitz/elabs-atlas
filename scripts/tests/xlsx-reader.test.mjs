// DG-592: the shared workbook reader (src/spec/xlsx) on the Excel fixture of the prototype's
// budget book, on small made-up workbooks, and on hostile files.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { readXlsx } from "../../src/chart/chart-xlsx.mjs";
import { readChart } from "../../src/spec/xlsx/drawings.mjs";
import { describeFormat, showNumber } from "../../src/spec/xlsx/formats.mjs";
import { shiftFormula } from "../../src/spec/xlsx/formula-text.mjs";
import {
  openWorkbook,
  readWorkbook,
  XLSX_LIMITS,
} from "../../src/spec/xlsx/read-workbook.mjs";
import {
  buildBudget2027,
  FIXTURE,
  zip,
} from "./helpers/budget-2027-fixture.mjs";

const bytes = new Uint8Array(readFileSync(FIXTURE));
const sheet = (book, name) => book.sheets.find((item) => item.name === name);
const at = (from, ref) => {
  const column = ref.charCodeAt(0) - 65;
  const row = Number(ref.slice(1)) - 1;
  return from.cells.find((c) => c.row === row && c.column === column);
};

const RELS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (list) =>
  `<Relationships>${list
    .map(
      ([id, type, target, mode]) =>
        `<Relationship Id="${id}" Type="${RELS}/${type}" Target="${target}"${mode ? ` TargetMode="${mode}"` : ""}/>`,
    )
    .join("")}</Relationships>`;
const worksheet = (rows, after = "") =>
  `<worksheet><sheetData>${rows}</sheetData>${after}</worksheet>`;

/** A workbook of one sheet "One" and any further parts. */
function small(sheetXml, { parts = [], deflate = false } = {}) {
  return zip(
    [
      [
        "xl/workbook.xml",
        '<workbook><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ],
      [
        "xl/_rels/workbook.xml.rels",
        rels([["rId1", "worksheet", "worksheets/sheet1.xml"]]),
      ],
      ["xl/worksheets/sheet1.xml", sheetXml],
      ...parts,
    ],
    { deflate },
  );
}

test("the committed budget workbook is what its builder makes", () => {
  assert.deepEqual(buildBudget2027(), bytes);
});

test("sheets, their state and used size", async () => {
  const book = await readWorkbook(bytes);
  assert.equal(book.error, null);
  assert.deepEqual(
    book.sheets.map((s) => [
      s.name,
      s.kind,
      s.state,
      s.used.rows,
      s.used.columns,
    ]),
    [
      ["Projects", "worksheet", "visible", 9, 6],
      ["Orders", "worksheet", "visible", 9, 8],
      ["Suppliers", "worksheet", "visible", 6, 9],
      ["Summary", "worksheet", "visible", 7, 3],
      ["Lists", "worksheet", "hidden", 4, 1],
      ["Chart", "chartsheet", "visible", 0, 0],
    ],
  );
  assert.deepEqual(sheet(book, "Suppliers").hiddenColumns, [4]);
});

test("cells carry type, saved value, shown text and formula", async () => {
  const book = await readWorkbook(bytes);
  const projects = sheet(book, "Projects");
  const left = at(projects, "F7");
  assert.equal(left.type, "number");
  assert.equal(left.value, -2180);
  assert.equal(left.shown, "-2180");
  // Written once for F5:F8 and moved to each cell.
  assert.deepEqual(left.formula, { text: "D7-E7", shared: true });
  assert.equal(
    at(projects, "E8").formula.text,
    "SUMIFS(Orders!F:F,Orders!C:C,A8)",
  );
  assert.equal(
    at(projects, "D9").formula.text,
    "SUBTOTAL(109,tblProjects[Budget])",
  );

  const orders = sheet(book, "Orders");
  assert.equal(
    at(orders, "E9").formula.text,
    "XLOOKUP(B9,Suppliers!A:A,Suppliers!D:D)",
  );
  assert.deepEqual(at(orders, "E7").formula, {
    text: "[1]Rates!B4",
    externals: [1],
  });
  assert.equal(at(orders, "G2").type, "date");
  assert.equal(at(orders, "G2").value, "2026-11-03");
  assert.equal(at(orders, "D8").value, "tbc");
  assert.equal(at(orders, "F8"), undefined);

  const summary = sheet(book, "Summary");
  assert.equal(at(summary, "C2").shown, "36%");
  assert.equal(at(summary, "C2").format.kind, "percent");
  assert.equal(at(summary, "B7").formula.text, 'INDIRECT("Orders!F"&ROW())');
});

test("tables, rules, lists, comments, names, links and the chart", async () => {
  const book = await readWorkbook(bytes);
  const projects = sheet(book, "Projects");
  const [table] = projects.tables;
  assert.deepEqual(
    [table.name, table.ref, table.headerRows, table.totalsRows],
    ["tblProjects", "A4:F9", 1, 1],
  );
  assert.deepEqual(
    table.columns.map((c) => c.totalsFunction),
    [null, null, null, "sum", "sum", "sum"],
  );
  assert.equal(projects.merged[0].ref, "A1:F1");
  assert.equal(projects.printSetup, true);
  const [list] = projects.validations;
  assert.deepEqual(
    [list.type, list.ranges[0].ref, list.source],
    ["list", "C5:C8", "Lists!$A$2:$A$4"],
  );
  const [rule] = projects.conditionalFormats;
  assert.deepEqual(
    [rule.type, rule.operator, rule.formulas, rule.style.fill.rgb],
    ["cellIs", "lessThan", ["0"], "#FFC7CE"],
  );
  assert.deepEqual(
    projects.comments.map((c) => [c.ref, c.author, c.text]),
    [["A6", "Bea Novak", "Check the scope with Ada."]],
  );
  assert.equal(sheet(book, "Orders").comments[0].ref, "H7");
  assert.deepEqual(book.names, [
    {
      name: "_xlnm.Print_Area",
      formula: "Projects!$A$1:$F$9",
      sheet: "Projects",
      hidden: false,
    },
  ]);
  assert.deepEqual(book.externalLinks, [
    { index: 1, target: "Prices.xlsx", sheetNames: ["Rates"] },
  ]);
  const [chart] = sheet(book, "Chart").charts;
  assert.equal(chart.type, "bar");
  assert.equal(chart.title, "Ordered by project");
  assert.deepEqual(
    [chart.series[0].categories, chart.series[0].values],
    ["Projects!$A$5:$A$8", "Projects!$E$5:$E$8"],
  );
});

test("the chart reader still takes the same file", async () => {
  const book = await readXlsx(bytes);
  assert.equal(book.error, null);
  assert.deepEqual(
    book.sheets.map((s) => s.name),
    ["Projects", "Orders", "Suppliers", "Summary"],
  );
  assert.equal(book.notOffered, 2);
});

test("array formulas, errors, yes/no, money, units and inline lists", async () => {
  const styles =
    '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="&quot;CHF&quot; #,##0.00"/><numFmt numFmtId="165" formatCode="0.0 &quot;km&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>';
  const book = await readWorkbook(
    small(
      worksheet(
        '<row r="1"><c r="A1" s="1"><v>1234.5</v></c><c r="B1" s="2"><v>12</v></c><c r="C1" t="b"><v>1</v></c><c r="D1" t="e"><f>1/0</f><v>#DIV/0!</v></c></row>' +
          '<row r="2" hidden="1"><c r="A2"><f t="array" ref="A2:B2">A1:B1*2</f><v>2469</v></c><c r="B2"><v>24</v></c></row>',
        '<dataValidations><dataValidation type="list" sqref="E1"><formula1>"Yes,No"</formula1></dataValidation></dataValidations>',
      ),
      { parts: [["xl/styles.xml", styles]], deflate: true },
    ),
  );
  assert.equal(book.error, null);
  const [one] = book.sheets;
  const money = at(one, "A1");
  assert.deepEqual(
    [money.shown, money.format.kind, money.format.currency],
    ["CHF 1,234.50", "currency", "CHF"],
  );
  assert.deepEqual(
    [at(one, "B1").shown, at(one, "B1").format.unit],
    ["12.0 km", "km"],
  );
  assert.deepEqual(
    [at(one, "C1").type, at(one, "C1").value],
    ["boolean", true],
  );
  assert.deepEqual(
    [at(one, "D1").type, at(one, "D1").value],
    ["error", "#DIV/0!"],
  );
  assert.equal(at(one, "A2").formula.array, "A2:B2");
  assert.equal(at(one, "B2").formula.array, "A2:B2");
  assert.deepEqual(one.hiddenRows, [1]);
  assert.deepEqual(one.validations[0].values, ["Yes", "No"]);
});

test("macros, pivot tables, pictures, links and threaded comments are named", async () => {
  const file = small(
    worksheet("", '<hyperlinks><hyperlink ref="A1" r:id="rId9"/></hyperlinks>'),
    {
      parts: [
        ["xl/vbaProject.bin", "not read"],
        [
          "xl/worksheets/_rels/sheet1.xml.rels",
          rels([
            ["rId9", "hyperlink", "https://example.com/a", "External"],
            ["rId2", "drawing", "../drawings/drawing1.xml"],
            ["rId3", "pivotTable", "../pivotTables/pivotTable1.xml"],
            ["rId4", "threadedComment", "../threadedComments/t1.xml"],
          ]),
        ],
        [
          "xl/drawings/drawing1.xml",
          '<xdr:wsDr><xdr:twoCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:row>2</xdr:row></xdr:from><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="Logo"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic></xdr:twoCellAnchor></xdr:wsDr>',
        ],
        [
          "xl/drawings/_rels/drawing1.xml.rels",
          rels([["rId1", "image", "../media/image1.png"]]),
        ],
        [
          "xl/pivotTables/pivotTable1.xml",
          '<pivotTableDefinition name="Totals"><location ref="D1:E4"/><rowFields><field x="0"/></rowFields><dataFields><dataField name="Sum" fld="1"/></dataFields></pivotTableDefinition>',
        ],
        [
          "xl/pivotTables/_rels/pivotTable1.xml.rels",
          rels([["rId1", "pivotCacheDefinition", "../pivotCache/c1.xml"]]),
        ],
        [
          "xl/pivotCache/c1.xml",
          '<pivotCacheDefinition><cacheSource><worksheetSource ref="A1:B9" sheet="One"/></cacheSource><cacheFields><cacheField name="Name"/><cacheField name="Price"/></cacheFields></pivotCacheDefinition>',
        ],
        [
          "xl/threadedComments/t1.xml",
          '<ThreadedComments><threadedComment ref="B2"><text>First</text></threadedComment><threadedComment ref="B2"><text>Reply</text></threadedComment></ThreadedComments>',
        ],
      ],
    },
  );
  const book = await readWorkbook(file);
  assert.equal(book.error, null);
  assert.deepEqual(book.macros, ["xl/vbaProject.bin"]);
  const [one] = book.sheets;
  assert.equal(one.hyperlinks[0].target, "https://example.com/a");
  assert.deepEqual(one.images[0], {
    name: "Logo",
    anchor: { from: { row: 2, column: 1 }, to: null },
    target: "xl/media/image1.png",
    external: false,
  });
  const [pivot] = one.pivotTables;
  assert.deepEqual(
    [pivot.name, pivot.location.ref, pivot.source.ref, pivot.rows],
    ["Totals", "D1:E4", "A1:B9", ["Name"]],
  );
  assert.deepEqual(pivot.values, [
    { name: "Sum", field: "Price", summary: "sum" },
  ]);
  assert.deepEqual(
    [one.comments[0].text, one.comments[0].threaded],
    ["First\nReply", true],
  );
});

test("an inline text cell without its text holds no value", async () => {
  const book = await readWorkbook(
    small(
      worksheet(
        '<row r="1"><c r="A1" t="inlineStr"><f>1</f></c><c r="B1" t="inlineStr"/><c r="C1" t="inlineStr"><is/></c><c r="D1" t="inlineStr"><is><t></t></is></c></row>',
      ),
    ),
  );
  assert.equal(book.error, null);
  const [one] = book.sheets;
  // A formula without a saved result.
  assert.deepEqual(
    [at(one, "A1").type, at(one, "A1").value, at(one, "A1").formula.text],
    ["empty", null, "1"],
  );
  // A plain cell of this kind is no cell at all.
  assert.equal(at(one, "B1"), undefined);
  for (const ref of ["C1", "D1"])
    assert.deepEqual([at(one, ref).type, at(one, ref).value], ["text", ""]);
});

test("a text section is never the section of a negative number", () => {
  const shows = (code, value) => showNumber(value, describeFormat(164, code));
  assert.equal(shows('#,##0 "h";@', -5_000_000), "-5,000,000 h");
  assert.equal(shows('#,##0 "h";@', 5_000_000), "5,000,000 h");
  assert.equal(shows('#,##0 "h";@', 0), "0 h");
  assert.equal(shows('0 "a";"minus "0;@', -3), "minus 3");
  assert.equal(shows('0 "a";"minus "0;@', 0), "0 a");
  assert.equal(shows('0;"@"0', -3), "@3");
  assert.equal(shows("0;\\@0", -3), "@3");
});

const UNREADABLE = "The file is not a readable Excel file.";
const TOO_LARGE = "The workbook is too large to read.";
const row1 = '<row r="1"><c r="A1"><v>1</v></c></row>';

test("hostile files give a sentence", async () => {
  const cases = [
    [
      "entities",
      small(`<!DOCTYPE x [<!ENTITY a "aaaa">]>${worksheet(row1)}`),
      UNREADABLE,
    ],
    [
      "compression ratio",
      small(worksheet(row1 + " ".repeat(4_000_000)), { deflate: true }),
      TOO_LARGE,
    ],
    ["part size", bytes, TOO_LARGE, { maxPartBytes: 2000 }],
    ["total size", bytes, TOO_LARGE, { maxTotalBytes: 8000 }],
    ["entry count", bytes, TOO_LARGE, { maxEntries: 10 }],
    ["cell count", bytes, TOO_LARGE, { maxCells: 100 }],
    ["element length", bytes, TOO_LARGE, { maxElementLength: 100 }],
    ["name length", bytes, UNREADABLE, { maxNameLength: 8 }],
    [
      "entry name",
      small(worksheet(row1), { parts: [["../outside.xml", "x"]] }),
      UNREADABLE,
    ],
    ["not a zip", new TextEncoder().encode("a;b\n1;2\n"), UNREADABLE],
    ["empty", new Uint8Array(), UNREADABLE],
    ["cut sheet", small('<worksheet><sheetData><row r="1">'), UNREADABLE],
  ];
  for (const [label, file, sentence, limits] of cases) {
    const book = await readWorkbook(file, limits);
    assert.equal(book.error, sentence, label);
    assert.deepEqual(book.sheets, [], label);
  }
  // The old container that names an encrypted package inside.
  const locked = await readWorkbook(
    new Uint8Array([
      0xd0,
      0xcf,
      0x11,
      0xe0,
      ...Buffer.from("EncryptedPackage", "utf16le"),
    ]),
  );
  assert.match(locked.error, /password/);
});

test("no damage to the fixture makes the reader throw", async () => {
  for (let at = 0; at < bytes.length; at += 241) {
    for (const file of [bytes.slice(0, at), bytes.slice()]) {
      if (file.length === bytes.length) file[at] ^= 0x3c;
      const book = await readWorkbook(file);
      assert.ok(book.error === null || typeof book.error === "string");
    }
  }
});

test(
  "repeated unclosed tags cost linear time",
  { timeout: 60_000 },
  async () => {
    const started = Date.now();
    const strings = await readWorkbook(
      small(worksheet(row1), {
        parts: [
          [
            "xl/sharedStrings.xml",
            `<sst><si>${"<t>".repeat(400_000)}</si></sst>`,
          ],
        ],
      }),
    );
    assert.equal(strings.error, UNREADABLE);
    const links = await readWorkbook(
      small(worksheet(row1), {
        parts: [
          [
            "xl/worksheets/_rels/sheet1.xml.rels",
            `<Relationships>${"<Relationship ".repeat(200_000)}`,
          ],
        ],
      }),
    );
    assert.equal(links.error, null);
    assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
  },
);

test(
  "100,000 rows are read in seconds, whole or in batches",
  { timeout: 120_000 },
  async () => {
    const rows = [];
    for (let r = 1; r <= 100_000; r += 1)
      rows.push(
        `<row r="${r}"><c r="A${r}" t="inlineStr"><is><t>Item ${r}</t></is></c><c r="B${r}"><v>${r}</v></c><c r="C${r}"><f>B${r}*2</f><v>${r * 2}</v></c></row>`,
      );
    const file = small(worksheet(rows.join("")));
    assert.ok(file.length > 8 * 1024 * 1024);

    let started = Date.now();
    const book = await readWorkbook(file);
    assert.ok(Date.now() - started < 30_000, `${Date.now() - started} ms`);
    assert.equal(book.error, null);
    assert.equal(book.sheets[0].cells.length, 300_000);

    const opened = await openWorkbook(file);
    const sizes = [];
    started = Date.now();
    const read = await opened.readSheet(0, {
      batchRows: 30_000,
      onRows: (batch) => {
        sizes.push(batch.length);
      },
    });
    assert.equal(read.error, null);
    assert.deepEqual(sizes, [30_000, 30_000, 30_000, 10_000]);
    assert.deepEqual(read.sheet.used, { rows: 100_000, columns: 3 });
  },
);

test("a caller can stop early, read again, and keeps its own errors", async () => {
  const opened = await openWorkbook(bytes);
  assert.equal(opened.error, null);
  let seen = 0;
  const first = await opened.readSheet(1, {
    batchRows: 2,
    onRows: () => {
      seen += 1;
      return false;
    },
  });
  assert.equal(first.error, null);
  assert.equal(seen, 1);
  await assert.rejects(
    opened.readSheet(1, {
      onRows: () => {
        throw new Error("mine");
      },
    }),
    /mine/,
  );
  const again = await opened.readSheet(0, {});
  assert.equal(again.sheet.tables[0].name, "tblProjects");
  assert.ok(XLSX_LIMITS.maxCells >= 100_000);
});

// ---- hostile files: work and memory grow linearly and are capped

const one = async (file, limits) => {
  const book = await readWorkbook(file, limits);
  assert.equal(book.error, null);
  return book.sheets[0];
};
const sheetParts = (list) => [
  "xl/worksheets/_rels/sheet1.xml.rels",
  rels(list),
];
/** The bound is far above what one linear pass needs and far below a quadratic one. */
const within = async (ms, run) => {
  const started = Date.now();
  const result = await run();
  assert.ok(Date.now() - started < ms, `${Date.now() - started} ms`);
  return result;
};

test("shared and array formulas are capped by the characters they hand out", async () => {
  const long = "A1+".repeat(400) + "A1";
  const rows = (first) =>
    Array.from(
      { length: 40 },
      (_, r) =>
        `<row r="${r + 1}"><c r="A${r + 1}">${r ? '<f t="shared" si="0"/>' : first}<v>1</v></c></row>`,
    ).join("");
  for (const first of [
    `<f t="shared" si="0" ref="A1:A40">${long}</f>`,
    `<f t="array" ref="A1:A40">${long}</f>`,
  ]) {
    const xml = rows(first);
    const file = small(
      worksheet(
        first.includes("array")
          ? xml.replaceAll('<f t="shared" si="0"/>', "")
          : xml,
      ),
    );
    const capped = await readWorkbook(file, { maxFormulaChars: 10_000 });
    assert.equal(capped.error, TOO_LARGE);
    const read = await one(file);
    assert.equal(read.cells.length, 40);
    assert.equal(
      read.cells[39].formula.text.startsWith(
        first.includes("array") ? "A1+" : "A40+",
      ),
      true,
    );
  }
});

test("a tag full of > in a quoted value is read in one pass", async () => {
  const row = `<row x="${">".repeat(60_000)}"/>`;
  const file = small(worksheet(row.repeat(8)));
  await within(2000, () => one(file));
});

test("CDATA openers without an end are read in one pass", async () => {
  const file = small(
    worksheet('<row r="1"><c r="A1" t="s"><v>0</v></c></row>'),
    {
      parts: [
        [
          "xl/sharedStrings.xml",
          `<sst><si><t>${"<![CDATA[".repeat(120_000)}</t></si></sst>`,
        ],
      ],
    },
  );
  await within(2000, () => readWorkbook(file));
});

test("every list a file can grow has a cap", async () => {
  for (const name of [
    "maxSheets",
    "maxNames",
    "maxStyles",
    "maxHiddenColumns",
    "maxMerges",
    "maxRules",
    "maxComments",
    "maxObjects",
    "maxFields",
    "maxRelationships",
    "maxFormulaChars",
  ]) {
    const book = await readWorkbook(bytes, { [name]: 0 });
    assert.equal(book.error, TOO_LARGE, name);
  }
  const file = small(
    worksheet(
      '<row r="1" hidden="1"/>',
      '<hyperlinks><hyperlink ref="A1" location="A2"/></hyperlinks>',
    ),
  );
  for (const name of ["maxHiddenRows", "maxHyperlinks"])
    assert.equal(
      (await readWorkbook(file, { [name]: 0 })).error,
      TOO_LARGE,
      name,
    );
});

// ---- no wrong or missing facts without an error

test("a text cell without its shared string, and a wrong entry count, are unreadable", async () => {
  const cell = worksheet('<row r="1"><c r="A1" t="s"><v>3</v></c></row>');
  const strings = ["xl/sharedStrings.xml", "<sst><si><t>a</t></si></sst>"];
  for (const file of [small(cell), small(cell, { parts: [strings] })])
    assert.equal((await readWorkbook(file)).error, UNREADABLE);
  for (const change of [-1, 1]) {
    const file = small(worksheet(row1));
    file[file.length - 22 + 10] += change;
    assert.equal((await readWorkbook(file)).error, UNREADABLE);
  }
});

test("a part that does not match its checksum is unreadable", async () => {
  const file = small(worksheet(row1));
  const at = Buffer.from(file).indexOf("<v>1</v>");
  file[at + 3] = "7".charCodeAt(0);
  assert.equal((await readWorkbook(file)).error, UNREADABLE);
  // Chart upload takes what it took before.
  assert.equal((await readXlsx(file)).error, null);
});

const book = (sheets, list, root = "") =>
  zip([
    [
      "xl/workbook.xml",
      `<workbook${root}><sheets>${sheets}</sheets></workbook>`,
    ],
    ["xl/_rels/workbook.xml.rels", rels(list)],
    ["xl/worksheets/sheet1.xml", worksheet(row1)],
  ]);

test("sheets are found by the relationship namespace, and a lost one is an error", async () => {
  const list = [["rId1", "worksheet", "worksheets/sheet1.xml"]];
  for (const namespace of [
    RELS,
    "http://purl.oclc.org/ooxml/officeDocument/relationships",
  ]) {
    const read = await readWorkbook(
      book(
        '<sheet name="One" rel:id="rId1"/>',
        list,
        ` xmlns:rel="${namespace}"`,
      ),
    );
    assert.equal(read.error, null);
    assert.equal(read.sheets[0].cells.length, 1);
  }
  const lost = await readWorkbook(
    book('<sheet name="One" r:id="rId7"/>', list),
  );
  assert.equal(lost.error, UNREADABLE);
});

test("General keeps the number, accounting zero and digit groups show as in Excel", () => {
  const show = (code, value) => showNumber(value, describeFormat(164, code));
  assert.equal(show('General" km"', 12), "12 km");
  assert.equal(describeFormat(164, 'General" km"').unit, "km");
  assert.equal(show("[$-409]General", 5), "5");
  assert.equal(show("General;-General", 5), "5");
  assert.equal(show("General;-General", -5), "-5");
  assert.equal(
    show('_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)', 0),
    "$ -",
  );
  assert.equal(show("000-00-0000", 123456789), "123-45-6789");
  assert.equal(show("000-00-0000", 42), "000-00-0042");
});

const styled = (code, rows) =>
  small(worksheet(rows), {
    parts: [
      [
        "xl/styles.xml",
        `<styleSheet><cellXfs><xf numFmtId="${code}"/></cellXfs></styleSheet>`,
      ],
    ],
  });

test("a negative number in a date format is a number; the 1904 date system", async () => {
  const read = await one(
    styled(14, '<row r="1"><c r="A1"><v>-3</v></c></row>'),
  );
  const [cell] = read.cells;
  assert.deepEqual([cell.type, cell.value, cell.shown], ["number", -3, "-3"]);
  const late = await readWorkbook(
    zip([
      [
        "xl/workbook.xml",
        '<workbook><workbookPr date1904="1"/><sheets><sheet name="One" r:id="rId1"/></sheets></workbook>',
      ],
      [
        "xl/_rels/workbook.xml.rels",
        rels([
          ["rId1", "worksheet", "worksheets/sheet1.xml"],
          ["rId2", "styles", "styles.xml"],
        ]),
      ],
      [
        "xl/styles.xml",
        '<styleSheet><cellXfs><xf numFmtId="14"/></cellXfs></styleSheet>',
      ],
      [
        "xl/worksheets/sheet1.xml",
        worksheet('<row r="1"><c r="A1"><v>1</v></c></row>'),
      ],
    ]),
  );
  assert.equal(late.date1904, true);
  assert.equal(late.sheets[0].cells[0].value, "1904-01-02");
});

test("error bars do not hide a series' own values", () => {
  const ref = (name, f) => `<${name}><numRef><f>${f}</f></numRef></${name}>`;
  const bars = "<errBars><plus><numLit/></plus><val><v>5</v></val></errBars>";
  for (const [group, x, y] of [
    ["barChart", "cat", "val"],
    ["scatterChart", "xVal", "yVal"],
  ]) {
    const chart = readChart(
      `<chartSpace><chart><plotArea><${group}><ser>${bars}${ref(x, "A")}<errBars>${ref(y, "no")}</errBars>${ref(y, "B")}</ser></${group}></plotArea></chart></chartSpace>`,
    );
    assert.deepEqual(
      [chart.series[0].categories, chart.series[0].values],
      ["A", "B"],
    );
  }
});

test("newer charts, chart names without end and every chart of a group", async () => {
  const newer =
    "<chartSpace><chartData/><chart><plotArea><plotAreaRegion/></plotArea></chart></chartSpace>";
  assert.equal(readChart(newer).type, "extended");

  const names = Array.from({ length: 30_000 }, (_, i) => `<x${i}Chart/>`);
  const many = `<chartSpace><chart><plotArea>${names.join("")}</plotArea></chart></chartSpace>`;
  const frame = (id) =>
    `<graphicFrame><cNvPr id="1" name="${id}"/><graphic><chart r:id="${id}"/></graphic></graphicFrame>`;
  const parts = (drawing, list) => ({
    parts: [
      sheetParts([["rId2", "drawing", "../drawings/d.xml"]]),
      [
        "xl/drawings/d.xml",
        `<wsDr><twoCellAnchor>${drawing}</twoCellAnchor></wsDr>`,
      ],
      ["xl/drawings/_rels/d.xml.rels", rels(list)],
      ["xl/charts/c.xml", newer],
      ["xl/charts/many.xml", many],
    ],
  });
  const grouped = await one(
    small(
      worksheet(""),
      parts(`<grpSp>${frame("a")}<grpSp>${frame("b")}</grpSp></grpSp>`, [
        ["a", "chart", "../charts/c.xml"],
        ["b", "chart", "../charts/c.xml"],
      ]),
    ),
  );
  assert.deepEqual(
    grouped.charts.map((c) => [c.name, c.type]),
    [
      ["a", "extended"],
      ["b", "extended"],
    ],
  );
  const endless = small(
    worksheet(""),
    parts(frame("a"), [["a", "chart", "../charts/many.xml"]]),
  );
  const read = await within(5000, () => readWorkbook(endless));
  assert.equal(read.error, TOO_LARGE);
});

test("a thread's writer comes from the people part", async () => {
  const parts = [
    sheetParts([
      ["c", "comments", "../comments1.xml"],
      ["t", "threadedComment", "../threadedComments/t1.xml"],
    ]),
    [
      "xl/comments1.xml",
      '<comments><authors><author>tc={1}</author></authors><commentList><comment ref="A1" authorId="0"><text><t>old</t></text></comment></commentList></comments>',
    ],
    [
      "xl/threadedComments/t1.xml",
      '<ThreadedComments><threadedComment ref="A1" personId="{P}"><text>Hi</text></threadedComment></ThreadedComments>',
    ],
    [
      "xl/persons/person.xml",
      '<personList><person id="{P}" displayName="Ada Ito"/></personList>',
    ],
  ];
  const file = small(worksheet(""), { parts });
  const withPeople = zip([
    [
      "xl/workbook.xml",
      '<workbook><sheets><sheet name="One" r:id="rId1"/></sheets></workbook>',
    ],
    [
      "xl/_rels/workbook.xml.rels",
      rels([
        ["rId1", "worksheet", "worksheets/sheet1.xml"],
        ["rId2", "person", "persons/person.xml"],
      ]),
    ],
    ["xl/worksheets/sheet1.xml", worksheet("")],
    ...parts,
  ]);
  assert.equal((await one(file)).comments[0].author, null);
  assert.equal((await one(withPeople)).comments[0].author, "Ada Ito");
});

test("rules of the newer extension are listed once, and lists there are read", async () => {
  const read = await one(
    small(
      worksheet(
        "",
        '<conditionalFormatting sqref="A1"><cfRule type="dataBar" priority="1"><dataBar/><extLst><ext><x14:id>{1}</x14:id></ext></extLst></cfRule></conditionalFormatting>' +
          '<extLst><ext><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="dataBar" id="{1}"/><xm:sqref>A1</xm:sqref></x14:conditionalFormatting><x14:conditionalFormatting><x14:cfRule type="iconSet" priority="2" id="{2}"><x14:iconSet iconSet="3Stars"/></x14:cfRule><xm:sqref>B1</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext>' +
          '<ext><x14:dataValidations><x14:dataValidation type="list"><x14:formula1><xm:f>Lists!A1:A3</xm:f></x14:formula1><xm:sqref>C1</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>',
      ),
    ),
  );
  assert.deepEqual(
    read.conditionalFormats.map((r) => [r.type, r.ranges[0].ref, r.extension]),
    [
      ["dataBar", "A1", undefined],
      ["iconSet", "B1", true],
    ],
  );
  assert.deepEqual(
    [read.validations[0].source, read.validations[0].ranges[0].ref],
    ["Lists!A1:A3", "C1"],
  );
});

test("every cell of a data table is marked", async () => {
  const read = await one(
    small(
      worksheet(
        '<row r="1"><c r="A1"><f t="dataTable" ref="A1:A2" r1="B1"/><v>1</v></c></row><row r="2"><c r="A2"><v>2</v></c></row>',
      ),
    ),
  );
  assert.deepEqual(
    read.cells.map((c) => c.formula.dataTable),
    ["A1:A2", "A1:A2"],
  );
});

test("UTF-16 parts and old Excel files get their own answer", async () => {
  const wide = Buffer.from("\ufeff<styleSheet/>", "utf16le");
  const file = small(worksheet(row1), { parts: [["xl/styles.xml", wide]] });
  assert.equal((await readWorkbook(file)).error, UNREADABLE);
  const old = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]);
  assert.match((await readWorkbook(old)).error, /old Excel file \(\.xls\)/);
});

test("a long stored formula with function marks is read", async () => {
  const longer = "_xlfn.XLOOKUP(A1,B:B,C:C)+".repeat(380) + "1";
  assert.ok(longer.length > 8192);
  const read = await one(
    small(worksheet(`<row r="1"><c r="A1"><f>${longer}</f></c></row>`)),
  );
  assert.ok(read.cells[0].formula.text.startsWith("XLOOKUP("));
});

test("a size the directory understates does not pass a limit", async () => {
  const file = small(worksheet(row1 + " ".repeat(5000)), { deflate: true });
  const view = new DataView(file.buffer);
  for (let at = 0; at < file.length - 4; at += 1)
    if (view.getUint32(at, true) === 0x02014b50)
      view.setUint32(at + 24, 10, true);
  const read = await readWorkbook(file, { maxPartBytes: 2000 });
  assert.equal(read.error, TOO_LARGE);
});

test("a document type split across two pieces of a part is refused", async () => {
  const open = "<worksheet><sheetData/>";
  for (const cut of [2, 5, 8]) {
    const pad = " ".repeat(65_536 - open.length - cut);
    const file = small(`${open}${pad}<!DOCTYPE x></worksheet>`);
    assert.equal((await readWorkbook(file)).error, UNREADABLE, `${cut}`);
  }
});

test("shared formulas move with $ and whole columns; a table's column formula", async () => {
  assert.equal(
    shiftFormula("$A1+B$2+$C$3+D:D+$E:F+4:$5", 1, 2),
    "$A2+D$2+$C$3+F:F+$E:H+5:$5",
  );
  const read = await one(
    small(worksheet(""), {
      parts: [
        sheetParts([["t", "table", "../tables/t.xml"]]),
        [
          "xl/tables/t.xml",
          '<table name="T" ref="A1:B2"><tableColumns><tableColumn name="a"/><tableColumn name="b"><calculatedColumnFormula>_xlfn.CONCAT(T[[#This Row],[a]])</calculatedColumnFormula></tableColumn></tableColumns></table>',
        ],
      ],
    }),
  );
  assert.equal(read.tables[0].columns[1].formula, "CONCAT(T[[#This Row],[a]])");
});

/** A workbook of `count` sheets; `part(i)` names each one's part, `of(i)` its further parts. */
function many(count, { part = (i) => i, of = () => [], xml, parts = [] } = {}) {
  const numbers = Array.from({ length: count }, (_, i) => i + 1);
  const own = [...new Set(numbers.map(part))];
  return zip(
    [
      [
        "xl/workbook.xml",
        `<workbook><sheets>${numbers.map((i) => `<sheet name="S${i}" sheetId="${i}" r:id="rId${i}"/>`).join("")}</sheets></workbook>`,
      ],
      [
        "xl/_rels/workbook.xml.rels",
        rels(
          numbers.map((i) => [
            `rId${i}`,
            "worksheet",
            `worksheets/sheet${part(i)}.xml`,
          ]),
        ),
      ],
      ...own.flatMap((n) => {
        const list = of(n);
        return [
          [`xl/worksheets/sheet${n}.xml`, xml ?? worksheet("")],
          ...(list.length
            ? [[`xl/worksheets/_rels/sheet${n}.xml.rels`, rels(list)]]
            : []),
        ];
      }),
      ...parts,
    ],
    { deflate: true },
  );
}
const repeated = (type, target, count = 2000) =>
  Array.from({ length: count }, (_, i) => [`r${i}`, type, target]);
const bigComments = [
  "xl/comments1.xml",
  `<comments><authors><author>A</author></authors><commentList>${'<comment ref="A1" authorId="0"><text><t>n</t></text></comment>'.repeat(500)}</commentList></comments>`,
];

test("sheets that share one part are refused at once", async () => {
  for (const count of [50, 1000]) {
    const file = many(count, {
      part: () => 1,
      of: () => repeated("comments", "../comments1.xml"),
      parts: [bigComments],
    });
    await within(10_000, async () => {
      assert.equal((await readWorkbook(file)).error, UNREADABLE);
      assert.equal((await openWorkbook(file)).error, UNREADABLE);
    });
  }
});

test("a part named many times by one sheet is read once", async () => {
  const kinds = [
    ["comments", "../comments1.xml", bigComments],
    [
      "threadedComment",
      "../threaded.xml",
      [
        "xl/threaded.xml",
        `<ThreadedComments>${'<threadedComment ref="B1"><text>t</text></threadedComment>'.repeat(500)}</ThreadedComments>`,
      ],
    ],
    [
      "table",
      "../table.xml",
      ["xl/table.xml", '<table name="T" ref="A1:B2"/>'],
    ],
    [
      "pivotTable",
      "../pivot.xml",
      ["xl/pivot.xml", '<pivotTableDefinition name="P"/>'],
    ],
    [
      "drawing",
      "../drawing.xml",
      [
        "xl/drawing.xml",
        "<wsDr><twoCellAnchor><sp><txBody><a:p><a:r><a:t>x</a:t></a:r></a:p></txBody></sp></twoCellAnchor></wsDr>",
      ],
    ],
  ];
  for (const [type, target, part] of kinds) {
    const file = many(1, {
      of: () => repeated(type, target),
      parts: [part],
    });
    await within(10_000, async () => {
      const read = await readWorkbook(file);
      assert.equal(read.error, null, type);
      const [sheet] = read.sheets;
      const found = {
        comments: sheet.comments,
        threadedComment: sheet.comments,
        table: sheet.tables,
        pivotTable: sheet.pivotTables,
        drawing: sheet.shapes,
      }[type];
      assert.equal(found.length, 1, type);
    });
  }
});

test("a part that many sheets name is refused, not read again", async () => {
  const kinds = [
    ["comments", "../comments1.xml", bigComments],
    ["drawing", "../drawing.xml", ["xl/drawing.xml", "<wsDr/>"]],
    ["table", "../table.xml", ["xl/table.xml", '<table ref="A1:B2"/>']],
    ["pivotTable", "../pivot.xml", ["xl/pivot.xml", "<pivotTableDefinition/>"]],
  ];
  for (const [type, target, part] of kinds) {
    const file = many(1000, {
      of: () => [["r", type, target]],
      parts: [part],
    });
    await within(15_000, async () => {
      assert.equal((await readWorkbook(file)).error, UNREADABLE, type);
    });
    const open = await openWorkbook(file);
    assert.equal((await open.readSheet(0)).error, null, type);
    assert.equal((await open.readSheet(0)).error, null, type);
    assert.equal((await open.readSheet(1)).error, UNREADABLE, type);
  }
});

test("one chart behind the drawings of two sheets is refused", async () => {
  const drawing = (n) => [
    [
      `xl/d${n}.xml`,
      '<wsDr><twoCellAnchor><graphicFrame><c:chart r:id="c"/></graphicFrame></twoCellAnchor></wsDr>',
    ],
    [`xl/_rels/d${n}.xml.rels`, rels([["c", "chart", "chart1.xml"]])],
  ];
  const file = many(2, {
    of: (n) => [["r", "drawing", `../d${n}.xml`]],
    parts: [
      ...drawing(1),
      ...drawing(2),
      ["xl/chart1.xml", "<c:chartSpace><c:barChart/></c:chartSpace>"],
    ],
  });
  assert.equal((await readWorkbook(file)).error, UNREADABLE);
});

test("twenty ordinary sheets pass every limit", async () => {
  const xml = `<worksheet><cols><col min="5" max="16384" hidden="1"/></cols><sheetData>${Array.from(
    { length: 100 },
    (_, i) =>
      `<row r="${i + 1}" hidden="1"><c r="A${i + 1}"><v>1</v></c></row>`,
  ).join(
    "",
  )}</sheetData><mergeCells><mergeCell ref="A1:B1"/></mergeCells><conditionalFormatting sqref="A1"><cfRule type="cellIs" priority="1"/></conditionalFormatting><dataValidations><dataValidation type="list" sqref="A1"/></dataValidations><hyperlinks><hyperlink ref="A1" location="S1!A1"/></hyperlinks></worksheet>`;
  const read = await readWorkbook(many(20, { xml }));
  assert.equal(read.error, null);
  for (const sheet of read.sheets) {
    assert.equal(sheet.hiddenColumns.length, 16_380);
    assert.equal(sheet.hiddenRows.length, 100);
    assert.equal(sheet.merged.length, 1);
  }
});

test("hidden rows and columns are limited per sheet", async () => {
  const xml =
    '<worksheet><cols><col min="1" max="3" hidden="1"/></cols><sheetData><row r="1" hidden="1"/><row r="2" hidden="1"/></sheetData></worksheet>';
  const file = many(5, { xml });
  const limits = { maxHiddenRows: 2, maxHiddenColumns: 3 };
  assert.equal((await readWorkbook(file, limits)).error, null);
  for (const less of [{ maxHiddenRows: 1 }, { maxHiddenColumns: 2 }])
    assert.equal((await readWorkbook(file, less)).error, TOO_LARGE);
});

test("finished array ranges do not fill the list of open ones", async () => {
  const rows = Array.from(
    { length: 1100 },
    (_, i) =>
      `<row r="${i + 1}"><c r="A${i + 1}"><f t="array" ref="A${i + 1}:B${i + 1}">1</f><v>1</v></c></row>`,
  ).join("");
  const read = await readWorkbook(small(worksheet(rows)));
  assert.equal(read.error, null);
  assert.equal(read.sheets[0].cells.length, 1100);
});

test("pads and fills are no date letters", () => {
  const show = (code, ...values) => {
    const format = describeFormat(164, code);
    return [format.kind, ...values.map((v) => showNumber(v, format))];
  };
  assert.deepEqual(
    show(
      '_-* #,##0.00\\ _C_H_F_-;\\-* #,##0.00\\ _C_H_F_-;_-* "-"??\\ _C_H_F_-;_-@_-',
      1234.5,
      -5,
      0,
    ),
    ["number", "1,234.50", "- 5.00", "-"],
  );
  assert.deepEqual(show("_-* #,##0.00 _D_M_-", 1234.5), ["number", "1,234.50"]);
  assert.deepEqual(show("#,##0.00*s", 1234.5), ["number", "1,234.50"]);
  assert.deepEqual(
    show(
      '_-* #,##0.00\\ "€"_-;\\-* #,##0.00\\ "€"_-;_-* "-"??\\ "€"_-;_-@_-',
      1234.5,
      -5,
      0,
    ),
    ["currency", "1,234.50 €", "- 5.00 €", "- €"],
  );
  assert.deepEqual(
    show(
      '_ "CHF"\\ * #,##0.00_ ;_ "CHF"\\ * \\-#,##0.00_ ;_ "CHF"\\ * "-"??_ ;_ @_ ',
      1234.5,
      -5,
      0,
    ),
    ["currency", "CHF  1,234.50", "CHF  -5.00", "CHF  -"],
  );
  for (const code of ["_-yyyy-mm-dd_-", "\\_dd.mm.yyyy", '_"dd.mm.yyyy'])
    assert.equal(describeFormat(164, code).kind, "date", code);
});

test("an empty section shows nothing, and conditions pick a section", () => {
  const show = (code, ...values) =>
    values.map((v) => showNumber(v, describeFormat(164, code)));
  assert.deepEqual(show("#,##0;-#,##0;", 0, 5), ["", "5"]);
  assert.deepEqual(show("0;-0;;@", 0), [""]);
  assert.deepEqual(show("0.00;", -1, 0, 1), ["", "0.00", "1.00"]);
  assert.deepEqual(show('[=1]"Yes";[=0]"No";General', 1, 0, 7), [
    "Yes",
    "No",
    "7",
  ]);
  assert.deepEqual(show('[>=1000]0.0,"k";0', 1500, 5), ["1.5k", "5"]);
});
