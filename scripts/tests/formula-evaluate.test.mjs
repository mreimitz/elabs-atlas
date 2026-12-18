/**
 * DG-596: the evaluator of the Atlas formula language (src/spec/formula/evaluate.mjs): operators
 * with Excel's precedence and coercion, empty cells, errors as values, references, the logic
 * functions, TODAY, the Atlas functions over a whole column, and the item's acceptance rows. The
 * speed of a column of 1,000,000 rows is scripts/tests/formula-benchmark.test.mjs; Excel
 * conformance of the library functions is scripts/tests/formula-conformance.test.mjs.
 *
 * Run: node --test scripts/tests/formula-evaluate.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { computeRows } from "../../src/spec/chart-formula-dg559.mjs";
import {
  convertChartFormula,
  dateToSerial,
  evaluate,
  evaluateColumn,
  evaluateText,
  isFormulaError,
  parse,
} from "../../src/spec/formula/index.mjs";

const TODAY = dateToSerial("2026-12-17");

/** The value of a formula text with these named values (a missing name does not exist). */
function value(text, values = {}, options = {}) {
  const { ast, diagnostics } = parse(text);
  assert.deepEqual(diagnostics, [], text);
  return evaluate(ast, {
    value: (key) => (Object.hasOwn(values, key) ? values[key] : undefined),
    today: TODAY,
    ...options,
  });
}
/** The error code of a formula's value, or null when it is none. */
const code = (text, values, options) => {
  const result = value(text, values, options);
  return isFormulaError(result) ? result.error : null;
};
const column = (text, columns, rowCount, options) =>
  evaluateColumn(parse(text).ast, columns, rowCount, {
    today: TODAY,
    ...options,
  });

test("operators follow Excel's precedence", () => {
  const cases = [
    ["1 + 2 * 3", 7],
    ["(1 + 2) * 3", 9],
    ["-2^2", 4],
    ["2^3^2", 64],
    ["2 * 3^2", 18],
    ["10 - 2 - 3", 5],
    ["12 / 3 / 2", 2],
    ["50%", 0.5],
    ["200 * 5%", 10],
    ["-50%", -0.5],
    ["+3", 3],
    ["--3", 3],
    ['1 + 2 & "x"', "3x"],
    ["1 + 2 = 3", true],
    ['"a" & "b" = "AB"', true],
    ["=1 + 1", 2],
    ["6 × 7", 42],
    ["7 ÷ 2", 3.5],
  ];
  for (const [text, expected] of cases)
    assert.equal(value(text), expected, text);
});

test("text, booleans and empty cells are coerced as in Excel", () => {
  const values = { empty: null, text: "abc", num: "1,000", flag: true };
  const cases = [
    ['"1,000" + 1', 1001],
    ['"19%" * 100', 19],
    ['"$5" * 2', 10],
    ['" 4 " + 1', 5],
    ['"(5)" + 0', -5],
    ['"1e3" + 0', 1000],
    ['"2026-12-22" - "2026-12-17"', 5],
    ["TRUE + 1", 2],
    ["FALSE * 5", 0],
    ["{flag} + {flag}", 2],
    ["{num} * 2", 2000],
    // An empty cell is 0 in arithmetic and "" in text.
    ["{empty} + 1", 1],
    ["{empty} * 5", 0],
    ['{empty} & "x"', "x"],
    ["-{empty}", 0],
    ["{empty}%", 0],
    // Numbers in text: at most 15 significant digits, as Excel writes them.
    ['1 / 3 & ""', "0.333333333333333"],
    ['0.1 + 0.2 & ""', "0.3"],
    ['1e20 & ""', "1E+20"],
    ['1e-12 & ""', "1E-12"],
    ['0.0000001 & ""', "0.0000001"],
    ['-2.5 & ""', "-2.5"],
    ['TRUE & ""', "TRUE"],
    ["1 & 2", "12"],
  ];
  for (const [text, expected] of cases)
    assert.equal(value(text, values), expected, text);
  // An empty cell passed on unchanged stays empty.
  assert.equal(value("{empty}", values), null);
  assert.equal(value("IF(TRUE, {empty}, 1)", values), null);
  // Text that is no number, and the empty text, are no number.
  const notNumber = value("{text} + 1", values);
  assert.deepEqual(notNumber, {
    error: "#VALUE!",
    message: "“abc” is not a number",
  });
  assert.equal(code('"" + 1'), "#VALUE!");
  assert.equal(code('"TRUE" + 1'), "#VALUE!");
  assert.equal(code('-"x"'), "#VALUE!");
});

test("a formula's number keeps 15 significant digits, as Excel shows it", () => {
  assert.equal(value("0.1 + 0.2"), 0.3);
  assert.equal(value("0.1 + 0.2 - 0.3"), 0);
  assert.equal(value("1 / 3"), 0.333333333333333);
  assert.equal(value("2 / 3 * 100"), 66.6666666666667);
  assert.deepEqual(
    column("{a} / 3", { a: [1, 2] }, 2),
    [0.333333333333333, 0.666666666666667],
  );
  assert.equal(value("-0 * 1"), 0);
  assert.ok(Object.is(value("-0 * 1"), 0));
});

test("comparisons: text without case, numbers before text before booleans, empty as the other side", () => {
  const values = { empty: null };
  const cases = [
    ['"A" = "a"', true],
    ['"Done" <> "done"', false],
    ['"apple" < "Banana"', true],
    ['"b" > "A"', true],
    ['1 = "1"', false],
    ['1 < "a"', true],
    ['"zzz" < TRUE', true],
    ["100 < FALSE", true],
    ["TRUE > FALSE", true],
    ["2 >= 2", true],
    ["2 <= 1", false],
    ["{empty} = 0", true],
    ['{empty} = ""', true],
    ["{empty} = FALSE", true],
    ["{empty} < 1", true],
    ['{empty} < "a"', true],
    ["-1 < {empty}", true],
  ];
  for (const [text, expected] of cases)
    assert.equal(value(text, values), expected, text);
});

test("errors are values: the first error met is the answer, in plain words", () => {
  assert.deepEqual(value("1 / 0"), {
    error: "#DIV/0!",
    message: "Divided by zero",
  });
  assert.deepEqual(value("1 / {zero}", { zero: null }), {
    error: "#DIV/0!",
    message: "Divided by zero",
  });
  assert.equal(code("0 ^ 0"), "#NUM!");
  assert.equal(code("0 ^ -1"), "#DIV/0!");
  assert.equal(code("(-8) ^ 0.5"), "#NUM!");
  assert.equal(code("1e308 * 10"), "#NUM!");
  assert.equal(code("1e999"), "#NUM!");
  // The left error wins; an error goes through every operator.
  assert.deepEqual(value('1 / 0 + "x" * 1').error, "#DIV/0!");
  assert.deepEqual(value('"x" * 1 + 1 / 0').error, "#VALUE!");
  for (const text of [
    "-(1/0)",
    "(1/0)%",
    '(1/0) & "x"',
    "(1/0) = 1",
    "1 < (1/0)",
  ])
    assert.equal(code(text), "#DIV/0!", text);
  // A cell holding an error passes it on.
  const stored = { error: "#N/A", message: "No value" };
  assert.deepEqual(value("{x} + 1", { x: stored }), stored);
  // Every message is short plain words.
  for (const text of ["1/0", '"x"+1', "0^0", "{ghost}", "NOPE(1)", "RAND()"]) {
    const result = value(text);
    assert.ok(isFormulaError(result), text);
    assert.ok(
      result.message.length > 0 && result.message.length <= 80,
      result.message,
    );
  }
});

test("references read the scope; an unknown name is #REF! naming it", () => {
  assert.equal(value("{a} * {b}", { a: 6, b: 7 }), 42);
  assert.deepEqual(value("{ghost} + 1"), {
    error: "#REF!",
    message: "Nothing here is called {ghost}",
  });
  // A scope that throws, or answers something that is no value, does not make evaluate throw.
  const throwing = evaluate(parse("{a} + 1").ast, {
    value: () => {
      throw new Error("boom");
    },
  });
  assert.equal(throwing.error, "#REF!");
  assert.equal(code("{a}", { a: { nested: true } }), "#VALUE!");
  assert.equal(code("{a}", { a: Number.NaN }), "#NUM!");
  // A list where one value is expected.
  assert.deepEqual(value("{many} + 1", { many: [1, 2] }), {
    error: "#VALUE!",
    message: "A list where one value is expected",
  });
  assert.equal(code("{many}", { many: [1, 2] }), "#VALUE!");
});

test("IF works out only the branch it takes", () => {
  const read = [];
  const result = evaluate(parse("IF({a} > 1, {b}, {c} / 0)").ast, {
    value: (key) => {
      read.push(key);
      return { a: 2, b: "yes", c: 1 }[key];
    },
  });
  assert.equal(result, "yes");
  assert.deepEqual(read, ["a", "b"]);
  assert.equal(value('IF(FALSE, 1/0, "ok")'), "ok");
  assert.equal(value("IF(FALSE, 1)"), false);
  assert.equal(value("IF(0, 1, 2)"), 2);
  assert.equal(value("IF(-3, 1, 2)"), 1);
  assert.equal(value('IF("true", 1, 2)'), 1);
  assert.equal(value("IF({e}, 1, 2)", { e: null }), 2);
  assert.equal(code('IF("maybe", 1, 2)'), "#VALUE!");
  assert.equal(code("IF(1/0, 1, 2)"), "#DIV/0!");
});

test("IFS, SWITCH, IFERROR, IFNA, AND, OR and NOT", () => {
  const cases = [
    ['IFS(FALSE, "a", TRUE, "b")', "b"],
    ['IFS(1 > 2, "a", 2 > 1, "b", TRUE, "c")', "b"],
    ['SWITCH(2, 1, "one", 2, "two")', "two"],
    ['SWITCH("M", "s", 1, "m", 2, 0)', 2],
    ['SWITCH(9, 1, "one", "other")', "other"],
    ["IFERROR(1 / 0, 7)", 7],
    ["IFERROR(5, 7)", 5],
    ['IFERROR("x" * 1, "bad")', "bad"],
    ["AND(TRUE, 1, 2 > 1)", true],
    ["AND(TRUE, 0)", false],
    ["OR(FALSE, 0)", false],
    ["OR(FALSE, 3)", true],
    ['AND("TRUE", TRUE)', true],
    ["NOT(0)", true],
    ["NOT(TRUE)", false],
    ["NOT({e})", true],
  ];
  for (const [text, expected] of cases)
    assert.equal(value(text, { e: null }), expected, text);
  assert.deepEqual(value("IFS(FALSE, 1)"), {
    error: "#N/A",
    message: "No condition is true",
  });
  assert.deepEqual(value('SWITCH(3, 1, "one")'), {
    error: "#N/A",
    message: "No value matches",
  });
  assert.equal(code("SWITCH(1/0, 1, 2)"), "#DIV/0!");
  // IFNA catches #N/A only.
  assert.equal(value("IFNA(IFS(FALSE, 1), 9)"), 9);
  assert.equal(code("IFNA(1 / 0, 9)"), "#DIV/0!");
  // AND and OR: an error anywhere is the answer, as in Excel.
  assert.equal(code("AND(FALSE, 1 / 0)"), "#DIV/0!");
  assert.equal(code("OR(TRUE, 1 / 0)"), "#DIV/0!");
  // A text written in the formula must be TRUE or FALSE; from a name, text is left out.
  assert.equal(code('AND("maybe", TRUE)'), "#VALUE!");
  assert.equal(value("AND({t}, TRUE)", { t: "maybe" }), true);
  assert.equal(value("OR({t}, {e}, FALSE)", { t: "maybe", e: null }), false);
  // Nothing to work with at all.
  assert.equal(code("AND({t})", { t: "maybe" }), "#VALUE!");
  assert.equal(code('NOT("maybe")'), "#VALUE!");
});

test("TODAY is the scope's day, and dates take Excel arithmetic", () => {
  assert.equal(value("TODAY()"), TODAY);
  assert.equal(value("TODAY() + 7"), TODAY + 7);
  assert.equal(
    value("{Due} - TODAY()", { Due: dateToSerial("2027-01-08") }),
    22,
  );
  const unset = evaluate(parse("TODAY()").ast, { value: () => undefined });
  assert.equal(typeof unset, "number");
});

test("acceptance: the Soon flag of the item", () => {
  const formula =
    'IF(AND({Due} < TODAY() + 7, {Status} <> "Done"), "Soon", "")';
  const due = dateToSerial("2026-12-22");
  assert.equal(value(formula, { Due: due, Status: "In progress" }), "Soon");
  assert.equal(value(formula, { Due: due, Status: "Done" }), "");
  // The same through the column evaluator.
  assert.deepEqual(
    column(
      formula,
      {
        Due: [due, due, dateToSerial("2027-02-01")],
        Status: ["In progress", "Done", "Open"],
      },
      3,
      { kind: "table" },
    ),
    ["Soon", "", ""],
  );
});

test("functions that cannot be used here are error values with the reason", () => {
  assert.deepEqual(value("RAND()"), {
    error: "#NAME?",
    message: "RAND is not available",
  });
  assert.equal(code("VLOOKUP(1, 2, 3)"), "#NAME?");
  assert.deepEqual(value("NOPE(1)"), {
    error: "#NAME?",
    message: "There is no function NOPE",
  });
  assert.deepEqual(value("IF(TRUE)"), {
    error: "#VALUE!",
    message:
      "IF(condition, value_if_true, [value_if_false]): a value is missing",
  });
  assert.equal(value("NOT(TRUE, FALSE)").error, "#VALUE!");
  assert.equal(code("IFS(TRUE, 1, FALSE)"), "#VALUE!");
  // The whole-column functions belong to charts (and ALLROWS to tables too).
  for (const kind of ["document", "story", "whiteboard"])
    for (const name of ["ALLROWS", "RUNNING", "PREVIOUS", "FIRSTVALUE"])
      assert.equal(code(`${name}({x})`, { x: 1 }, { kind }), "#NAME?");
  assert.deepEqual(value("RUNNING({x})", { x: 1 }, { kind: "table" }), {
    error: "#NAME?",
    message: "RUNNING works in charts only",
  });
});

test("ALLROWS gives the whole column, or this row's group, as a list", () => {
  const columns = {
    x: [1, 2, 3, 4, null],
    g: ["a", "b", "A", "b", "a"],
  };
  // COUNT of a list is the library's; here the list is checked where Atlas owns it.
  assert.deepEqual(
    column("ALLROWS({x}) = 1", columns, 5),
    new Array(5).fill({
      error: "#VALUE!",
      message: "A list where one value is expected",
    }),
  );
  // In the same rows as a group, through FIRSTVALUE and AND, which read lists.
  assert.deepEqual(column("AND(ALLROWS({x}, {g}))", columns, 5), [
    true,
    true,
    true,
    true,
    true,
  ]);
  assert.deepEqual(
    column("AND(ALLROWS({z}, {g}))", { z: [1, 0, 1, 1, 1], g: columns.g }, 5),
    [true, false, true, false, true],
  );
  // A list where one value is expected is #VALUE!.
  assert.equal(column("ALLROWS({x})", columns, 5)[0].error, "#VALUE!");
  // In a table too; not in a document.
  assert.deepEqual(
    column("OR(ALLROWS({z}))", { z: [0, 0, 1] }, 3, { kind: "table" }),
    [true, true, true],
  );
  assert.equal(
    column("OR(ALLROWS({z}))", { z: [0] }, 1, { kind: "document" })[0].error,
    "#NAME?",
  );
});

test("RUNNING, PREVIOUS and FIRSTVALUE follow the rows, by group when given", () => {
  const columns = {
    x: [1, 2, null, 4, "n/a", 6],
    g: ["a", "b", "a", "b", "a", "a"],
  };
  assert.deepEqual(column("RUNNING({x})", columns, 6), [1, 3, 3, 7, 7, 13]);
  assert.deepEqual(column("RUNNING({x}, {g})", columns, 6), [1, 2, 1, 6, 1, 7]);
  assert.deepEqual(column("PREVIOUS({x})", columns, 6), [
    null,
    1,
    2,
    null,
    4,
    "n/a",
  ]);
  assert.deepEqual(column("PREVIOUS({x}, {g})", columns, 6), [
    null,
    null,
    1,
    2,
    null,
    "n/a",
  ]);
  assert.deepEqual(column("FIRSTVALUE({x})", columns, 6), new Array(6).fill(1));
  assert.deepEqual(
    column("FIRSTVALUE({x}, {g})", { x: [null, 5, 7, 8], g: [1, 2, 1, 2] }, 4),
    [7, 5, 7, 5],
  );
  // An error stays from its row on, in its group.
  const broken = {
    x: [1, { error: "#N/A", message: "No value" }, 2],
    g: [1, 1, 2],
  };
  assert.deepEqual(
    column("RUNNING({x}, {g})", broken, 3).map((v) => v?.error ?? v),
    [1, "#N/A", 2],
  );
  // An empty row sums as 0 (Excel's rule); the chart conversion keeps old results by wrapping.
  assert.deepEqual(column("RUNNING({x})", { x: [null, 2] }, 2), [0, 2]);
  // In a table they are error values: the rows of a table have no order.
  assert.deepEqual(
    column("RUNNING({x})", columns, 6, { kind: "table" }).map((v) => v.error),
    new Array(6).fill("#NAME?"),
  );
  // In a chart a running total is a value.
  assert.deepEqual(
    column("RUNNING({x}) * 2", { x: [1, 2] }, 2, { kind: "chart" }),
    [2, 6],
  );
});

test("the column evaluator reads every row's names once and never throws", () => {
  assert.deepEqual(
    column("{a} + {b}", { a: [1, 2], b: [10, 20] }, 2),
    [11, 22],
  );
  // A short column is empty in the rows it lacks; odd cells are error values.
  assert.deepEqual(column("{a} + 1", { a: [1] }, 3), [2, 1, 1]);
  assert.deepEqual(
    column("{a}", { a: [undefined, Number.NaN, { odd: 1 }, "t"] }, 4).map(
      (v) => v?.error ?? v,
    ),
    [null, "#NUM!", "#VALUE!", "t"],
  );
  assert.deepEqual(column("{ghost} * 2", {}, 2), [
    { error: "#REF!", message: "Nothing here is called {ghost}" },
    { error: "#REF!", message: "Nothing here is called {ghost}" },
  ]);
  assert.deepEqual(column("1 + 1", {}, 0), []);
  assert.deepEqual(
    evaluateColumn(parse("1").ast, /** @type {any} */ (null), 2),
    [1, 1],
  );
  assert.deepEqual(
    evaluateColumn(null, {}, 2).map((v) => v.error),
    ["#VALUE!", "#VALUE!"],
  );
  assert.deepEqual(
    evaluateColumn(parse("1").ast, {}, /** @type {any} */ ("3")),
    [],
  );
  for (const odd of [
    null,
    undefined,
    5,
    "x",
    { type: "binary", op: "?" },
    { type: "call" },
  ])
    assert.doesNotThrow(() => {
      evaluate(odd, /** @type {any} */ (undefined));
      evaluateColumn(odd, { a: [1] }, 1);
    });
});

test("evaluateText parses, checks and works out a formula", () => {
  const names = [
    { key: "net", label: "Net", type: "number", sample: 1000 },
    { key: "vat", label: "VAT", type: "number", sample: 0.19 },
  ];
  assert.deepEqual(
    evaluateText("{net} * (1 + {vat})", { names, kind: "document" }),
    {
      value: 1190,
      diagnostics: [],
    },
  );
  const withValue = evaluateText("{net} * 2", {
    names,
    kind: "document",
    value: (key) => (key === "net" ? 5 : undefined),
  });
  assert.equal(withValue.value, 10);
  // A problem the checker finds: no value, the diagnostics say why.
  const unknown = evaluateText("{gross} * 2", { names, kind: "document" });
  assert.equal(unknown.value, null);
  assert.deepEqual(
    unknown.diagnostics.map((item) => item.code),
    ["unknown-reference"],
  );
  const order = evaluateText("RUNNING({net})", { names, kind: "table" });
  assert.equal(order.value, null);
  assert.deepEqual(
    order.diagnostics.map((item) => item.code),
    ["order-function"],
  );
  const broken = evaluateText("1 +", { names });
  assert.equal(broken.value, null);
  assert.equal(broken.diagnostics[0].code, "bad-formula");
  // TODAY follows the given day.
  assert.equal(evaluateText("TODAY()", { today: TODAY }).value, TODAY);
  assert.doesNotThrow(() =>
    evaluateText(/** @type {any} */ (null), /** @type {any} */ (null)),
  );
});

test("acceptance: DAYS counts the days to a due date", () => {
  assert.equal(
    value("DAYS({Due}, TODAY())", { Due: dateToSerial("2027-01-08") }),
    22,
  );
});

test("acceptance: RUNNING works in a chart and is an error value in a table", () => {
  const columns = { x: [1, 2, 3] };
  assert.deepEqual(
    column("RUNNING({x})", columns, 3, { kind: "chart" }),
    [1, 3, 6],
  );
  for (const cell of column("RUNNING({x})", columns, 3, { kind: "table" }))
    assert.deepEqual(cell, {
      error: "#NAME?",
      message: "RUNNING works in charts only",
    });
});

test("acceptance: a share of the group total equals DG-559's chart formula", () => {
  const COLUMNS = [
    { key: "region", label: "Region", type: "text" },
    { key: "revenue", label: "Revenue", type: "number" },
    { key: "cost", label: "Net cost", type: "number" },
  ];
  const old = "revenue / total(revenue, region) * 100";
  const formula = "{revenue} / SUM(ALLROWS({revenue}, {region})) * 100";
  assert.equal(convertChartFormula(old).formula, formula);
  // The rows of scripts/tests/chart-formula.test.mjs, and a larger table in its style.
  const fixtures = [
    [
      ["North", 100, 60],
      ["South", 300, 400],
      ["North", 50, 0],
      ["South", null, 20],
    ],
    Array.from({ length: 600 }, (_, n) => [`Region ${n % 50}`, n * 1.1, n + 1]),
  ];
  for (const rows of fixtures) {
    const expected = computeRows(
      [
        ...COLUMNS,
        { key: "share", label: "Share", type: "number", formula: old },
      ],
      rows,
    ).rows.map((row) => row.at(-1));
    const columns = Object.fromEntries(
      COLUMNS.map((item, index) => [item.key, rows.map((row) => row[index])]),
    );
    const got = column(formula, columns, rows.length, { kind: "chart" });
    rows.forEach((row, index) => {
      // DG-559 left a row without revenue empty; Excel counts the empty cell as 0.
      if (row[1] === null) assert.equal(got[index], 0);
      else assert.equal(got[index], expected[index], `row ${index}`);
    });
  }
});
