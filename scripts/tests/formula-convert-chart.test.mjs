/**
 * DG-596 (decision 48): old chart formulas (DG-559) in the Atlas formula language.
 *
 * Run: node --test scripts/tests/formula-convert-chart.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  computeRows,
  formulaProblems,
} from "../../src/spec/chart-formula-dg559.mjs";
import { CHART_LIMITS } from "../../src/spec/chart-schema.mjs";
import {
  check,
  convertChartFormula,
  parse,
  tokenize,
  wrapForEmpties,
} from "../../src/spec/formula/index.mjs";

/** The new formula's problems in a chart that holds every column it names. */
function problemsInChart(formula) {
  const { ast, diagnostics } = parse(formula);
  const names = tokenize(formula)
    .filter((token) => token.type === "ref")
    .map((token) => token.text.slice(1, -1))
    .map((key) => ({ key, label: key, type: "number" }));
  return [...diagnostics, ...check(ast, { kind: "chart", names })];
}

test("the table of decision 48", () => {
  const table = {
    "revenue - cost": "{revenue} - {cost}",
    "total(x)": "SUM(ALLROWS({x}))",
    "total(x, g)": "SUM(ALLROWS({x}, {g}))",
    "average(x)": "AVERAGE(ALLROWS({x}))",
    "average(x, g)": "AVERAGE(ALLROWS({x}, {g}))",
    "running(x)": "RUNNING({x})",
    "running(x, g)": "RUNNING({x}, {g})",
    "previous(x)": "PREVIOUS({x})",
    "previous(x, g)": "PREVIOUS({x}, {g})",
    "first(x)": "FIRSTVALUE({x})",
    "first(x, g)": "FIRSTVALUE({x}, {g})",
    "round(x, 2)": "ROUND({x}, 2)",
    "abs(x)": "ABS({x})",
    "min(x, y, 70)": "MIN({x}, {y}, 70)",
    "max(x, y)": "MAX({x}, {y})",
  };
  for (const [old, converted] of Object.entries(table))
    assert.equal(convertChartFormula(old).formula, converted, old);
  assert.equal(
    convertChartFormula("revenue / total(revenue, month) * 100").formula,
    "{revenue} / SUM(ALLROWS({revenue}, {month})) * 100",
  );
  // A one-argument round was 0 decimals; Excel wants it written.
  assert.equal(convertChartFormula("round(-2.5)").formula, "ROUND(-2.5, 0)");
  assert.equal(
    convertChartFormula("round(a / 7)").formula,
    "ROUND({a} / 7, 0)",
  );
  assert.equal(
    convertChartFormula("round(max(a, b), 1)").formula,
    "ROUND(MAX({a}, {b}), 1)",
  );
  // The author's spacing stays.
  assert.equal(
    convertChartFormula("total (x)  +1").formula,
    "SUM(ALLROWS({x}))  +1",
  );
});

test("exact where nothing about an empty cell can change; the reason where it can", () => {
  const sums = convertChartFormula("total(revenue, region) * 2");
  assert.equal(sums.exact, true);
  assert.deepEqual(sums.reads, []);
  assert.equal(sums.reason, undefined);
  const share = convertChartFormula("revenue / total(revenue, month) * 100");
  assert.equal(share.exact, false);
  assert.deepEqual(share.reads, ["revenue"]);
  assert.match(share.reason, /empty cell/);
  assert.deepEqual(convertChartFormula("a - b + a").reads, ["a", "b"]);
  assert.equal(convertChartFormula("100 - 10 - 5").exact, true);
});

test("a formula the old language cannot read is handed back unchanged, with the reason", () => {
  for (const old of ["orders *", "", "(revenue", "sqrt(cost)", "revenue ^ 2"]) {
    const converted = convertChartFormula(old);
    assert.equal(converted.formula, old);
    assert.equal(converted.exact, false);
    assert.match(converted.reason, /^The old formula cannot be read: /);
  }
});

test("wrapping for empties keeps today's empty result", () => {
  assert.equal(
    wrapForEmpties("{a} - {b}", ["a", "b"]),
    'IF(OR({a} = "", {b} = ""), "", {a} - {b})',
  );
  assert.equal(
    wrapForEmpties("{a} * 2", ["a", "a"]),
    'IF(ISBLANK({a}), "", {a} * 2)',
  );
  assert.equal(wrapForEmpties("SUM(1)", []), "SUM(1)");
  // A guard is one more test; a comparison passes an error on, so the error comes first.
  assert.equal(
    wrapForEmpties("{a} - PREVIOUS({a})", ["a"], ['PREVIOUS({a}) = ""']),
    'IF(OR({a} = "", PREVIOUS({a}) = ""), "", {a} - PREVIOUS({a}))',
  );
  const wrapped = wrapForEmpties(convertChartFormula("a - b").formula, [
    "a",
    "b",
  ]);
  assert.deepEqual(problemsInChart(wrapped), []);
});

/**
 * Every formula written in scripts/tests/chart-formula.test.mjs, chart-source.test.mjs,
 * chart-values.test.mjs and managed-mcp-chart.test.mjs (chart-values.test.mjs has none of its
 * own), in the DG-559 form those tests held before DG-596 M3 rewrote them in the language.
 */
const FROM_TESTS = [
  // chart-formula.test.mjs
  "revenue - cost",
  "revenue + cost * 2",
  "(revenue + cost) * 2",
  "-cost + .5",
  "100 - 10 - 5",
  "0.1 + 0.2",
  "total(revenue)",
  "total(revenue, region)",
  "average(revenue)",
  "running(revenue)",
  "running(cost, region)",
  "previous(revenue)",
  "previous(revenue, region)",
  "first(cost, region)",
  "round(cost / 7, 2)",
  "round(1.005, 2)",
  "round(-2.5)",
  "abs(revenue - cost)",
  "min(revenue, cost, 70)",
  "max(revenue, cost)",
  "revenue / cost",
  "revenue * cost",
  "revenue * cost / cost",
  "result * 2",
  "result + 1",
  "revenue / 2",
  "b * 2",
  "revenue / total(revenue, month) * 100",
  "revenue - previous(revenue, region)",
  // the usage of every function in FORMULA_FUNCTIONS, with column -> cost and value -> 2
  "total(cost)",
  "average(cost)",
  "running(cost)",
  "previous(cost)",
  "first(cost)",
  "round(2, 1)",
  "abs(2)",
  "min(2, 2)",
  "max(2, 2)",
  // chart-formula.test.mjs: a card chart column `${key} * 2`
  "amount * 2",
  // chart-source.test.mjs
  "orders * 2",
  // (chart-source.test.mjs also has `orders + 1 + ...` over the characters of the limit; the
  // old language refuses it, so it stays refused: see the test below.)
  // managed-mcp-chart.test.mjs
  "orders / 7",
  // `${number} - 90` of chart-source.test.mjs is the same shape as `amount - 90`.
  "amount - 90",
];

test("every formula of the four chart test files converts to a formula without problems", () => {
  for (const old of FROM_TESTS) {
    const { formula, exact, reason } = convertChartFormula(old);
    assert.deepEqual(problemsInChart(formula), [], `${old} -> ${formula}`);
    assert.equal(typeof exact, "boolean");
    if (!exact) assert.ok(reason);
    // What was valid before is valid in the old language's own checker only if it converts.
    assert.equal(
      formulaProblems([{ key: "\u0001", type: "number", formula: old }]).some(
        (p) => p.code === "bad-formula",
      ),
      false,
      old,
    );
  }
  // The one formula of those files the old language refuses stays refused, unchanged.
  assert.equal(convertChartFormula("orders *").exact, false);
  const tooLong = `orders${" + 1".repeat(CHART_LIMITS.formula / 4)}`;
  assert.equal(convertChartFormula(tooLong).formula, tooLong);
  assert.equal(convertChartFormula(tooLong).exact, false);
});

test("the old and the new language agree on the shared fixtures' column reads", () => {
  // The converted formula reads the same columns as the old one.
  const columns = [
    { key: "revenue", label: "Revenue", type: "number" },
    { key: "cost", label: "Cost", type: "number" },
    { key: "region", label: "Region", type: "text" },
  ];
  const old = "revenue - total(cost, region)";
  const rows = [
    ["a", 1, 2],
    ["b", 3, 4],
  ];
  assert.deepEqual(
    formulaProblems([
      ...columns,
      { key: "r", label: "R", type: "number", formula: old },
    ]),
    [],
  );
  assert.ok(computeRows(columns, rows));
  assert.equal(
    convertChartFormula(old).formula,
    "{revenue} - SUM(ALLROWS({cost}, {region}))",
  );
});
