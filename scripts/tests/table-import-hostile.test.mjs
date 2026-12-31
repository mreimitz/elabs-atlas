/**
 * DG-592: a stranger's workbook. Every name, value, formula and range is data: the analyser
 * does a bounded amount of work, its result is bounded, and what it says is right.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { columnKey } from "../../src/spec/table-import/columns.mjs";
import { analyseWorkbook } from "../../src/spec/table-import/index.mjs";
import { validateTable } from "../../src/spec/table-source.mjs";
import { escape, makeBook } from "./helpers/table-import-book.mjs";

const LONG = "x".repeat(20_000);
const NAMES = ["__proto__", "constructor", "toString", "=cmd|' /C calc'!A0"];

const dxf =
  '<dxf><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf>';
const validation = (sqref, source) =>
  `<dataValidation type="list" sqref="${sqref}"><formula1>${escape(source)}</formula1></dataValidation>`;
const rule = (sqref, priority) =>
  `<conditionalFormatting sqref="${sqref}"><cfRule type="cellIs" operator="greaterThan" dxfId="0" priority="${priority}"><formula>0</formula></cfRule></conditionalFormatting>`;

const cells = {
  A1: NAMES[0],
  B1: NAMES[1],
  C1: NAMES[2],
  D1: NAMES[3],
  E1: "Long",
  F1: "Bell_x0007_ and_x0000_ nothing",
  A2: "=cmd|' /C calc'!A0",
  B2: "__proto__",
  C2: 1,
  D2: { v: 2, f: `SUM(${"A".repeat(3000)}1:B2)` },
  E2: LONG,
  F2: "@SUM(1+1)",
  A3: `${"a".repeat(5000)}!`,
  B3: "constructor",
  C3: 2,
  D3: { v: 3, f: '"unclosed' },
  E3: "short",
  F3: "-2+3",
};

const book = () =>
  makeBook(
    [
      {
        name: "__proto__",
        cells,
        after:
          `<dataValidations>${validation("B1:B1048576", "constructor")}` +
          `${validation("A1:XFD1048576", "loop")}` +
          `${validation("F3:A2", "'no such sheet'!A1:A9")}` +
          "</dataValidations>" +
          Array.from({ length: 3000 }, (_, i) =>
            rule(i % 2 ? "A1:XFD1048576" : "C3:C2", i + 1),
          ).join(""),
      },
      { name: "constructor", cells: { A1: "Kind", A2: "__proto__" } },
    ],
    {
      dxfs: dxf,
      names:
        '<definedName name="loop">loop</definedName>' +
        '<definedName name="constructor">constructor!$A$2:$A$2</definedName>',
    },
  );

test("names every object has, control characters, long text and rules by the thousand", async () => {
  const plan = await analyseWorkbook(book(), { fileName: "__proto__.xlsx" });
  assert.equal(plan.error, null);
  assert.ok(JSON.stringify(plan).length < 400_000, "a bounded result");
  assert.ok(plan.notBroughtIn.length <= 500);
  assert.match(plan.notBroughtIn.at(-1).what, /^\d+ more$/);
  assert.equal({}.values, undefined);
  assert.equal({}.key, undefined);

  const [table] = plan.tables;
  assert.deepEqual(
    table.columns.map((c) => c.key),
    [
      "proto",
      "constructor_column",
      "tostring",
      "cmd_c_calc_a0",
      "long",
      "bell_and_nothing",
    ],
  );
  assert.deepEqual(
    table.columns.map((c) => c.label),
    [...NAMES, "Long", "Bell and nothing"],
  );
  const [first, second, , formula] = table.columns;
  assert.equal(first.type, "text");
  assert.equal(second.type, "choice");
  assert.deepEqual(second.options, ["__proto__"]);
  assert.equal(second.unfit.count, 1);
  assert.equal(formula.type, "number");
  // Every other rule is on the number column; a table takes five.
  assert.deepEqual(
    table.colours.map((c) => c.rule.key),
    Array(5).fill("tostring"),
  );
  assert.ok(
    plan.notBroughtIn.some((x) =>
      x.why.startsWith("Its choices come from something"),
    ),
  );
  assert.deepEqual(
    validateTable({
      table: 1,
      title: table.title,
      one: table.one,
      columns: table.columns.map(({ key, label, type, options }) => ({
        key,
        label,
        type,
        ...(options ? { options } : {}),
      })),
      views: [{ id: "all", name: "All", kind: "grid" }],
      colours: table.colours.map((c) => c.rule),
    }),
    [],
  );
});

test("Excel tables that span the sheet, lie reversed or overlap", async () => {
  const part = (name, ref) =>
    `<table name="${name}" displayName="${name}" ref="${ref}" headerRowCount="1"><tableColumns><tableColumn id="1" name="constructor"/></tableColumns></table>`;
  const plan = await analyseWorkbook(
    makeBook([
      {
        name: "One",
        cells: { A1: "constructor", A2: 1, B2: 2, XFD1048576: "far" },
        tables: [
          part("Wide", "A1:XFD1048576"),
          part("Again", "A1:B3"),
          part("Back", "D9:C3"),
        ],
      },
    ]),
  );
  assert.equal(plan.error, null);
  assert.deepEqual(
    plan.tables.map((t) => [t.declared, t.columns.length]),
    [["Wide", 200]],
  );
  assert.equal(
    plan.notBroughtIn.filter((x) => x.code === "excel-table").length,
    2,
  );
  assert.ok(
    plan.notBroughtIn.some((x) => x.why === "A table takes 200 columns"),
  );
});

test("thousands of separate blocks", async () => {
  const spread = {};
  for (let i = 0; i < 3000; i += 1) {
    spread[`A${i * 3 + 1}`] = "Name";
    spread[`A${i * 3 + 2}`] = i;
  }
  const plan = await analyseWorkbook(
    makeBook([{ name: "Many", cells: spread }]),
  );
  // Blocks past the sheet's limit are counted, not read.
  assert.ok(
    plan.notBroughtIn.some((x) => x.what === "2800 further blocks on Many"),
  );
  assert.equal(plan.tables.length, 20);
  assert.ok(plan.notBroughtIn.length <= 500);
  assert.ok(
    plan.notBroughtIn.some((x) => x.why === "A workbook takes twenty tables"),
  );
});

test("a key is never a name every object has", () => {
  for (const name of [
    "__proto__",
    "constructor",
    "hasOwnProperty",
    "123",
    "é",
    "",
  ]) {
    const key = columnKey(name, new Set(), new Map());
    assert.match(key, /^[a-z][a-z0-9_]{0,63}$/);
    assert.ok(!(key in {}), name);
  }
});

test("a file that is no workbook gives a sentence", async () => {
  const plan = await analyseWorkbook(new TextEncoder().encode("=cmd|'x'!A0"));
  assert.equal(typeof plan.error, "string");
  assert.deepEqual(plan.tables, []);
});
