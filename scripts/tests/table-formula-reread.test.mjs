/**
 * DG-585 (gap G1): the rule that decides, after a write, which rows the grid reads again so a
 * formula cell shows the server's new value. Pure; no server, no React.
 *
 * Run: node --test scripts/tests/table-formula-reread.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { formulaReread, mergeReread } = (
  await runnerImport(`${root}src/managed/tables/table-formula-reread.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const COLUMNS = [
  { key: "no", label: "Order", type: "text" },
  { key: "days", label: "Days", type: "number" },
  { key: "rate", label: "Day rate", type: "number" },
  { key: "note", label: "Note", type: "text" },
  { key: "cost", label: "Cost", type: "formula", formula: "{days} * {rate}" },
];

test("a write to a column a formula reads re-reads the written rows, each once, in the order written", () => {
  const reread = formulaReread(COLUMNS, [
    { rowId: "r2", key: "days" },
    { rowId: "r1", key: "days" },
    { rowId: "r2", key: "rate" },
  ]);
  assert.deepEqual(reread, {
    rowIds: ["r2", "r1"],
    formulas: ["cost"],
    links: [],
    wholeTable: false,
  });
});

test("a write no formula reads needs no re-read, nor does a table without a formula, nor an empty write", () => {
  assert.equal(formulaReread(COLUMNS, [{ rowId: "r1", key: "note" }]), null);
  assert.equal(
    formulaReread(
      COLUMNS.filter((c) => c.type !== "formula"),
      [{ rowId: "r1", key: "days" }],
    ),
    null,
  );
  assert.equal(formulaReread(COLUMNS, []), null);
});

test("a formula reading another formula follows the write through it; a circle does not loop", () => {
  const columns = [
    ...COLUMNS,
    { key: "vat", label: "With tax", type: "formula", formula: "{cost} * 1.2" },
    { key: "a", label: "A", type: "formula", formula: "{b} + {note}" },
    { key: "b", label: "B", type: "formula", formula: "{a} + 1" },
  ];
  assert.deepEqual(
    formulaReread(columns, [{ rowId: "r1", key: "rate" }])?.formulas,
    ["cost", "vat"],
  );
  assert.deepEqual(
    formulaReread(columns, [{ rowId: "r1", key: "note" }])?.formulas,
    ["a", "b"],
  );
});

test("ALLROWS, directly or through another formula, says the rows not written change too", () => {
  const columns = [
    ...COLUMNS,
    {
      key: "share",
      label: "Share",
      type: "formula",
      formula: "{cost} / SUM(ALLROWS({cost}))",
    },
  ];
  const reread = formulaReread(columns, [{ rowId: "r1", key: "days" }]);
  assert.deepEqual(reread?.formulas, ["cost", "share"]);
  assert.equal(reread?.wholeTable, true);
});

test("a formula reading a lookup or rollup is changed by a write to any link column, as the browser cannot tell which link it follows", () => {
  const columns = [
    { key: "client", label: "Client", type: "link" },
    { key: "city", label: "City", type: "lookup" },
    { key: "other", label: "Other", type: "link" },
    { key: "label", label: "Label", type: "formula", formula: '{city} & "!"' },
  ];
  assert.deepEqual(
    formulaReread(columns, [{ rowId: "r1", key: "other" }])?.formulas,
    ["label"],
  );
  assert.deepEqual(
    formulaReread(
      columns.map((c) => (c.key === "city" ? { ...c, type: "text" } : c)),
      [{ rowId: "r1", key: "other" }],
    )?.formulas,
    [],
  );
});

test("a written link is read again with the columns shown through it and the added-up ones, not those shown through another link", () => {
  const columns = [
    { key: "supplier", label: "Supplier", type: "link", table: "ws/s" },
    { key: "phone", label: "Phone", type: "lookup", via: "supplier" },
    { key: "client", label: "Client", type: "link", table: "ws/c" },
    { key: "city", label: "City", type: "lookup", via: "client" },
    { key: "days", label: "Days", type: "rollup", table: "ws/d", agg: "sum" },
  ];
  assert.deepEqual(formulaReread(columns, [{ rowId: "r1", key: "supplier" }]), {
    rowIds: ["r1"],
    formulas: ["phone", "days"],
    links: ["supplier"],
    wholeTable: false,
  });
});

test("mergeReread takes the row a typed name was found as, and leaves a name typed since", () => {
  const read = [
    {
      id: "r-1",
      version: 3,
      cells: { supplier: [{ id: "s-1", text: "Brightline" }] },
    },
  ];
  const row = (typed) => [
    { id: "r-1", version: 2, cells: { supplier: typed } },
  ];
  assert.deepEqual(
    mergeReread(row("brightline"), read, [], ["supplier"])[0].cells,
    read[0].cells,
  );
  const since = row("Cobalt Systems");
  assert.equal(mergeReread(since, read, [], ["supplier"]), since);
});

// Revert note: without `mergeReread` (table-formula-reread.ts) the import is undefined and every
// assertion throws; without its version check row r-2 (re-read at version 1, loaded at 2) takes
// 99; without its formula-only rule r-1's typed "days" becomes the re-read 1.
test("mergeReread lays in only the formula cells, only from a row at least as new, and keeps the loaded rows when nothing changes", () => {
  const loaded = [
    { id: "r-1", version: 2, cells: { days: 7, cost: 6 } },
    { id: "r-2", version: 2, cells: { days: 5, cost: 10 } },
    { id: "r-3", version: 1, cells: { days: 1, cost: 2 } },
  ];
  const next = mergeReread(
    loaded,
    [
      { id: "r-1", version: 2, cells: { days: 1, cost: 14 } },
      { id: "r-2", version: 1, cells: { days: 5, cost: 99 } },
      { id: "r-9", version: 5, cells: { cost: 1 } },
    ],
    ["cost"],
  );
  assert.deepEqual(next, [
    { id: "r-1", version: 2, cells: { days: 7, cost: 14 } },
    loaded[1],
    loaded[2],
  ]);
  assert.equal(next[1], loaded[1]);
  // A formula cell the server now leaves empty is cleared.
  assert.deepEqual(
    mergeReread(
      loaded,
      [{ id: "r-3", version: 1, cells: { days: 1 } }],
      ["cost"],
    )[2],
    { id: "r-3", version: 1, cells: { days: 1 } },
  );
  // Nothing new: the very same array.
  assert.equal(
    mergeReread(
      loaded,
      [{ id: "r-3", version: 1, cells: { cost: 2 } }],
      ["cost"],
    ),
    loaded,
  );
});
