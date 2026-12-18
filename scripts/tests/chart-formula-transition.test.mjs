/**
 * DG-596 M3: a chart formula stored in DG-559's language still draws the same values, checked
 * and worked out by DG-559 itself until the conversion (M4) rewrites it; it is shown as its
 * conversion, wrapped for empty cells, and new input is the formula language.
 *
 * Run: node --test scripts/tests/chart-formula-transition.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  computeRows,
  drawnFormula,
  formulaProblems,
  formulaWithKeys,
  storedFormulaFor,
} from "../../src/spec/chart-formula.mjs";
import { CHART_LIMITS } from "../../src/spec/chart-schema.mjs";
import * as dg559 from "../../src/spec/chart-formula-dg559.mjs";

const COLUMNS = [
  { key: "month", label: "Month", type: "text" },
  { key: "region", label: "Region", type: "text" },
  { key: "revenue", label: "Revenue", type: "number" },
  { key: "cost", label: "Net cost", type: "number" },
];

const ROWS = [
  ["Jan", "North", 100, 40],
  ["Jan", "South", 60, null],
  ["Feb", "North", null, 30],
  ["Feb", "South", 80, 20],
  ["Mar", "North", 0, 10],
  ["Mar", "South", 50, 0],
  ["Apr", "North", null, null],
  ["Apr", "South", null, null],
];

/** The computed column's place in a row. */
const RESULT = 4;

/** Stored DG-559 formulas; April's group holds no number at all. */
const OLD_FORMULAS = [
  "revenue - cost",
  "revenue * 2",
  "(revenue + cost) / 2",
  "-revenue",
  "revenue / cost",
  "revenue / total(revenue, month) * 100",
  "revenue / total(revenue) * 100",
  "total(revenue, region)",
  "average(revenue, month)",
  "running(revenue)",
  "running(revenue, region)",
  "previous(revenue)",
  "previous(revenue, region)",
  "revenue - previous(revenue, region)",
  "first(revenue)",
  "first(revenue, region)",
  "round(revenue / 7, 2)",
  "round(revenue / 7)",
  "abs(cost - revenue)",
  "min(revenue, cost, 70)",
  "max(revenue, cost)",
  "previous(revenue) * 2",
  "first(revenue, region) + 1",
  "total(cost, month) + 1",
  "max(previous(revenue, region), 3)",
  "round(previous(revenue, region))",
  "abs(previous(revenue))",
  "running(revenue, region) + 1",
  "revenue / average(revenue, month)",
];

function withFormula(formula) {
  return [
    ...COLUMNS,
    { key: "result", label: "Result", type: "number", formula },
  ];
}

test("every stored DG-559 formula draws the values DG-559 drew", () => {
  for (const formula of OLD_FORMULAS) {
    const columns = withFormula(formula);
    const drawn = computeRows(columns, ROWS).rows.map((row) => row[RESULT]);
    assert.ok(
      drawn.some((value) => typeof value === "number"),
      formula,
    );
    assert.deepEqual(formulaProblems(columns), [], formula);
    assert.notEqual(drawnFormula(formula), formula, formula);
    assert.deepEqual(
      computeRows(columns, ROWS).rows.map((row) => row[RESULT]),
      dg559.computeRows(columns, ROWS).rows.map((row) => row[RESULT]),
      formula,
    );
  }
});

test("the acceptance row: a share of the month's total, in both languages", () => {
  const share = (formula) =>
    computeRows(withFormula(formula), ROWS).rows.map((row) => row[RESULT]);
  const old = dg559
    .computeRows(withFormula("revenue / total(revenue, month) * 100"), ROWS)
    .rows.map((row) => row[RESULT]);
  assert.deepEqual(share("revenue / total(revenue, month) * 100"), old);
  // The language's own form agrees wherever the row's revenue is filled.
  const written = share("{revenue} / SUM(ALLROWS({revenue}, {month})) * 100");
  old.forEach((value, at) => {
    if (ROWS[at][2] !== null) assert.equal(written[at], value, `row ${at}`);
  });
  assert.equal(old[0], 62.5);
});

test("the drawn form of an old formula is wrapped for its empty cells", () => {
  assert.equal(
    drawnFormula("revenue - cost"),
    'IF(OR({revenue} = "", {cost} = ""), "", {revenue} - {cost})',
  );
  assert.equal(
    drawnFormula("revenue * 2"),
    'IF(ISBLANK({revenue}), "", {revenue} * 2)',
  );
  // A previous row that is empty, and a group with no number, left DG-559's result empty.
  assert.equal(
    drawnFormula("revenue - previous(revenue)"),
    'IF(OR({revenue} = "", PREVIOUS({revenue}) = ""), "", {revenue} - PREVIOUS({revenue}))',
  );
  assert.equal(
    drawnFormula("total(cost, month) + 1"),
    'IF(OR(COUNT(ALLROWS({cost}, {month})) = 0, SUM(ALLROWS({cost}, {month})) = ""), "", SUM(ALLROWS({cost}, {month})) + 1)',
  );
  // A formula of the language is drawn as written.
  assert.equal(drawnFormula("{revenue} - {cost}"), "{revenue} - {cost}");
  assert.equal(drawnFormula("revenue -"), null);
});

test("an old formula typed in the editor is stored in the language", () => {
  assert.deepEqual(formulaWithKeys(COLUMNS, "Revenue - [Net cost]"), {
    formula: 'IF(OR({revenue} = "", {cost} = ""), "", {revenue} - {cost})',
    problem: null,
  });
  assert.deepEqual(formulaWithKeys(COLUMNS, "{Revenue} - {Net cost}"), {
    formula: "{revenue} - {cost}",
    problem: null,
  });
});

/** A computed column `ratio` whose cell is an error wherever the net cost is 0. */
const CHAINED = [
  ...COLUMNS,
  { key: "ratio", label: "Ratio", type: "number", formula: "revenue / cost" },
];

/** Old formulas over the chained column: each must give the error before an empty cell. */
const CHAINED_FORMULAS = [
  "running(ratio)",
  "running(ratio, region)",
  "ratio - previous(ratio)",
  "ratio - previous(ratio, region)",
  "previous(ratio) * 2",
  "first(ratio, region) + 1",
  "total(ratio, month)",
  "average(ratio)",
  "ratio / total(revenue, month)",
  "revenue - ratio",
  "max(ratio, revenue)",
  "round(ratio, 2)",
];

/** The computed column's values and its errors, row by row. */
function drawnBy(compute, formula) {
  const columns = [
    ...CHAINED,
    { key: "result", label: "Result", type: "number", formula },
  ];
  const { rows, errors } = compute(columns, ROWS);
  return {
    values: rows.map((row) => row[RESULT + 1]),
    errors: errors
      .filter((error) => error.column === RESULT + 1)
      .map((error) => error.row),
  };
}

test("an error in a column the formula reads comes before an empty cell, as in DG-559", () => {
  // Row 6 (Mar, South) has a net cost of 0, so its ratio is an error.
  const ratio = dg559.computeRows(CHAINED, ROWS);
  assert.ok(ratio.errors.some((error) => error.column === RESULT));
  for (const formula of [...OLD_FORMULAS, ...CHAINED_FORMULAS]) {
    assert.deepEqual(
      drawnBy(computeRows, formula),
      drawnBy(dg559.computeRows, formula),
      formula,
    );
  }
  // The reviewer's case: a running total over an error stays an error only where DG-559 had one.
  const running = drawnBy(computeRows, "running(ratio)");
  assert.ok(running.errors.length > 0);
  assert.ok(running.errors.length < ROWS.length);
});

test("an old formula typed in the editor is stored as the chart draws a stored one", () => {
  for (const [typed, old] of [
    ["Revenue - [Net cost]", "revenue - cost"],
    ["running(Ratio)", "running(ratio)"],
    ["Ratio - previous(Ratio, Region)", "ratio - previous(ratio, region)"],
    ["total(Revenue, Month) + 1", "total(revenue, month) + 1"],
  ]) {
    const { formula, problem } = formulaWithKeys(CHAINED, typed);
    assert.equal(problem, null, typed);
    assert.equal(formula, drawnFormula(old), typed);
    assert.equal(formula, storedFormulaFor(old), typed);
    assert.deepEqual(
      drawnBy(computeRows, formula),
      drawnBy(computeRows, old),
      typed,
    );
  }
});

test("a formula may hold 1000 characters, not one more", () => {
  assert.equal(CHART_LIMITS.formula, 1000);
  const ofLength = (length) =>
    `{revenue}${" + 1".repeat((length - 9) / 4)}`.padEnd(length, " ");
  const fits = ofLength(1000);
  const over = `${fits}1`.replace(/ 1$/, "11");
  assert.equal(fits.length, 1000);
  assert.equal(over.length, 1001);
  const codes = (formula) =>
    formulaProblems([
      ...COLUMNS,
      { key: "result", label: "Result", type: "number", formula },
    ]).map((problem) => problem.code);
  assert.deepEqual(codes(fits), []);
  assert.ok(codes(over).length > 0);
  assert.equal(formulaWithKeys(COLUMNS, fits).problem, null);
  assert.match(
    formulaWithKeys(COLUMNS, over).problem,
    /1,001 characters; the limit is 1,000/,
  );
  // An old formula whose stored form grows past the limit is refused in words, too.
  const old = `revenue - cost${" + 1".repeat(240)}`;
  assert.ok(old.length <= 1000);
  assert.match(
    formulaWithKeys(COLUMNS, old).problem,
    /characters; the limit is 1,000/,
  );
});

/** Columns for the cases where only DG-559 itself draws what DG-559 drew (round 2 review). */
const OWN = [
  { key: "group", label: "Group", type: "text" },
  { key: "revenue", label: "Revenue", type: "number" },
  { key: "cost", label: "Cost", type: "number" },
  { key: "extra", label: "Extra", type: "number" },
];
const OWN_ROWS = [
  ["X", 10, 0, null],
  ["x", 20, 5, null],
  ["X", 1e300, 1e300, 1],
];

/** A table with one stored old formula, as the chart draws it and as DG-559 drew it. */
function bothDraw(formula) {
  const columns = [
    ...OWN,
    { key: "result", label: "Result", type: "number", formula },
  ];
  return [computeRows(columns, OWN_ROWS), dg559.computeRows(columns, OWN_ROWS)];
}

test("a stored old formula with an error beside an empty cell gives DG-559's error, in its words", () => {
  const [drawn, old] = bothDraw("revenue / cost + extra");
  assert.deepEqual(drawn, old);
  assert.deepEqual(drawn.errors, [
    { row: 0, column: 4, message: "Division by 0" },
  ]);
});

test("a stored old total groups text as DG-559 did: X and x are two groups", () => {
  const [drawn, old] = bothDraw("total(revenue, group)");
  assert.deepEqual(drawn, old);
  assert.deepEqual(
    drawn.rows.map((row) => row[4]),
    [1e300, 20, 1e300],
  );
});

test("a stored old round of a number too large gives DG-559's words", () => {
  const [drawn, old] = bothDraw("round(revenue * cost, 2)");
  assert.deepEqual(drawn, old);
  assert.deepEqual(drawn.errors, [{ row: 2, column: 4, message: "Too large" }]);
});

test("an old formula and a formula of the language may read each other", () => {
  const columns = [
    ...OWN,
    {
      key: "share",
      label: "Share",
      type: "number",
      formula: "{revenue} / {cost}",
    },
    { key: "old", label: "Old", type: "number", formula: "share + revenue" },
    { key: "again", label: "Again", type: "number", formula: "{old} * 2" },
  ];
  assert.deepEqual(formulaProblems(columns), []);
  const { rows, errors } = computeRows(columns, OWN_ROWS);
  // The language's error comes into the old formula as an empty cell, as DG-559 drew one; the
  // language then counts that empty cell as 0.
  assert.deepEqual(
    rows.map((row) => row.slice(4)),
    [
      [null, null, 0],
      [4, 24, 48],
      [1, 1e300, 2e300],
    ],
  );
  assert.deepEqual(
    errors.map(({ row, column }) => [row, column]),
    [[0, 4]],
  );
});

test("an old formula DG-559 refused is refused still: it calculates only with number columns", () => {
  const columns = [
    { key: "month", label: "Month", type: "text" },
    { key: "day", label: "Day", type: "date" },
    { key: "revenue", label: "Revenue", type: "number" },
  ];
  for (const formula of [
    "month",
    "(month)",
    "previous(month)",
    "first(day)",
    "round(day, 0)",
    "abs(month)",
    "min(day, revenue)",
  ]) {
    const table = [
      ...columns,
      { key: "result", label: "Result", type: "number", formula },
    ];
    const codes = (problems) => problems.map(({ code }) => code);
    assert.deepEqual(
      codes(formulaProblems(table)),
      codes(dg559.formulaProblems(table)),
      formula,
    );
    assert.deepEqual(
      codes(formulaProblems(table)),
      ["bad-column-type"],
      formula,
    );
  }
});

test("an old formula reading a formula of numbers alone draws it as DG-559 did, its error included", () => {
  const columns = [
    ...OWN,
    { key: "k", label: "K", type: "number", formula: "1/0" },
    { key: "o", label: "O", type: "number", formula: "k + revenue" },
    { key: "t", label: "T", type: "number", formula: "total(k)" },
    { key: "p", label: "P", type: "number", formula: "previous(k)" },
  ];
  assert.deepEqual(
    computeRows(columns, OWN_ROWS),
    dg559.computeRows(columns, OWN_ROWS),
  );
  assert.ok(
    computeRows(columns, OWN_ROWS).errors.some(
      ({ column, message }) => column === 5 && message === "Division by 0",
    ),
  );
});
