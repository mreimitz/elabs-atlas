/**
 * DG-592 (D1): a CSV file read as a workbook of one sheet and one table. Each test names the
 * revert that must make it fail; all are reverts in src/spec/table-import/csv.mjs.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  analyseCsv,
  openCsv,
  recordReader,
} from "../../src/spec/table-import/csv.mjs";
import { importValue } from "../../src/spec/table-import/index.mjs";

const utf8 = (text) => new TextEncoder().encode(text);
const lines = (...rows) => utf8(rows.join("\r\n"));
const read = async (bytes, fileName = "stock-list.csv") => {
  const { plan, reading } = await analyseCsv(bytes, { fileName });
  assert.equal(plan.error, null);
  return { plan, reading, table: plan.tables[0] };
};
const types = (table) => table.columns.map(({ type }) => type);

/** The values of one column as the table would keep them. */
async function values(bytes, at) {
  const { table } = await read(bytes);
  const book = await openCsv(bytes);
  const out = [];
  await book.readSheet(0, {
    onRows: (rows) => {
      for (const { row, cells } of rows)
        if (row >= table.rows.first)
          out.push(
            importValue(
              cells.find((cell) => cell.column === at),
              table.columns[at],
            ).value,
          );
    },
  });
  return out;
}

// Revert: `separatorOf` always gives a comma.
test("the separator is found: comma, semicolon, tab, pipe, or the one the file names", async () => {
  for (const separator of [",", ";", "\t", "|"]) {
    const { table, reading } = await read(
      lines(
        ["Name", "Town", "Count"].join(separator),
        ["Ada", "Bern", "1"].join(separator),
        ["Bea", "Basel", "2"].join(separator),
      ),
    );
    assert.equal(reading.separator, separator);
    assert.deepEqual(
      table.columns.map(({ label, type }) => [label, type]),
      [
        ["Name", "text"],
        ["Town", "text"],
        ["Count", "number"],
      ],
    );
  }
  const named = await read(lines("sep=|", "a,b|c", "d,e|f"));
  assert.equal(named.reading.separator, "|");
  assert.deepEqual(
    named.table.columns.map(({ label }) => label),
    ["a,b", "c"],
  );
  // Decimal commas do not outvote the semicolons around them.
  const decimals = await read(lines("a;b", "1,5;2,5", "3,5;4,5"));
  assert.equal(decimals.reading.separator, ";");
});

// Revert: `encodingOf` always gives "utf-8".
test("the encoding is found: UTF-8 with and without its mark, UTF-16, Windows-1252", async () => {
  const text = "Ort;Zahl\r\nZürich;1\r\nGenève;2";
  const wide = (little) => {
    const bytes = new Uint8Array(2 + text.length * 2);
    const view = new DataView(bytes.buffer);
    view.setUint16(0, 0xfeff, little);
    for (let at = 0; at < text.length; at += 1)
      view.setUint16(2 + at * 2, text.charCodeAt(at), little);
    return bytes;
  };
  const files = {
    "utf-8": utf8(text),
    "utf-8 marked": utf8(`\ufeff${text}`),
    "utf-16le": wide(true),
    "utf-16be": wide(false),
    "windows-1252": Uint8Array.from(text, (letter) => letter.charCodeAt(0)),
  };
  for (const [name, bytes] of Object.entries(files)) {
    const { reading, table } = await read(bytes);
    assert.equal(reading.encoding, name.split(" ")[0], name);
    assert.equal(table.columns[0].label, "Ort", name);
    assert.deepEqual(await values(bytes, 0), ["Zürich", "Genève"], name);
  }
});

// Revert: state QUOTED is forgotten at the end of a piece, or `skipLf` is left out.
test("quotes and line ends, wherever the file is cut in pieces", () => {
  const text = 'a,"b ""x"", c"\r\n"two\r\nlines",5" tube\rlast,\n\n"",end';
  const expected = [
    ["a", 'b "x", c'],
    ["two\r\nlines", '5" tube'],
    ["last", ""],
    [""],
    ["", "end"],
  ];
  for (let size = 1; size <= text.length; size += 1) {
    const reader = recordReader(",");
    const records = [];
    for (let at = 0; at < text.length; at += size)
      records.push(...reader.push(text.slice(at, at + size)));
    records.push(...reader.end());
    assert.deepEqual(records, expected, `pieces of ${size}`);
  }
});

// Revert: `decide` takes a point as the start of decimals in every column.
test("decimal comma or point is decided for each column", async () => {
  const bytes = lines(
    "Name;Swiss;German;Plain",
    "a;1'234.50;1.234,50;12",
    "b;2.5;2,5;7",
    "c;3.25;1.234;8",
  );
  const { table, reading } = await read(bytes);
  assert.deepEqual(types(table), ["text", "number", "number", "number"]);
  assert.deepEqual(
    reading.columns.map(({ decimal }) => decimal),
    [null, "point", "comma", null],
  );
  assert.deepEqual(await values(bytes, 1), [1234.5, 2.5, 3.25]);
  // "1.234" alone could be either; its column says it is a thousand.
  assert.deepEqual(await values(bytes, 2), [1234.5, 2.5, 1234]);
});

// Revert: `cellOf` takes an amount written the other way than its column.
test("one amount written the other way than its column does not fit, and is not misread", async () => {
  const most = Array.from({ length: 30 }, (_, at) => `a;${at},5`);
  const { table, reading } = await read(lines("Name;Amount", ...most, "b;1.5"));
  assert.equal(reading.columns[1].decimal, "comma");
  assert.equal(table.columns[1].type, "number");
  assert.equal(table.columns[1].unfit.count, 1);
});

// Revert: an unclear column is read with a point and says nothing.
test("numbers that can be read two ways say so", async () => {
  const alone = lines("Name;Amount", "a;1.234", "b;5.678");
  const first = await read(alone);
  assert.equal(first.table.columns[1].type, "text");
  assert.equal(first.reading.columns[1].unclear, "numbers");
  assert.match(first.reading.columns[1].words, /“1\.234” can be/);
  assert.deepEqual(await values(alone, 1), ["1.234", "5.678"]);

  const helped = lines("Name;Amount;Rate", "a;1.234;2,5", "b;5.678;3,5");
  const second = await read(helped);
  assert.equal(second.reading.columns[1].unclear, "numbers");
  assert.equal(second.reading.columns[1].decimal, "comma");
  assert.deepEqual(await values(helped, 1), [1234, 5678]);

  const mixed = await read(lines("Name;Amount", "a;1,5", "b;2.5", "c;3.5"));
  assert.equal(mixed.reading.columns[1].unclear, "numbers-mixed");
  assert.equal(mixed.table.columns[1].type, "text");
});

// Revert: `CODE` is left out of `look`.
test("a code with leading zeros stays text, with every code of its column", async () => {
  const bytes = lines("Code,Count", "0042,1", "1200,2", "0007,0", "8,0.5");
  const { table } = await read(bytes);
  assert.deepEqual(types(table), ["text", "number"]);
  assert.deepEqual(await values(bytes, 0), ["0042", "1200", "0007", "8"]);
  // One such code is enough: its column holds codes, not numbers.
  const one = lines("Code", "0042", ...Array.from({ length: 9 }, (_, n) => n));
  assert.deepEqual(types((await read(one)).table), ["text"]);
  // More digits than a number keeps: an account number.
  const long = lines(
    "Account,x",
    "1234567890123456789,1",
    "9876543210987654321,2",
  );
  assert.deepEqual(await values(long, 0), [
    "1234567890123456789",
    "9876543210987654321",
  ]);
});

// Reverts: `facts.plus` in `decide` (the sign is lost); `!written` beside it.
test("a whole number with a plus sign stays text, an amount with one does not", async () => {
  const phones = lines(
    "Phone;Change;Share",
    "+491701234567;+5.5;+5 %",
    "491709876543;+3;-2 %",
    "+4930123456;-2.1;+10 %",
  );
  const { table, reading } = await read(phones);
  assert.deepEqual(types(table), ["text", "number", "number"]);
  assert.match(reading.columns[0].words, /plus sign, so it stays text/);
  assert.deepEqual(await values(phones, 0), [
    "+491701234567",
    "491709876543",
    "+4930123456",
  ]);
  assert.deepEqual(await values(phones, 1), [5.5, 3, -2.1]);
  assert.deepEqual(await values(phones, 2), [5, -2, 10]);
});

// Reverts: the order `either` in `dayOf` and in `cellOf`.
test("a date whose day and month are the same number decides and asks nothing", async () => {
  const same = lines("Day;n", "05/05/2027;1", "12/12/2026;2");
  const only = await read(same);
  assert.equal(only.table.columns[0].type, "date");
  assert.equal(only.reading.columns[0].unclear, null);
  assert.deepEqual(await values(same, 0), ["2027-05-05", "2026-12-12"]);
  const iso = lines("Day;n", "05/05/2027;1", "2026-12-31;2");
  assert.deepEqual(await values(iso, 0), ["2027-05-05", "2026-12-31"]);
  const monthFirst = lines("Day;n", "05/05/2027;1", "04/13/2027;2");
  assert.deepEqual(await values(monthFirst, 0), ["2027-05-05", "2027-04-13"]);
  // Beside a date that says nothing either, that one is named, and the column stays text.
  const open = await read(lines("Day;n", "05/05/2027;1", "03/04/2027;2"));
  assert.equal(open.reading.columns[0].unclear, "dates");
  assert.match(open.reading.columns[0].words, /“03\/04\/2027”/);
});

// Revert: an unclear date is read with the day first.
test("dates: the column decides the order, and nothing is guessed", async () => {
  const iso = lines("Day;n", "2027-03-04;1", "2027-12-31;2");
  assert.equal((await read(iso)).table.columns[0].type, "date");
  const dayFirst = lines("Day;n", "03/04/2027;1", "13/04/2027;2");
  const first = await read(dayFirst);
  assert.equal(first.reading.columns[0].order, "day-first");
  assert.deepEqual(await values(dayFirst, 0), ["2027-04-03", "2027-04-13"]);
  const monthFirst = lines("Day;n", "03/04/2027;1", "04/13/2027;2");
  assert.deepEqual(await values(monthFirst, 0), ["2027-03-04", "2027-04-13"]);
  const points = lines("Day;n", "3.4.2027;1", "5.6.2027;2");
  assert.deepEqual(await values(points, 0), ["2027-04-03", "2027-06-05"]);

  const unclear = lines("Day;n", "03/04/2027;1", "05/06/2027;2");
  const open = await read(unclear);
  assert.equal(open.table.columns[0].type, "text");
  assert.equal(open.reading.columns[0].unclear, "dates");
  assert.match(open.reading.columns[0].words, /“03\/04\/2027”/);
  const both = await read(lines("Day;n", "13/04/2027;1", "04/13/2027;2"));
  assert.equal(both.reading.columns[0].unclear, "dates-mixed");
  // No such day.
  assert.equal(
    (await read(lines("Day;n", "2027-02-30;1"))).table.columns[0].type,
    "text",
  );
});

// Revert: the whole-file table is not declared, so the analyser finds its own blocks.
test("one sheet and one table, whatever gaps the file has", async () => {
  const { plan, table, reading } = await read(
    lines("Name,,Count", "a,,1", "", ",,", "b,x,2", "c"),
  );
  assert.equal(plan.sheets.length, 1);
  assert.equal(plan.tables.length, 1);
  assert.equal(plan.name, "Stock list");
  assert.equal(table.title, "Stock list");
  assert.equal(table.declared, null);
  assert.equal(table.rows.count, 3);
  assert.deepEqual(
    table.columns.map(({ label }) => label),
    ["Name", "Column B", "Count"],
  );
  assert.equal(reading.header, true);
  assert.equal(plan.notBroughtIn.length, 0);
});

// Revert: `hasHeader` always says yes, or takes no year as a heading.
test("a first line of values is a row, a line of years is a heading", async () => {
  const bare = await read(lines("a,1", "b,2"));
  assert.equal(bare.reading.header, false);
  assert.equal(bare.table.rows.count, 2);
  const years = await read(lines("Name,2026,2027", "a,10,20", "b,30,40"));
  assert.equal(years.reading.header, true);
  assert.deepEqual(
    years.table.columns.map(({ label }) => label),
    ["Name", "2026", "2027"],
  );
});

// Revert: `cellOf` leaves out the unit.
test("percentages, currencies and yes or no", async () => {
  const bytes = lines(
    "a;Share;Price;Done",
    "x;12,5 %;€ 3,50;TRUE",
    "y;7 %;€ 4,00;FALSE",
  );
  const { table } = await read(bytes);
  assert.deepEqual(
    table.columns.map(({ type, unit }) => [type, unit]),
    [
      ["text", null],
      ["number", "%"],
      ["number", "€"],
      ["check", null],
    ],
  );
  assert.deepEqual(await values(bytes, 1), [12.5, 7]);
  assert.deepEqual(await values(bytes, 3), [true, false]);
});

// Revert: a formula in a text file is handed over as one.
test("a formula in a CSV file is only text", async () => {
  const bytes = lines("a,b", '=1+1,"=HYPERLINK(""x"")"', "=2,y");
  assert.deepEqual(await values(bytes, 0), ["=1+1", "=2"]);
});

// Revert: `end` gives back what an open quotation mark took; `encodingOf` takes zero bytes.
test("a broken, an empty and another file each say so in a plain sentence", async () => {
  const said = async (bytes) => (await analyseCsv(bytes)).plan.error;
  assert.equal(
    await said(lines("a,b", 'x,"never closed', "more")),
    "The quotation mark opened in line 2 is not closed.",
  );
  assert.equal(await said(utf8("")), "The file is empty.");
  assert.equal(await said(utf8("\r\n")), "The file is empty.");
  assert.equal(
    await said(Uint8Array.of(0x50, 0x4b, 3, 4, 0, 0, 0)),
    "The file is not a readable CSV file.",
  );
});

// Revert: `readSheet` collects every row before it hands them over.
test("rows come in batches and reading stops when asked", async () => {
  const many = utf8(
    `n,word\n${Array.from({ length: 50_000 }, (_, n) => `${n},w${n % 7}`).join("\n")}`,
  );
  const book = await openCsv(many);
  let largest = 0;
  let calls = 0;
  await book.readSheet(0, {
    batchRows: 500,
    onRows: (rows) => {
      calls += 1;
      largest = Math.max(largest, rows.length);
      return calls < 3;
    },
  });
  assert.deepEqual([calls, largest], [3, 500]);
  const { table } = await read(many);
  assert.equal(table.rows.count, 50_000);
});
