/**
 * DG-559: the computed column of a chart (src/spec/chart-formula.mjs), from the formula to the
 * chart that uses it: what a formula may say, what a cell without a result says, how the source
 * stores it, and what the edits, a paste, an upload and the server's digest do with it.
 *
 * Run: node --test scripts/tests/chart-formula.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { digestChart } from "../../server/managed/document-flatten.mjs";
import * as edit from "../../src/chart/chart-edit.mjs";
import { editChartText } from "../../src/chart/chart-text.mjs";
import {
  uploadData,
  uploadReportLines,
} from "../../src/chart/chart-upload.mjs";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import {
  computeRows,
  filledRows,
  formulaErrors,
  formulaName,
  formulaProblems,
  formulaWithKeys,
  formulaWithLabels,
} from "../../src/spec/chart-formula.mjs";
import { FORMULA_FUNCTIONS } from "../../src/spec/chart-formula-dg559.mjs";
import { CHART_LIMITS } from "../../src/spec/chart-schema.mjs";
import {
  convertChartFormula,
  wrapForEmpties,
} from "../../src/spec/formula/index.mjs";
import {
  loadChart,
  serializeChart,
  validateChart,
} from "../../src/spec/chart-source.mjs";

const COLUMNS = [
  { key: "region", label: "Region", type: "text" },
  { key: "revenue", label: "Revenue", type: "number" },
  { key: "cost", label: "Net cost", type: "number" },
];
const ROWS = [
  ["North", 100, 60],
  ["South", 300, 400],
  ["North", 50, 0],
  ["South", null, 20],
];
const withFormula = (formula, columns = COLUMNS) => [
  ...columns,
  { key: "result", label: "Result", type: "number", formula },
];
/** The results of one formula over `rows`, row by row; an error as its words. */
function results(formula, rows = ROWS) {
  const columns = withFormula(formula);
  assert.deepEqual(formulaProblems(columns), [], formula);
  const table = computeRows(columns, rows);
  return table.rows.map(
    (row, index) =>
      table.errors.find((error) => error.row === index)?.message ?? row.at(-1),
  );
}

test("arithmetic: order of operations, brackets, signs; an empty cell gives an empty result", () => {
  assert.deepEqual(
    results(
      'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", {revenue} - {cost})',
    ),
    [40, -100, 50, null],
  );
  assert.deepEqual(
    results(
      'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", {revenue} + {cost} * 2)',
    ),
    [220, 1100, 50, null],
  );
  assert.deepEqual(
    results(
      'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", ({revenue} + {cost}) * 2)',
    ),
    [320, 1400, 100, null],
  );
  assert.deepEqual(
    results('IF(ISBLANK({cost}), "", -{cost} + .5)'),
    [-59.5, -399.5, 0.5, -19.5],
  );
  assert.deepEqual(results("100 - 10 - 5"), [85, 85, 85, 85]);
  assert.deepEqual(results("0.1 + 0.2"), [0.3, 0.3, 0.3, 0.3]);
});

test("functions of a column: over all rows, or within the group a second column names", () => {
  assert.deepEqual(results("SUM(ALLROWS({revenue}))"), [450, 450, 450, 450]);
  assert.deepEqual(
    results("SUM(ALLROWS({revenue}, {region}))"),
    [150, 300, 150, 300],
  );
  assert.deepEqual(
    results("AVERAGE(ALLROWS({revenue}))"),
    [150, 150, 150, 150],
  );
  assert.deepEqual(results('IF(ISBLANK({revenue}), "", RUNNING({revenue}))'), [
    100,
    400,
    450,
    null,
  ]);
  assert.deepEqual(
    results('IF(ISBLANK({cost}), "", RUNNING({cost}, {region}))'),
    [60, 400, 60, 420],
  );
  assert.deepEqual(results("PREVIOUS({revenue})"), [null, 100, 300, 50]);
  assert.deepEqual(results("PREVIOUS({revenue}, {region})"), [
    null,
    null,
    100,
    300,
  ]);
  assert.deepEqual(results("FIRSTVALUE({cost}, {region})"), [60, 400, 60, 400]);
});

test("functions of values: round, abs, min, max", () => {
  assert.deepEqual(
    results('IF(ISBLANK({cost}), "", ROUND({cost} / 7, 2))'),
    [8.57, 57.14, 0, 2.86],
  );
  assert.deepEqual(results("ROUND(1.005, 2)"), [1.01, 1.01, 1.01, 1.01]);
  assert.deepEqual(results("ROUND(-2.5, 0)"), [-3, -3, -3, -3]);
  assert.deepEqual(
    results(
      'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", ABS({revenue} - {cost}))',
    ),
    [40, 100, 50, null],
  );
  assert.deepEqual(
    results(
      'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", MIN({revenue}, {cost}, 70))',
    ),
    [60, 70, 0, null],
  );
  assert.deepEqual(
    results(
      'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", MAX({revenue}, {cost}))',
    ),
    [100, 400, 50, null],
  );
});

test("a cell without a result says why; the other cells keep theirs", () => {
  assert.deepEqual(
    results(
      'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", {revenue} / {cost})',
    ),
    [100 / 60, 0.75, "Division by 0", null].map((v) =>
      typeof v === "number" ? Number(v.toPrecision(15)) : v,
    ),
  );
  const huge = [["North", 1e308, 10]];
  assert.deepEqual(
    results(
      'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", {revenue} * {cost})',
      huge,
    ),
    ["Too large"],
  );
  assert.deepEqual(
    results(
      'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", {revenue} * {cost} / {cost})',
      huge,
    ),
    ["Too large"],
  );
  // The error travels to a formula that uses the cell, and only there.
  const columns = [
    ...withFormula(
      'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", {revenue} / {cost})',
    ),
    {
      key: "twice",
      label: "Twice",
      type: "number",
      formula: 'IF(ISBLANK({result}), "", {result} * 2)',
    },
  ];
  const { rows, errors } = computeRows(columns, ROWS);
  assert.deepEqual(errors, [
    { row: 2, column: 3, message: "Division by 0" },
    { row: 2, column: 4, message: "Division by 0" },
  ]);
  assert.equal(rows[1][4], 1.5);
  assert.deepEqual(formulaErrors({ columns, rows }), errors);
});

test("a formula that cannot be worked out is refused in words", () => {
  // DG-596 M7: the words are the formula language's own; the DG-559 suffix ("Read as an old
  // chart formula: …") is gone, an old formula sent by MCP is refused with its conversion.
  const cases = [
    ["", /empty/],
    ["{revenue} -", /Not complete yet/],
    ["({revenue}", /needs its closing \)/],
    ["{revenue})", /operator such as \+ or & is missing/],
    ["{revenue} {cost}", /operator such as \+ or & is missing/],
    ["2.5.1", /operator such as \+ or & is missing/],
    ["12abc", /operator such as \+ or & is missing/],
    ["{revenue} ^^ 2", /missing before this/],
    ["{revenue}; {cost}", /“;” is not part of a formula/],
    ["SQRTX({cost})", /no function SQRTX\. Did you mean SQRT\?/],
    ["CONSTRUCTOR({cost})", /no function CONSTRUCTOR/],
    ["SUM(ALLROWS({revenue} * 2))", /ALLROWS takes a column in braces/],
    ["SUM()", /a value is missing/],
    ["ROUND({cost})", /ROUND\(number, digits\): a value is missing/],
    ["ABS({cost}, 1)", /one value too many/],
    ["VLOOKUP({cost}, 1, 2)", /VLOOKUP is not available/],
    ["revenue -", /^Write names in braces: \{revenue\}\.$/],
    ["total()", /^There is no function TOTAL\. Did you mean TODAY\?$/],
    [`${"(".repeat(40)}1${")".repeat(40)}`, /deeper than 20/],
    [`${"-".repeat(40)}1`, /deeper than 20/],
    ["1".repeat(1001), /1,001 characters; the limit is 1,000/],
  ];
  for (const [formula, words] of cases) {
    const [problem, ...more] = formulaProblems(withFormula(formula));
    assert.equal(problem?.code, "bad-formula", formula);
    assert.match(problem.message, words);
    assert.equal(problem.index, 3);
    assert.deepEqual(more, []);
  }
  const code = (formula) => formulaProblems(withFormula(formula))[0]?.code;
  assert.equal(
    code('IF(ISBLANK({profit}), "", {profit} * 2)'),
    "unknown-column",
  );
  assert.equal(
    code('IF(ISBLANK({__proto__}), "", {__proto__} + 1)'),
    "unknown-column",
  );
  assert.equal(code("SUM(ALLROWS({revenue}, {week}))"), "unknown-column");
  assert.equal(
    code('IF(ISBLANK({region}), "", {region} * 2)'),
    "bad-column-type",
  );
  assert.equal(code('IF(ISBLANK({result}), "", {result} + 1)'), "bad-formula");
  const around = [
    ...withFormula('IF(ISBLANK({other}), "", {other} + 1)'),
    {
      key: "other",
      label: "Other",
      type: "number",
      formula: 'IF(ISBLANK({result}), "", {result} + 1)',
    },
  ];
  assert.deepEqual(
    formulaProblems(around).map((item) => [item.index, item.code]),
    [
      [3, "bad-formula"],
      [4, "bad-formula"],
    ],
  );
});

test("every function listed for the author works as it is written there", () => {
  for (const [name, usage] of FORMULA_FUNCTIONS) {
    assert.ok(usage.startsWith(`${name}(`));
    const {
      formula: converted,
      exact,
      reads,
    } = convertChartFormula(
      usage.replaceAll("column", "cost").replaceAll("value", "2"),
    );
    const formula = exact ? converted : wrapForEmpties(converted, reads);
    assert.deepEqual(formulaProblems(withFormula(formula)), [], usage);
  }
});

test("the author writes labels, the chart stores keys", () => {
  assert.equal(formulaName(COLUMNS[1]), "Revenue");
  assert.equal(formulaName(COLUMNS[2]), "[Net cost]");
  const keys = (text, columns = COLUMNS) => formulaWithKeys(columns, text);
  assert.equal(
    keys("Revenue - [net  cost] / total(REVENUE, Region)").formula,
    'IF(OR({revenue} = "", {cost} = "", COUNT(ALLROWS({revenue}, {region})) = 0, SUM(ALLROWS({revenue}, {region})) = ""), "", {revenue} - {cost} / SUM(ALLROWS({revenue}, {region})))',
  );
  assert.equal(
    keys('IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", {revenue} - {cost})')
      .formula,
    'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", {revenue} - {cost})',
  );
  assert.equal(
    formulaWithLabels(COLUMNS, "revenue - total(cost, region)"),
    "Revenue - total([Net cost], Region)",
  );
  assert.match(keys("Profit * 2").problem, /no column “Profit”/);
  const twins = [...COLUMNS, { key: "b", label: "revenue", type: "number" }];
  assert.match(keys("Revenue * 2", twins).problem, /2 columns/);
  // A label that is another column's key means the label.
  const crossed = [
    { key: "a", label: "cost", type: "number" },
    { key: "cost", label: "Other", type: "number" },
  ];
  assert.equal(
    keys(
      formulaWithLabels(
        crossed,
        'IF(OR(ISBLANK({a}), ISBLANK({cost})), "", {a} - {cost})',
      ),
      crossed,
    ).formula,
    'IF(OR(ISBLANK({a}), ISBLANK({cost})), "", {a} - {cost})',
  );
});

// ── The source ─────────────────────────────────────────────────────────────

const TEXT = `chart: 1
title: Margin
form: bars
data:
  columns:
    - { key: region, label: Region, type: text }
    # from the ledger
    - { key: revenue, label: Revenue, type: number }
    - { key: margin, label: Margin, type: number, formula: 'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", {revenue} - {cost})' }
    - { key: cost, label: Net cost, type: number }
  rows:
    - [North, 100, 60] # checked
    - [South, 300, 400]
encoding: { x: region, y: margin }
parts:
  - { id: chart, kind: chart }
`;
function load(text = TEXT) {
  const { chart, diagnostics } = loadChart(text);
  assert.deepEqual(diagnostics, []);
  return chart;
}
function ok(result) {
  assert.deepEqual(result.diagnostics, []);
  const again = load(serializeChart(result.chart));
  assert.deepEqual(again, result.chart);
  return result.chart;
}
const refusal = (result) => {
  assert.equal(result.chart, null);
  return result.diagnostics[0];
};
const column = (chart, key) =>
  chart.data.rows.map(
    (row) => row[chart.data.columns.findIndex((item) => item.key === key)],
  );

test("source: the rows hold no cell for it; loading fills it in, writing leaves it out", () => {
  const chart = load();
  assert.deepEqual(chart.data.rows, [
    ["North", 100, 40, 60],
    ["South", 300, -100, 400],
  ]);
  const written = serializeChart(chart);
  assert.match(
    written,
    /formula: 'IF\(OR\(ISBLANK\(\{revenue\}\), ISBLANK\(\{cost\}\)\), "", \{revenue\} - \{cost\}\)'/,
  );
  assert.ok(!written.includes("-100"), "no result is stored");
  assert.deepEqual(load(written), chart);
});

test("source: a stored result, a formula on a text column, and the limits are refused", () => {
  const codes = (text) =>
    loadChart(text).diagnostics.map((item) => [item.code, item.path]);
  const [row] = loadChart(
    TEXT.replace("[North, 100, 60]", "[North, 100, 40, 60]"),
  ).diagnostics;
  assert.deepEqual([row.code, row.path], ["bad-row", "data.rows[0]"]);
  assert.match(row.message, /without a formula \(3\)/);
  assert.deepEqual(
    codes(
      TEXT.replace(
        "type: text }",
        `type: text, formula: 'IF(ISBLANK({revenue}), "", {revenue})' }`,
      ),
    ),
    [["bad-column-type", "data.columns[0].formula"]],
  );
  assert.deepEqual(
    codes(
      TEXT.replace(
        `'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", {revenue} - {cost})'`,
        "12",
      ),
    ),
    [["wrong-type", "data.columns[2].formula"]],
  );
  const value = {
    chart: 1,
    title: "Many",
    form: "bars",
    data: {
      columns: [
        { key: "a", type: "text" },
        { key: "b", type: "number" },
        ...Array.from({ length: CHART_LIMITS.computed }, (_, n) => ({
          key: `c${n}`,
          type: "number",
          formula: "b * 2",
        })),
      ],
      rows: [["x", 1]],
    },
    encoding: { x: "a", y: "b" },
    parts: [{ id: "chart", kind: "chart" }],
  };
  assert.deepEqual(validateChart(value), []);
});

test("the server's digest of a chart has the results in its table", () => {
  assert.deepEqual(digestChart(TEXT).rows, [
    ["North", "100", "40", "60"],
    ["South", "300", "-100", "400"],
  ]);
  // A formula nobody can work out leaves its cells empty and the others in place.
  assert.deepEqual(filledRows(withFormula("oops("), [["North", 1, 2]]), [
    ["North", 1, 2, null],
  ]);
});

// ── The edits ──────────────────────────────────────────────────────────────

test("edit: a formula replaces the column's cells, follows the data, and is taken off again", () => {
  const chart = load();
  const set = ok(
    edit.setColumnFormula(
      chart,
      3,
      ' IF(ISBLANK({revenue}), "", {revenue} / 2) ',
    ),
  );
  assert.equal(
    set.data.columns[3].formula,
    'IF(ISBLANK({revenue}), "", {revenue} / 2)',
  );
  assert.deepEqual(column(set, "cost"), [50, 150]);
  assert.deepEqual(column(set, "margin"), [50, 150], "the one built on it");
  const typed = ok(edit.setCell(chart, 0, 1, "160"));
  assert.deepEqual(column(typed, "margin"), [100, -100]);
  const plain = ok(edit.setColumnFormula(chart, 2, ""));
  assert.equal(plain.data.columns[2].formula, undefined);
  assert.deepEqual(column(plain, "margin"), [40, -100], "the results stay");
  assert.deepEqual(ok(edit.setColumnType(chart, 2, "number")), plain);
  const row = ok(edit.addRow(chart));
  assert.equal(column(row, "margin").at(-1), null);
});

test("edit: typing into a result, and taking away a column a formula uses, are refused", () => {
  const chart = load();
  const before = JSON.stringify(chart);
  assert.match(
    refusal(edit.setCell(chart, 0, 2, "7")).message,
    /worked out from its formula/,
  );
  assert.match(
    refusal(edit.removeColumn(chart, 3)).message,
    /“Margin” is worked out from “Net cost”/,
  );
  assert.equal(
    refusal(edit.setColumnType(chart, 1, "text")).code,
    "bad-formula",
  );
  assert.equal(
    refusal(
      edit.setColumnFormula(
        chart,
        3,
        'IF(ISBLANK({margin}), "", {margin} * 2)',
      ),
    ).code,
    "bad-formula",
  );
  assert.equal(
    refusal(
      edit.setColumnFormula(
        chart,
        3,
        'IF(ISBLANK({nothing}), "", {nothing} * 2)',
      ),
    ).code,
    "unknown-column",
  );
  assert.equal(JSON.stringify(chart), before);
});

test("edit: the source keeps its comments when a formula is set", () => {
  const chart = load();
  const next = ok(
    edit.setColumnFormula(
      chart,
      2,
      'IF(OR(ISBLANK({revenue}), ISBLANK({cost})), "", {revenue} - {cost} * 2)',
    ),
  );
  const written = editChartText(TEXT, chart, next);
  assert.match(written, /# from the ledger/);
  assert.match(written, /# checked/);
  assert.match(
    written,
    /IF\(OR\(ISBLANK\(\{revenue\}\), ISBLANK\(\{cost\}\)\), "", \{revenue\} - \{cost\} \* 2\)/,
  );
  assert.deepEqual(load(written), next);
});

test("a card chart keeps a column's formula and format through an edit", () => {
  const starter = load(Object.values(CHART_CARD_STARTERS)[0]);
  const number = starter.data.columns.findIndex(
    (item) => item.type === "number",
  );
  const { key } = starter.data.columns[number];
  const added = ok(edit.addColumn(starter, "Twice"));
  const at = added.data.columns.findIndex((item) => item.label === "Twice");
  const set = ok(
    edit.setColumnFormula(added, at, `IF(ISBLANK({${key}}), "", {${key}} * 2)`),
  );
  const written = ok(
    edit.setColumnFormat(set, number, { format: { style: "short" } }),
  );
  const titled = ok(edit.setTitle(written, "Another name"));
  assert.equal(
    titled.data.columns[at].formula,
    `IF(ISBLANK({${key}}), "", {${key}} * 2)`,
  );
  assert.deepEqual(
    titled.data.columns[number].format,
    written.data.columns[number].format,
  );
  assert.ok(titled.data.columns[number].format);
});

// ── New data ───────────────────────────────────────────────────────────────

test("paste: worked out again when its columns are there, gone when they are not", () => {
  const chart = load();
  const same = ok(
    edit.replaceDataFromText(
      chart,
      "region\trevenue\tmargin\tcost\nWest\t10\t999\t4\nEast\t20\t999\t5",
    ),
  );
  assert.deepEqual(same.data.rows, [
    ["West", 10, 6, 4],
    ["East", 20, 15, 5],
  ]);
  const without = ok(
    edit.replaceDataFromText(chart, "region\trevenue\nWest\t10\nEast\t20"),
  );
  assert.deepEqual(
    without.data.columns.map((item) => item.key),
    ["region", "revenue"],
  );
  assert.deepEqual(without.encoding.y, ["revenue"]);
});

test("upload: the report names what was worked out again and what went", () => {
  const chart = load();
  const table = (columns, rows) => ({
    columns: columns.map(([label, type]) => ({
      key: label.toLowerCase().replace(/ /g, "_"),
      label,
      type,
      unit: null,
    })),
    rows,
  });
  const kept = uploadData(
    chart,
    table(
      [
        ["Region", "text"],
        ["Revenue", "number"],
        ["Net cost", "number"],
      ],
      [["West", 10, 4]],
    ),
  );
  assert.deepEqual(ok(kept).data.rows, [["West", 10, 6, 4]]);
  assert.deepEqual(kept.chart.encoding.y, ["margin"], "what is drawn stays");
  assert.deepEqual(kept.formulas, { kept: ["Margin"], dropped: [] });
  const gone = uploadData(
    chart,
    table(
      [
        ["Region", "text"],
        ["Revenue", "number"],
      ],
      [["West", 10]],
    ),
  );
  ok(gone);
  assert.deepEqual(gone.formulas, { kept: [], dropped: ["Margin"] });
  const said = (formulas) =>
    JSON.stringify(
      uploadReportLines({
        rowsRead: 1,
        columnsRead: 2,
        columns: [],
        formulas,
      }),
    );
  assert.match(
    said(kept.formulas),
    /Worked out again from the new data: Margin/,
  );
  assert.match(said(gone.formulas), /Removed, because .*: Margin/);
});

test("swapped rows and columns keep the results as plain values", () => {
  const swapped = ok(edit.swapRowsAndColumns(load()));
  assert.ok(swapped.data.columns.every((item) => item.formula === undefined));
  assert.ok(swapped.data.rows.some((row) => row.includes(-100)));
});

test("the largest table is worked out in well under a second", () => {
  const rows = Array.from({ length: CHART_LIMITS.rows }, (_, n) => [
    `Region ${n % 50}`,
    n,
    n + 1,
  ]);
  const start = performance.now();
  const { errors } = computeRows(
    withFormula(
      'IF(ISBLANK({revenue}), "", {revenue} / SUM(ALLROWS({revenue}, {region})) * 100 - PREVIOUS({cost}, {region}))',
    ),
    rows,
  );
  assert.ok(performance.now() - start < 1000);
  assert.deepEqual(errors, []);
});
