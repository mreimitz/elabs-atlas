/**
 * DG-596: the Atlas formula language (src/spec/formula/): tokens, precedence, the checker and its
 * words, the function list, labels and keys.
 *
 * Run: node --test scripts/tests/formula-language.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  FORMULA_FUNCTIONS,
  NOT_AVAILABLE,
  check,
  checkText,
  functionByName,
  paramAt,
  parse,
  readFormula,
  showFormula,
  tokenize,
} from "../../src/spec/formula/index.mjs";

const NAMES = [
  { key: "revenue", label: "Revenue", type: "number", sample: 100 },
  { key: "cost", label: "Cost", type: "number", sample: 60 },
  { key: "status", label: "Status", type: "text", sample: "Open" },
  { key: "due", label: "Due", type: "date" },
  { key: "x", label: "x", type: "number" },
];
const problems = (text, kind = "chart", extra = {}) =>
  checkText(text, { kind, names: NAMES, ...extra }).diagnostics;
const codes = (text, kind, extra) =>
  problems(text, kind, extra).map((item) => item.code);

/** The tree as text, to read precedence at a glance. */
function show(node) {
  switch (node.type) {
    case "number":
    case "boolean":
      return String(node.value);
    case "text":
      return JSON.stringify(node.value);
    case "ref":
      return `{${node.key}}`;
    case "unary":
      return `(${node.op}${show(node.operand)})`;
    case "percent":
      return `(${show(node.operand)}%)`;
    case "binary":
      return `(${show(node.left)} ${node.op} ${show(node.right)})`;
    default:
      return `${node.name}(${node.args.map(show).join(", ")})`;
  }
}
const tree = (text) => {
  const { ast, diagnostics } = parse(text);
  assert.deepEqual(diagnostics, [], text);
  return show(ast);
};

test("tokens: offsets, incomplete input and the spelling of operators", () => {
  assert.deepEqual(
    tokenize('IF({a} >= 1, "x""y", 2.5e3)').map((t) => [
      t.type,
      t.text,
      t.from,
      t.to,
    ]),
    [
      ["function", "IF", 0, 2],
      ["open", "(", 2, 3],
      ["ref", "{a}", 3, 6],
      ["operator", ">=", 7, 9],
      ["number", "1", 10, 11],
      ["comma", ",", 11, 12],
      ["text", '"x""y"', 13, 19],
      ["comma", ",", 19, 20],
      ["number", "2.5e3", 21, 26],
      ["close", ")", 26, 27],
    ],
  );
  assert.equal(tokenize("{Open").at(-1).closed, false);
  assert.equal(tokenize('"open').at(-1).closed, false);
  assert.equal(tokenize("a #").at(-1).type, "unknown");
  assert.deepEqual(
    tokenize("SUM (1)").map((t) => t.type),
    ["function", "open", "number", "close"],
  );
});

test("precedence follows Excel", () => {
  assert.equal(tree("-2^2"), "((-2) ^ 2)"); // Excel: 4
  assert.equal(tree("2^3^2"), "((2 ^ 3) ^ 2)"); // Excel: 64
  assert.equal(tree("50%"), "(50%)");
  assert.equal(tree("2^50%"), "(2 ^ (50%))");
  assert.equal(tree('"a"&1+1'), '("a" & (1 + 1))');
  assert.equal(tree("1+2*3"), "(1 + (2 * 3))");
  assert.equal(tree("1-2-3"), "((1 - 2) - 3)");
  assert.equal(tree("1&2=3"), "((1 & 2) = 3)");
  assert.equal(tree("1<2<>3"), "((1 < 2) <> 3)");
  assert.equal(tree("(1+2)*3"), "((1 + 2) * 3)");
  assert.equal(tree("2*-3"), "(2 * (-3))");
});

test("input forms: a leading =, × and ÷, any case of a function, escapes in text", () => {
  assert.equal(tree("= {a} × 2 ÷ 4"), "(({a} * 2) / 4)");
  assert.equal(tree("sum(1, 2)"), "SUM(1, 2)");
  assert.equal(tree('"say ""hi"""'), '"say \\"hi\\""');
  assert.equal(tree("TRUE"), "true");
  assert.equal(tree("false"), "false");
  assert.equal(tree("{ Day rate }"), "{Day rate}");
  const { ast } = parse("SUM({a}, 2)");
  assert.deepEqual([ast.from, ast.to, ast.nameFrom, ast.nameTo], [0, 11, 0, 3]);
  assert.deepEqual([ast.args[0].from, ast.args[0].to], [4, 7]);
});

test("a formula that does not read says where and why", () => {
  const cases = [
    ["", "Not complete yet", 0],
    ["1 +", "Not complete yet", 3],
    ["IF({a}, 1", "IF( needs its closing )", 9],
    ["(1", "A ( needs its closing )", 2],
    ['"open', 'A text needs its closing "', 0],
    ["{open", "A name needs its closing }", 0],
    ["1 2", "An operator such as + or & is missing here", 2],
    ["1 # 2", "“#” is not part of a formula", 2],
    ["SUM(1 2)", "A comma or ) is missing here", 6],
    ["* 2", "Something is missing before this", 0],
    ["revenue + 1", "Write names in braces: {revenue}", 0],
  ];
  for (const [text, message, from] of cases) {
    const { ast, diagnostics } = parse(text);
    assert.equal(ast, null, text);
    assert.equal(diagnostics.length, 1, text);
    assert.equal(diagnostics[0].code, "bad-formula");
    assert.equal(diagnostics[0].message, message, text);
    assert.equal(diagnostics[0].from, from, text);
  }
  assert.deepEqual(parse("revenue + 1").diagnostics[0].fix, {
    title: "Write {revenue}",
    from: 0,
    to: 7,
    insert: "{revenue}",
  });
  assert.equal(parse("(".repeat(100) + "1" + ")".repeat(100)).ast, null);
  assert.equal(parse("-".repeat(500) + "1").ast, null);
  assert.equal(parse("1+".repeat(5000) + "1").ast, null);
});

test("check: the codes and their words", () => {
  assert.deepEqual(problems("{revenue} - {cost}"), []);
  const unknown = problems("{Statu} = 1", "table")[0];
  assert.equal(unknown.code, "unknown-reference");
  assert.equal(
    unknown.message,
    "Nothing here is called {Statu}. Did you mean {status}?",
  );
  assert.deepEqual(unknown.fix, {
    title: "Change to {Status}",
    from: 0,
    to: 7,
    insert: "{status}",
  });
  assert.equal(unknown.severity, "error");
  assert.equal(problems("{zzzzzz}")[0].fix, undefined);
  // A label of one case, or a one-letter slip, is found; a stranger is not.
  assert.equal(problems("{REVENUE}")[0].fix.insert, "{revenue}");
  assert.equal(problems("{Revnue}")[0].fix.insert, "{revenue}");
  assert.equal(problems("{y}")[0].fix?.insert, undefined);

  const misspelt = problems("SUMM({revenue})")[0];
  assert.equal(misspelt.code, "unknown-function");
  assert.equal(
    misspelt.message,
    "There is no function SUMM. Did you mean SUM?",
  );
  assert.deepEqual(
    [misspelt.from, misspelt.to, misspelt.fix.insert],
    [0, 4, "SUM"],
  );
  assert.equal(problems("FROBNICATE(1)")[0].fix, undefined);

  assert.deepEqual(codes("IF(1)"), ["wrong-arguments"]);
  assert.equal(
    problems("IF(1)")[0].message,
    "IF(condition, value_if_true, [value_if_false]): a value is missing.",
  );
  assert.equal(
    problems("ABS(1, 2)")[0].message,
    "ABS(number): one value too many.",
  );
  assert.deepEqual(codes("IFS(TRUE, 1, FALSE)"), ["wrong-arguments"]);
  assert.deepEqual(codes("IFS(TRUE, 1, FALSE, 2)"), []);
  assert.deepEqual(codes("TODAY(1)"), ["wrong-arguments"]);
  assert.deepEqual(codes("SUM()"), ["wrong-arguments"]);
  assert.deepEqual(codes("ALLROWS(1 + 1)"), ["wrong-arguments"]);
  assert.deepEqual(codes("SUM(ALLROWS({revenue}, {status}))"), []);
  // Problems inside arguments are still found.
  assert.deepEqual(codes("IF(SUMM(1), {nope}, 2)"), [
    "unknown-function",
    "unknown-reference",
  ]);
});

test("check: functions by place", () => {
  assert.deepEqual(codes("RUNNING({revenue})", "chart"), []);
  assert.deepEqual(codes("PREVIOUS({revenue}, {status})", "chart"), []);
  assert.deepEqual(codes("FIRSTVALUE({revenue})", "chart"), []);
  const table = problems("RUNNING({revenue})", "table")[0];
  assert.equal(table.code, "order-function");
  assert.equal(
    table.message,
    "RUNNING works in charts only: the rows of a table have no fixed order.",
  );
  assert.deepEqual([table.from, table.to], [0, 7]);
  for (const kind of ["document", "story", "whiteboard"]) {
    assert.deepEqual(
      codes("PREVIOUS({revenue})", kind),
      ["order-function"],
      kind,
    );
    assert.deepEqual(
      codes("ALLROWS({revenue})", kind),
      ["order-function"],
      kind,
    );
  }
  assert.deepEqual(codes("SUM(ALLROWS({revenue}))", "table"), []);
  assert.deepEqual(codes("SUM(ALLROWS({revenue}))", "chart"), []);
  // The misspelling of a chart function in a table is not suggested from the chart list.
  assert.notEqual(
    problems("RUNNIN({revenue})", "table")[0].fix?.insert,
    "RUNNING",
  );
});

test("check: names Atlas leaves out", () => {
  for (const text of [
    "RAND()",
    'INDIRECT("A1")',
    'WEBSERVICE("https://example.com")',
    "NOW()",
    "OFFSET({revenue}, 1)",
  ]) {
    assert.deepEqual(codes(text), ["not-available"], text);
  }
  const lookup = problems("VLOOKUP({revenue}, {cost}, 2)")[0];
  assert.equal(lookup.code, "not-available");
  assert.equal(
    lookup.message,
    "VLOOKUP is not available. Connect the two tables instead.",
  );
  for (const name of ["HLOOKUP", "XLOOKUP", "INDEX", "MATCH"])
    assert.equal(NOT_AVAILABLE[name], "Connect the two tables instead");
  assert.deepEqual(Object.keys(NOT_AVAILABLE).sort(), [
    "CELL",
    "FILTERXML",
    "HLOOKUP",
    "HYPERLINK",
    "INDEX",
    "INDIRECT",
    "INFO",
    "MATCH",
    "NOW",
    "OFFSET",
    "RAND",
    "RANDBETWEEN",
    "VLOOKUP",
    "WEBSERVICE",
    "XLOOKUP",
  ]);
  assert.equal(NOT_AVAILABLE.RAND.length > 0, true);
});

test("check: a calculation that uses itself, directly or round a corner", () => {
  const direct = problems("{revenue} + 1", "table", { self: "revenue" });
  assert.equal(direct[0].code, "circle");
  assert.equal(direct[0].message, "This calculation uses itself");
  assert.deepEqual([direct[0].from, direct[0].to], [0, 9]);
  const graph = { cost: ["revenue"], revenue: ["cost"], status: [] };
  const dependsOn = (key) => graph[key] ?? [];
  assert.deepEqual(
    codes("{cost} + 1", "table", { self: "revenue", dependsOn }),
    ["circle"],
  );
  assert.deepEqual(
    codes("{status}", "table", { self: "revenue", dependsOn }),
    [],
  );
  assert.deepEqual(codes("{cost}", "table", { self: "revenue" }), []);
  // A circle between others does not hang the walk.
  assert.deepEqual(codes("{cost}", "table", { self: "x", dependsOn }), []);
});

test("check: names in the text as the editor shows it", () => {
  const diagnostics = checkText("{Statu}", {
    kind: "table",
    names: NAMES,
    match: "label",
  }).diagnostics;
  assert.equal(diagnostics[0].fix.insert, "{Status}");
  assert.deepEqual(codes("{Status}", "table", { match: "label" }), []);
});

test("the function list holds exactly version 1 and every entry is well formed", () => {
  const groups = {
    Logic:
      "IF IFS AND OR NOT XOR SWITCH IFERROR IFNA ISBLANK ISNUMBER ISTEXT ISERROR",
    Numbers:
      "SUM AVERAGE MIN MAX COUNT COUNTA COUNTBLANK MEDIAN PRODUCT SUMIF COUNTIF AVERAGEIF ROUND ROUNDUP ROUNDDOWN INT ABS MOD POWER SQRT CEILING FLOOR",
    Text: "CONCAT TEXTJOIN LEFT RIGHT MID LEN UPPER LOWER PROPER TRIM SUBSTITUTE REPLACE FIND SEARCH TEXT VALUE REPT EXACT",
    Dates:
      "TODAY DATE YEAR MONTH DAY WEEKDAY WEEKNUM DAYS DATEDIF EDATE EOMONTH WORKDAY NETWORKDAYS",
    Atlas: "ALLROWS RUNNING PREVIOUS FIRSTVALUE",
  };
  for (const [group, names] of Object.entries(groups))
    assert.deepEqual(
      FORMULA_FUNCTIONS.filter((fn) => fn.group === group).map((fn) => fn.name),
      names.split(" "),
      group,
    );
  assert.equal(FORMULA_FUNCTIONS.length, 70);
  assert.equal(new Set(FORMULA_FUNCTIONS.map((fn) => fn.name)).size, 70);
  for (const fn of FORMULA_FUNCTIONS) {
    assert.ok(fn.signature.startsWith(`${fn.name}(`), fn.name);
    assert.ok(fn.meaning.length > 10 && fn.example.length > 0, fn.name);
    assert.ok(fn.minArgs <= fn.maxArgs, fn.name);
    assert.ok(fn.availableIn.length > 0, fn.name);
    // The example is a formula of the language, with no problem of its own in its places.
    const names = ["Revenue", "Cost", "Status", "Due"].map((label) => ({
      key: label,
      label,
      type: "number",
    }));
    const { ast, diagnostics } = parse(fn.example);
    assert.deepEqual(diagnostics, [], fn.example);
    const own = check(ast, {
      kind: fn.availableIn[0],
      names: [
        ...names,
        ...Array.from("ABCDEFGHJKLMNPQRSTUVWXYZ", (c) => ({
          key: c,
          label: c,
          type: "number",
        })),
        ...[
          "Risk",
          "Day rate",
          "Rate",
          "Name",
          "Code",
          "Start",
          "Hours",
          "Day",
          "Size",
          "Spent",
          "Budget",
          "Match",
          "Region",
          "Supplier",
          "First",
          "Last",
          "Stars",
          "Side",
          "Area",
        ].map((label) => ({ key: label, label, type: "number" })),
      ],
    });
    assert.deepEqual(own, [], fn.example);
  }
  assert.equal(functionByName("sum").name, "SUM");
  assert.equal(functionByName("nope"), undefined);
  assert.deepEqual(
    FORMULA_FUNCTIONS.filter((fn) => !fn.availableIn.includes("table")).map(
      (fn) => fn.name,
    ),
    ["RUNNING", "PREVIOUS", "FIRSTVALUE"],
  );
  assert.deepEqual(paramAt(functionByName("IFS"), 3).name, "value");
  assert.deepEqual(paramAt(functionByName("SUM"), 9).name, "number");
  assert.equal(paramAt(functionByName("IF"), 2).kind, "any");
  assert.equal(
    functionByName("TEXTJOIN").signature,
    "TEXTJOIN(separator, ignore_empty, text1, [text2], …)",
  );
});

test("labels: shown for keys and read back; renaming changes no stored formula", () => {
  const names = [{ key: "rev", label: "Revenue" }];
  assert.equal(showFormula("{rev} * 2", names), "{Revenue} * 2");
  assert.equal(readFormula("{Revenue} * 2", names), "{rev} * 2");
  const spaced = [
    { key: "day_rate", label: "Day rate" },
    { key: "day", label: "Day" },
    { key: "day_2", label: "Day rate 2" },
  ];
  const stored = "{day_rate} + {day} + {day_2}";
  const shown = showFormula(stored, spaced);
  assert.equal(shown, "{Day rate} + {Day} + {Day rate 2}");
  assert.equal(readFormula(shown, spaced), stored);
  // Quotes, other text and spacing stay as they are.
  const quoted = '{rev}&"{rev} and {Revenue}"  &  {rev}';
  assert.equal(
    showFormula(quoted, names),
    '{Revenue}&"{rev} and {Revenue}"  &  {Revenue}',
  );
  assert.equal(
    readFormula('{Revenue}&"{Revenue}"', names),
    '{rev}&"{Revenue}"',
  );
  // A name that is not known stays; a label in any case and spaces round it are found.
  assert.equal(showFormula("{gone} + {rev}", names), "{gone} + {Revenue}");
  assert.equal(readFormula("{ revenue } + {gone}", names), "{rev} + {gone}");
  // Renaming the label leaves the stored formula alone.
  const renamed = [{ key: "rev", label: "Sales" }];
  assert.equal(
    readFormula(showFormula("{rev} * 2", renamed), renamed),
    "{rev} * 2",
  );
  // Reading also cleans: =, ×, ÷, function names in capitals; text is never touched.
  assert.equal(
    readFormula('= sum({Revenue}) × 2 ÷ len("a × b")', names),
    'SUM({rev}) * 2 / LEN("a × b")',
  );
  // Unclosed input is left alone; an ambiguous label stays as typed.
  assert.equal(readFormula("{Reve", names), "{Reve");
  assert.equal(readFormula('"open {Revenue}', names), '"open {Revenue}');
  const twins = [
    { key: "a", label: "Same" },
    { key: "b", label: "Same" },
  ];
  assert.equal(readFormula("{Same}", twins), "{Same}");
  // A label that holds a brace is shown as its key.
  assert.equal(showFormula("{a}", [{ key: "a", label: "A}B" }]), "{a}");
});

test("check: a suggestion names what its fix inserts; TRUE() and a missing kind", () => {
  const names = [{ key: "a", label: "A", type: "number" }];
  const unknown = checkText("{A}", { kind: "chart", names }).diagnostics[0];
  assert.equal(
    unknown.message,
    "Nothing here is called {A}. Did you mean {a}?",
  );
  assert.equal(unknown.fix.insert, "{a}");
  const labels = checkText("{a}", { kind: "chart", names, match: "label" })
    .diagnostics[0];
  assert.equal(labels.message, "Nothing here is called {a}. Did you mean {A}?");
  assert.equal(labels.fix.insert, "{A}");

  const truth = problems("TRUE()")[0];
  assert.equal(truth.code, "unknown-function");
  assert.equal(truth.message, "TRUE is written without brackets: TRUE.");
  assert.deepEqual(truth.fix, {
    title: "Change to TRUE",
    from: 0,
    to: 6,
    insert: "TRUE",
  });
  assert.equal(problems("FALSE()")[0].fix.insert, "FALSE");

  // No kind, or one that does not exist: read as a chart, not every function refused.
  for (const kind of [undefined, "nonsense"])
    assert.deepEqual(
      checkText("RUNNING({revenue})", { kind, names: NAMES }).diagnostics,
      [],
    );
  assert.deepEqual(check(parse("1 + 1").ast, undefined), []);
});
