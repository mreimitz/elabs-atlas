/**
 * DG-583: formula columns in tables (src/spec/table-formula.mjs) on the formula language of
 * DG-596. Kinds derived from the formula and the columns it reads, never from results; the
 * table place of the checker (RUNNING, PREVIOUS and FIRSTVALUE are `order-function`, ALLROWS is
 * allowed); circles through other formula columns; lists from a cell with several links and the
 * functions that take them; `hidden-source` for a formula reading a table the reader may not
 * open; values for exactly the rows given.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { dateToSerial } from "../../src/spec/formula/values.mjs";
import {
  HIDDEN_SOURCE,
  directReads,
  evaluateTableFormulas,
  tableFormulaEntryKind,
  tableFormulaChecks,
  tableFormulaKinds,
  tableFormulaPlan,
  takesSingleValues,
} from "../../src/spec/table-formula.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";

const TODAY = dateToSerial("2026-12-17");

const ORDERS = [
  { key: "no", label: "Order", type: "text" },
  { key: "sup", label: "Supplier", type: "link", table: "ws/x", many: true },
  { key: "one", label: "Main", type: "link", table: "ws/x" },
  {
    key: "rate",
    label: "Day rate",
    type: "lookup",
    via: "sup",
    column: "rate",
  },
  {
    key: "mainRate",
    label: "Main rate",
    type: "lookup",
    via: "one",
    column: "rate",
  },
  { key: "days", label: "Days", type: "number" },
  { key: "due", label: "Due", type: "date" },
  { key: "done", label: "Done", type: "check" },
  {
    key: "status",
    label: "Status",
    type: "choice",
    options: ["Open", "In progress", "Done"],
  },
];
const formula = (key, text) => ({
  key,
  label: key,
  type: "formula",
  formula: text,
});
const columns = (...formulas) => [...ORDERS, ...formulas];

test("each formula column's kind is derived from the formula and the kinds it reads", () => {
  const kinds = tableFormulaKinds(
    columns(
      formula("price", "SUM({rate}) * {days}"),
      formula(
        "soon",
        'IF(AND({due} < TODAY() + 7, {status} <> "Done"), "Soon", "")',
      ),
      formula("next", "{due} + 7"),
      formula("left", "{due} - TODAY()"),
      formula("late", "{due} < TODAY()"),
      formula("rates", "{rate}"),
      formula("all", "ALLROWS({days})"),
      formula("label", '{no} & " (" & {days} & ")"'),
      formula("same", "{price}"),
      formula("eitherWay", 'IF({done}, {days}, "none")'),
      formula("orEmpty", 'IF({done}, {days}, "")'),
      formula("switch", 'SWITCH({status}, "Open", {due}, "Done", TODAY())'),
      formula("main", "{mainRate}"),
    ),
  );
  assert.deepEqual(kinds, {
    price: "number",
    soon: "text",
    next: "date",
    left: "number",
    late: "boolean",
    rates: "list",
    all: "list",
    label: "text",
    same: "number",
    eitherWay: "text",
    orEmpty: "number",
    switch: "date",
    // A lookup through a link to one row takes its linked column's kind; the definition does
    // not hold it, so it is text unless the reader names it.
    main: "text",
  });
  assert.equal(
    tableFormulaKinds(columns(formula("main", "{mainRate}")), {
      lookupKind: () => "number",
    }).main,
    "number",
  );
});

test("the kind never comes from results: an empty table and a full one derive the same kind", () => {
  const cols = columns(formula("x", 'IF({days} > 2, "many", "few")'));
  const before = tableFormulaKinds(cols);
  evaluateTableFormulas({
    columns: cols,
    rows: [{ cells: { days: 1 } }],
    today: TODAY,
  });
  assert.deepEqual(tableFormulaKinds(cols), before);
  assert.equal(before.x, "text");
});

test("RUNNING, PREVIOUS and FIRSTVALUE are order-function in a table; ALLROWS is allowed", () => {
  const checks = tableFormulaChecks(
    columns(
      formula("r", "RUNNING({x})"),
      formula("p", "PREVIOUS({days})"),
      formula("f", "FIRSTVALUE({days})"),
      formula("a", "{days} / SUM(ALLROWS({days}))"),
      formula("g", "SUM(ALLROWS({days}, {status}))"),
    ),
  );
  for (const key of ["r", "p", "f"])
    assert.ok(
      checks[key].some((d) => d.code === "order-function"),
      `${key}: ${JSON.stringify(checks[key])}`,
    );
  assert.deepEqual(checks.a, []);
  assert.deepEqual(checks.g, []);
});

test("a formula that needs itself, directly or through other formula columns, is a circle", () => {
  const checks = tableFormulaChecks(
    columns(
      formula("a", "{b} + 1"),
      formula("b", "{c} * 2"),
      formula("c", "{a} + {days}"),
      formula("self", "{self} + 1"),
      formula("after", "{days} + 1"),
      formula("reader", "{after} + 1"),
    ),
  );
  for (const key of ["a", "b", "c", "self"])
    assert.deepEqual(
      checks[key].map((d) => d.code),
      ["circle"],
      key,
    );
  assert.deepEqual(checks.after, []);
  assert.deepEqual(checks.reader, []);
  // The save refuses it with the contract's code.
  const yaml = `table: 1
title: T
one: row
columns:
  - { key: days, label: Days, type: number }
  - { key: a, label: A, type: formula, formula: "{b} + 1" }
  - { key: b, label: B, type: formula, formula: "{a} + {days}" }
views:
  - { id: all, name: All, kind: grid }
`;
  const loaded = loadTable(yaml);
  assert.equal(loaded.source, null);
  assert.deepEqual(
    loaded.diagnostics.map((d) => `${d.code}:${d.subject}`),
    ["circle:a", "circle:b"],
  );
});

test("names are stored keys: a label in braces is an unknown column at save, with DG-596's fix", () => {
  const checks = tableFormulaChecks(columns(formula("x", "{Days} * 2")));
  assert.equal(checks.x[0].code, "unknown-reference");
  assert.equal(checks.x[0].fix.insert, "{days}");
});

test("SUM over a two-link list [1450, 1100] is 2550, over no links 0; the list functions take it", () => {
  const cols = columns(
    formula("sum", "SUM({rate})"),
    formula("count", "COUNT({rate})"),
    formula("average", "AVERAGE({rate})"),
    formula("min", "MIN({rate})"),
    formula("max", "MAX({rate})"),
    formula("join", 'TEXTJOIN(", ", TRUE, {rate})'),
    formula("links", "COUNTA({sup})"),
  );
  const values = evaluateTableFormulas({
    columns: cols,
    rows: [{ cells: {} }, { cells: {} }],
    inputs: {
      rate: [[1450, 1100], []],
      sup: [["r1", "r2"], []],
    },
    today: TODAY,
  });
  assert.deepEqual(values[0], {
    sum: 2550,
    count: 2,
    average: 1275,
    min: 1100,
    max: 1450,
    join: "1450, 1100",
    links: 2,
  });
  // Excel: SUM, COUNT, MIN and MAX of nothing are 0, TEXTJOIN is empty (left out),
  // AVERAGE of nothing is #DIV/0!.
  assert.equal(values[1].sum, 0);
  assert.equal(values[1].count, 0);
  assert.equal(values[1].min, 0);
  assert.equal(values[1].max, 0);
  assert.equal(values[1].links, 0);
  assert.equal("join" in values[1], false);
  assert.equal(values[1].average.error, "#DIV/0!");
});

test("a list-kind formula column answers its list: link order, an item's error kept, none is []", () => {
  const cols = columns(
    formula("rates", "{rate}"),
    formula("plus", "{rate} + 1"),
    formula("sum", "SUM({rates})"),
    formula("all", "ALLROWS({days})"),
  );
  const bad = { error: "#DIV/0!", message: "Divide by zero" };
  const values = evaluateTableFormulas({
    columns: cols,
    rows: [{ cells: {} }, { cells: {} }, { cells: {} }],
    inputs: { rate: [[1450, 1100], [], [7, bad]] },
    today: TODAY,
  });
  assert.deepEqual(values[0].rates, [1450, 1100]);
  assert.deepEqual(values[1].rates, []);
  assert.deepEqual(values[2].rates, [7, bad]);
  // A formula reading a list column takes the list as a range, as Excel does.
  assert.equal(values[0].sum, 2550);
  assert.equal(values[1].sum, 0);
  // A list where one value is needed is #VALUE!, as Excel does for a range.
  assert.equal(values[0].plus.error, "#VALUE!");
  assert.equal(values[1].plus.error, "#VALUE!");
  // ALLROWS over the whole table is never a list of every row in every row.
  assert.equal(values[0].all.error, "#VALUE!");
});

test("the fixture row: Due 2026-12-22, Status In progress, today 2026-12-17 gives Soon", () => {
  const cols = columns(
    formula(
      "soon",
      'IF(AND({due} < TODAY() + 7, {status} <> "Done"), "Soon", "")',
    ),
    formula("next", "{due} + 7"),
  );
  const [row, done] = evaluateTableFormulas({
    columns: cols,
    rows: [
      { cells: { due: "2026-12-22", status: "In progress" } },
      { cells: { due: "2026-12-22", status: "Done" } },
    ],
    today: TODAY,
  });
  assert.equal(row.soon, "Soon");
  assert.equal(row.next, "2026-12-29");
  // An empty answer is left out, as an empty stored cell is.
  assert.equal("soon" in done, false);
});

test("a formula reading a column the reader may not open answers hidden-source, never a value", () => {
  const cols = columns(
    formula("price", "SUM({rate}) * {days}"),
    formula("twice", "{price} * 2"),
    formula("safe", "{days} * 2"),
  );
  const values = evaluateTableFormulas({
    columns: cols,
    rows: [{ cells: { days: 3 } }],
    inputs: { rate: [[1450, 1100]] },
    hidden: ["rate"],
    today: TODAY,
  });
  assert.deepEqual(values[0], {
    price: HIDDEN_SOURCE,
    twice: HIDDEN_SOURCE,
    safe: 6,
  });
  assert.equal(JSON.stringify(values).includes("7650"), false);
  // The same inputs, readable: the value.
  const open = evaluateTableFormulas({
    columns: cols,
    rows: [{ cells: { days: 3 } }],
    inputs: { rate: [[1450, 1100]] },
    today: TODAY,
  });
  assert.equal(open[0].price, 7650);
});

test("values for exactly the rows given; errors keep DG-596's codes; a marked cell as typed", () => {
  const cols = columns(
    formula("per", "100 / {days}"),
    formula("a", "{b} + 1"),
    formula("b", "{a} + 1"),
  );
  const values = evaluateTableFormulas({
    columns: cols,
    rows: [
      { cells: { days: 4 } },
      { cells: { days: 0 } },
      { cells: { days: { v: "8", bad: true } } },
    ],
    today: TODAY,
  });
  assert.equal(values.length, 3);
  assert.equal(values[0].per, 25);
  assert.equal(values[1].per.error, "#DIV/0!");
  assert.equal(values[2].per, 12.5);
  assert.equal(values[0].a.error, "#REF!");
  // `only` works out the columns asked for (and what they read), nothing else.
  const only = evaluateTableFormulas({
    columns: cols,
    rows: [{ cells: { days: 4 } }],
    only: ["per"],
    today: TODAY,
  });
  assert.deepEqual(only, [{ per: 25 }]);
});

test("ALLROWS is worked out over the rows given, for the whole table or per group", () => {
  const cols = columns(
    formula("share", "{days} / SUM(ALLROWS({days}))"),
    formula("inGroup", "SUM(ALLROWS({days}, {status}))"),
    formula("rest", "{share} * 100"),
  );
  const plan = tableFormulaPlan(cols);
  assert.deepEqual([...plan.wholeTable].sort(), ["inGroup", "rest", "share"]);
  const values = evaluateTableFormulas({
    columns: cols,
    rows: [
      { cells: { days: 1, status: "Open" } },
      { cells: { days: 3, status: "Open" } },
      { cells: { days: 4, status: "Done" } },
    ],
    today: TODAY,
  });
  assert.deepEqual(
    values.map((v) => [v.share, v.inGroup, v.rest]),
    [
      [0.125, 4, 12.5],
      [0.375, 4, 37.5],
      [0.5, 4, 50],
    ],
  );
});

test("bad input never throws", () => {
  assert.deepEqual(
    evaluateTableFormulas({ columns: null, rows: [{}], today: TODAY }),
    [{}],
  );
  assert.deepEqual(evaluateTableFormulas({ columns: [], rows: null }), []);
  assert.deepEqual(tableFormulaKinds(undefined), {});
  assert.deepEqual(tableFormulaChecks("x"), {});
  assert.deepEqual(
    tableFormulaChecks([formula("x", "SUM(")]).x.map((d) => d.code),
    ["bad-formula"],
  );
});

test("DG-586: one entry of a list formula has the kind its list columns hold; mixed kinds and circles are text", () => {
  const entry = { rate: "number", since: "date", ok: "boolean", site: "text" };
  const list = [
    formula("rates", "IF({days} > 1, {rate}, {rate})"),
    formula("again", "{rates}"),
    formula("dates", "{since}"),
    formula("oks", "{ok}"),
    formula("sites", "{site}"),
    formula("mixed", "IF({days} > 1, {rate}, {since})"),
    formula("a", "{b}"),
    formula("b", "{a}"),
  ];
  const kind = (key) =>
    tableFormulaEntryKind(columns(...list), key, (name) => entry[name]);
  assert.deepEqual(["again", "dates", "oks", "sites", "mixed", "a"].map(kind), [
    "number",
    "date",
    "boolean",
    "text",
    "text",
    "text",
  ]);
});

// DG-593: a chart's fixed copy keeps what a formula made of all rows after one of them is deleted.
// Revert: naming MAX among the allowed ones, or passing the function's name on through arithmetic.
test("only a sum, an average or a count directly over all rows holds no single row's value", () => {
  for (const allowed of [
    "{rate} * 2",
    "SUM({rate})",
    "MAX({rate}, 1)",
    "SUM(ALLROWS({rate}))",
    "sum(allrows({rate}))",
    "AVERAGE(ALLROWS({rate}, {no}))",
    "COUNT(ALLROWS({rate})) + 1",
    "{rate} / SUM(ALLROWS({rate}))",
    'IF({rate} > AVERAGE(ALLROWS({rate})), "high", "low")',
    // It works nothing out.
    "SUM(",
  ])
    assert.equal(takesSingleValues(allowed), false, allowed);
  for (const refused of [
    "ALLROWS({rate})",
    "MAX(ALLROWS({rate}))",
    "max(allrows({rate}))",
    "MIN(ALLROWS({rate}))",
    'TEXTJOIN(", ", TRUE, ALLROWS({no}))',
    "XLOOKUP({no}, ALLROWS({no}), ALLROWS({rate}))",
    "INDEX(ALLROWS({rate}), 1)",
    "COUNTA(ALLROWS({rate}))",
    "SUMIF(ALLROWS({rate}), 1)",
    "NOSUCHFUNCTION(ALLROWS({rate}))",
    "SUM(IF(TRUE, ALLROWS({rate})))",
    "SUM(ALLROWS({rate}) * 1)",
    "SUM(-ALLROWS({rate}))",
    "SUM(ALLROWS({rate})%)",
    "SUM(ALLROWS(ALLROWS({rate})))",
    "SUM(ALLROWS({rate})) + MAX(ALLROWS({rate}))",
    "RUNNING({rate})",
    "PREVIOUS({rate})",
    "FIRSTVALUE({rate})",
  ])
    assert.equal(takesSingleValues(refused), true, refused);
  assert.deepEqual(directReads("{rate} + {mainRate}"), ["rate", "mainRate"]);
});
