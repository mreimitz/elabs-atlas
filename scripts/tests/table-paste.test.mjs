/**
 * DG-585 (slice: grid editing): what a typed or pasted value becomes. A value that does not fit is
 * kept as typed and marked, never skipped or refused; the marked cell shows a question-mark icon
 * with the reason as its tooltip; the words after a batch are the spec's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const paste = await load("src/managed/tables/table-paste.ts");
const editors = await load("src/managed/tables/table-cell-editors.tsx");

const col = (type, extra = {}) => ({ key: "k", label: "K", type, ...extra });

test("numbers are read the way the server reads them, anything else stays as typed", () => {
  const number = col("number");
  assert.equal(paste.parseCellText(number, "5"), 5);
  assert.equal(paste.parseCellText(number, " 12.5 "), 12.5);
  assert.equal(paste.parseCellText(number, "1e3"), 1000);
  assert.equal(paste.parseCellText(number, "x"), "x");
  assert.equal(paste.parseCellText(number, "5 days"), "5 days");
  assert.equal(paste.parseCellText(number, "  "), null);
  assert.equal(paste.cellFits(number, 5), true);
  assert.equal(paste.cellFits(number, "x"), false);
});

test("dates take YYYY-MM-DD and the dotted form; an impossible date stays as typed", () => {
  const date = col("date");
  assert.equal(paste.parseCellText(date, "2027-01-20"), "2027-01-20");
  assert.equal(paste.parseCellText(date, "20.01.2027"), "2027-01-20");
  assert.equal(paste.parseCellText(date, "5.3.2027"), "2027-03-05");
  assert.equal(paste.parseCellText(date, "31.02.2027"), "31.02.2027");
  assert.equal(paste.parseCellText(date, "soon"), "soon");
  assert.equal(paste.cellFits(date, "2027-02-30"), false);
});

test("checks take yes and no words; choices take their option in any case, a new word stays as typed", () => {
  const check = col("check");
  assert.equal(paste.parseCellText(check, "Yes"), true);
  assert.equal(paste.parseCellText(check, "nein"), false);
  assert.equal(paste.parseCellText(check, "maybe"), "maybe");
  const choice = col("choice", { options: ["Open", "Done"] });
  assert.equal(paste.parseCellText(choice, "done"), "Done");
  assert.equal(paste.parseCellText(choice, "Blocked"), "Blocked");
  assert.equal(paste.cellFits(choice, "Blocked"), false);
  assert.equal(paste.cellFits(choice, "Done"), true);
});

test("what a misfit is stored as, and why it is marked", () => {
  const number = col("number");
  assert.deepEqual(paste.storedCell(number, "x"), { v: "x", bad: true });
  assert.equal(paste.storedCell(number, 5), 5);
  assert.equal(paste.storedCell(number, null), null);
  assert.equal(paste.isMarkedCell({ v: "x", bad: true }), true);
  assert.equal(paste.isMarkedCell({ v: "x" }), false);
  assert.equal(
    paste.markedReason(number),
    "This is not a number. It is kept as typed.",
  );
});

test("a marked cell shows its text with a question-mark icon whose tooltip is the reason", () => {
  const number = col("number");
  const marked = renderToStaticMarkup(
    h(editors.CellView, { column: number, raw: { v: "soon", bad: true } }),
  );
  assert.match(marked, /data-slot="table-marked-cell"/);
  assert.match(marked, /soon/);
  assert.match(
    marked,
    /<title>This is not a number\. It is kept as typed\.<\/title>/,
  );
  const plain = renderToStaticMarkup(
    h(editors.CellView, { column: number, raw: 5 }),
  );
  assert.doesNotMatch(plain, /table-marked-cell|<title>/);
  assert.equal(editors.gridValue(number, { v: "soon", bad: true }), "soon");
  assert.equal(editors.gridValue(number, 5), 5);
  assert.equal(editors.gridValue(col("check"), true), true);
});

test("the words after a batch: cleared, pasted with the marked count, filled", () => {
  assert.equal(paste.batchMessage("clear", 4, 0), "4 cells cleared");
  assert.equal(paste.batchMessage("clear", 1, 0), "1 cell cleared");
  assert.equal(paste.batchMessage("paste", 12, 1), "12 cells pasted, 1 marked");
  assert.equal(paste.batchMessage("paste", 12, 0), "12 cells pasted");
  assert.equal(paste.batchMessage("fill", 3, 0), "3 cells filled");
  assert.equal(paste.batchMessage("edit", 1, 0), null);
});

test("read-only for a reader, editable by type for an editor; worked-out columns are never editable", () => {
  const columns = [
    col("text", { key: "a" }),
    col("number", { key: "b" }),
    col("choice", { key: "c", options: ["Open"] }),
    col("check", { key: "d" }),
    col("formula", { key: "e" }),
    col("lookup", { key: "f" }),
    col("person", { key: "g" }),
  ];
  const reader = editors.gridColumns(columns, false);
  assert.equal(reader.length, 7, "no tick column for a reader");
  assert.ok(reader.every((c) => c.meta.editable === false));
  const editor = editors.gridColumns(columns, true);
  assert.equal(editor.length, 8, "a tick column leads");
  const byId = Object.fromEntries(editor.slice(1).map((c) => [c.id, c.meta]));
  assert.deepEqual(
    Object.entries(byId).map(([id, m]) => [id, m.editable]),
    [
      ["a", true],
      ["b", true],
      ["c", true],
      ["d", true],
      ["e", false],
      ["f", false],
      // A person cell is editable: its picker opens over it, and paste or fill reach it.
      ["g", true],
    ],
  );
  // Typed, not the library's unfiltered list: the text is matched to the first option.
  assert.equal(byId.c.editor, "text");
  assert.equal(byId.c.options, undefined);
  assert.equal(byId.d.editor, "checkbox");
  // The grid's own parser would skip a misfit; this one keeps it as typed.
  assert.equal(byId.b.parse("x"), "x");
  assert.equal(byId.b.parse("5"), 5);
});

const isText = (c) => c.type === "text" || c.type === "number";

test("typing in a choice cell takes the first match: exact, then starts with, then contains; no match is marked", () => {
  const choice = col("choice", { options: ["Open", "Opened late", "Done"] });
  assert.equal(paste.parseCellText(choice, "open", "typed"), "Open");
  assert.equal(paste.parseCellText(choice, "op", "typed"), "Open");
  assert.equal(paste.parseCellText(choice, "late", "typed"), "Opened late");
  assert.equal(paste.parseCellText(choice, "Blocked", "typed"), "Blocked");
  assert.equal(
    paste.cellFits(choice, paste.parseCellText(choice, "Blocked", "typed")),
    false,
  );
});

test("lines of a paste below the last row become new rows, counted in the one message", () => {
  const columns = [
    { key: "no", label: "Order", type: "text" },
    { key: "days", label: "Days", type: "number" },
  ];
  const rows = [{ id: "r-1" }, { id: "r-2" }];
  const text = "A\t1\nB\t2\nC\t3\nD\tmany\n";
  // Pasted at the second row: one line fits (A), three fall below.
  const found = paste.pasteOverflow(
    text,
    rows,
    columns,
    { rowId: "r-2", columnId: "no" },
    isText,
  );
  assert.deepEqual(found.cellsList, [
    { no: "B", days: 2 },
    { no: "C", days: 3 },
    { no: "D", days: "many" },
  ]);
  assert.equal(found.cells, 6);
  assert.equal(found.marked, 1);
  assert.equal(
    paste.batchMessage("paste", 1 + found.cells, 1 + found.marked),
    "7 cells pasted, 2 marked",
  );
  // Nothing below the last row, or no selected cell: no rows.
  assert.equal(
    paste.pasteOverflow(
      "A\t1",
      rows,
      columns,
      { rowId: "r-1", columnId: "no" },
      isText,
    ),
    null,
  );
  assert.equal(paste.pasteOverflow(text, rows, columns, null, isText), null);
  // A paste starting at the second column fills from there.
  const right = paste.pasteOverflow(
    "9\n8",
    [{ id: "r-1" }],
    columns,
    { rowId: "r-1", columnId: "days" },
    isText,
  );
  assert.deepEqual(right.cellsList, [{ days: 8 }]);
  assert.equal(paste.MAX_ROWS_PER_REQUEST, 500);
});

test("a quoted pasted cell keeps its tabs, line breaks and quotes and stays one cell (red P7)", () => {
  // Spreadsheets quote a cell holding a line break; the grid writes it as one cell, so the lines
  // below the last row and their count must read it the same way.
  assert.deepEqual(paste.splitPasted('"Two\nlines"\tx'), [["Two\nlines", "x"]]);
  assert.deepEqual(paste.splitPasted('"a\tb"\t"e ""q"""\r\nz\n'), [
    ["a\tb", 'e "q"'],
    ["z"],
  ]);
  // Unquoted text reads as before: one trailing line break adds no line, an empty paste is one
  // empty cell.
  assert.deepEqual(paste.splitPasted("A\t1\nB\t2\n"), [
    ["A", "1"],
    ["B", "2"],
  ]);
  assert.deepEqual(paste.splitPasted(""), [[""]]);
  assert.deepEqual(paste.splitPasted("a\n\nb"), [["a"], [""], ["b"]]);
  const columns = [
    { key: "no", label: "Order", type: "text" },
    { key: "note", label: "Note", type: "text" },
  ];
  // Pasted at the last row: the first line fills it, the second (with a line break inside its
  // quoted note) becomes exactly one new row.
  const found = paste.pasteOverflow(
    'A\tfirst\nB\t"two\nlines"\n',
    [{ id: "r-1" }],
    columns,
    { rowId: "r-1", columnId: "no" },
    isText,
  );
  assert.deepEqual(found.cellsList, [{ no: "B", note: "two\nlines" }]);
  assert.equal(found.cells, 2);
});

test("a cell kept offline shows a not-saved mark with its reason", () => {
  const markup = renderToStaticMarkup(
    h(editors.CellView, { column: col("text"), raw: "kept", unsaved: true }),
  );
  assert.match(markup, /data-slot="table-unsaved-cell"/);
  assert.match(markup, /Not saved yet/);
  assert.match(markup, /kept/);
});

test("a pasted choice word must match exactly: a near word stays as typed and is counted as marked; a typed one takes the first match", () => {
  const choice = col("choice", { options: ["Open", "Done"] });
  // Typed: "op" takes "Open".
  assert.equal(paste.parseCellText(choice, "op", "typed"), "Open");
  // Pasted: "pen" is not changed into "Open"; "open" (case only) still matches.
  assert.equal(paste.parseCellText(choice, "pen", "pasted"), "pen");
  assert.equal(paste.parseCellText(choice, "op", "pasted"), "op");
  assert.equal(paste.parseCellText(choice, "open", "pasted"), "Open");
  // A path that forgets to say is strict.
  assert.equal(paste.parseCellText(choice, "pen"), "pen");
  const columns = [
    { key: "c", label: "C", type: "choice", options: ["Open", "Done"] },
  ];
  const found = paste.pasteOverflow(
    "x\npen\nDone\n",
    [{ id: "r-1" }],
    columns,
    { rowId: "r-1", columnId: "c" },
    () => true,
  );
  assert.deepEqual(found.cellsList, [{ c: "pen" }, { c: "Done" }]);
  assert.equal(
    paste.batchMessage("paste", found.cells, found.marked),
    "2 cells pasted, 1 marked",
  );
});
