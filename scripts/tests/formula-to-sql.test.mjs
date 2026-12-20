/**
 * DG-583: the shape of the formula language's PostgreSQL form (src/spec/formula/to-sql.mjs):
 * literals are bind parameters, never SQL text; column references are the caller's expressions;
 * errors are a second expression; formulas without a SQL form say why. The answers themselves are
 * proven against PostgreSQL in scripts/integration/formula-to-sql-conformance.test.mjs.
 *
 * Run: node --test scripts/tests/formula-to-sql.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  FORMULA_FUNCTIONS,
  orderBySql,
  parse,
  serialToDateSql,
  toSql,
} from "../../src/spec/formula/index.mjs";

const TYPES = {
  due: "date",
  status: "text",
  rate: "number",
  days: "number",
  done: "check",
  region: "choice",
};
const column = (key) =>
  Object.hasOwn(TYPES, key)
    ? { sql: `t.c_${key}`, type: TYPES[key] }
    : undefined;
const translate = (formula, options = {}) =>
  toSql(formula, { column, today: 46373, ...options });

/** The `$n` placeholders of a SQL text, in order of first appearance. */
const placeholders = (sql) => [
  ...new Set([...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]))),
];

test("the acceptance formula becomes one expression with every literal bound", () => {
  const result = translate(
    'IF(AND({due} < TODAY() + 7, {status} <> "Done"), "Soon", "")',
  );
  assert.equal(result.reason, undefined, result.message);
  assert.deepEqual(result.params, [46373, 7, "Done", "Soon", ""]);
  assert.deepEqual(placeholders(result.sql).sort(), [1, 2, 3, 4, 5]);
  assert.equal(result.type, "text");
  assert.equal(result.kind, "text");
  assert.equal(result.windowed, false);
  assert.match(result.sql, /t\.c_due/);
  assert.match(result.sql, /t\.c_status/);
  assert.equal(result.error, "NULL::text");
});

test("a number answer is rounded to 15 digits and its errors are a second expression", () => {
  const product = translate("{rate}*{days}");
  assert.match(product.sql, /::numeric::float8$/);
  assert.equal(product.error, "NULL::text");
  assert.deepEqual(product.params, []);
  const division = translate("{rate}/{days}");
  assert.match(division.sql, /NULLIF/);
  assert.match(division.error, /'#DIV\/0!'/);
});

test("parameters start at firstParam and TODAY can be a SQL date", () => {
  const result = translate('{status} & "x"', { firstParam: 4 });
  assert.deepEqual(result.params, ["x"]);
  assert.deepEqual(placeholders(result.sql), [4]);
  const today = translate("TODAY() - {due}", { today: "$9::date" });
  assert.match(today.sql, /\(\$9::date\)::date/);
  assert.deepEqual(today.params, []);
  const unset = toSql("TODAY()", { column });
  assert.match(unset.sql, /CURRENT_DATE/);
});

test("text an author writes never reaches the SQL text", () => {
  const attacks = [
    "x'; DROP TABLE rows; --",
    'a"; SELECT 1; --',
    "1); SELECT pg_sleep(9",
    "'' OR 1=1",
    "\\'; COMMIT;",
  ];
  for (const attack of attacks) {
    const written = attack.replaceAll('"', '""');
    const result = translate(
      `IF({status} = "${written}", "${written}", LEFT("${written}", 2) & {status})`,
    );
    assert.equal(result.reason, undefined, result.message);
    assert.ok(result.params.includes(attack), attack);
    assert.ok(!result.sql.includes(attack), `SQL holds ${attack}`);
    assert.ok(!result.error.includes(attack), `error SQL holds ${attack}`);
  }
});

test("a column key with quotes or semicolons reaches the caller, not the SQL", () => {
  const seen = [];
  const key = "a'; DROP TABLE t; --";
  const result = toSql(
    {
      type: "binary",
      op: "+",
      left: { type: "ref", key },
      right: { type: "number", value: 1 },
    },
    {
      column: (k) => {
        seen.push(k);
        return { sql: "t.safe_column", type: "number" };
      },
    },
  );
  assert.deepEqual(seen, [key]);
  assert.ok(!result.sql.includes("DROP"));
  assert.match(result.sql, /t\.safe_column/);
});

test("every placeholder has a parameter, and folded calls leave none unused", () => {
  for (const formula of [
    'YEAR("2026-12-17") + {rate}',
    'ROUND("2.5", 0) * {days}',
    'SUM("3", {rate}, 2)',
    '{status} & UPPER("ab") & 1.5',
  ]) {
    const result = translate(formula);
    assert.equal(result.reason, undefined, `${formula}: ${result.message}`);
    assert.deepEqual(
      placeholders(result.sql).sort((a, b) => a - b),
      result.params.map((_, index) => index + 1),
      formula,
    );
  }
});

test("ALLROWS becomes window aggregates over the group", () => {
  const result = translate("{rate} / SUM(ALLROWS({rate}, {region}))");
  assert.equal(result.windowed, true);
  assert.match(result.sql, /sum\(.*\) OVER \(PARTITION BY NULLIF\(lower\(/);
  const ordered = translate("SUM(ALLROWS({rate}))", { order: "t.position" });
  assert.match(ordered.sql, /OVER \( ORDER BY t\.position ROWS BETWEEN/);
});

test("a value read several times is worked out once, never inside a window", () => {
  // Written out in full, this quarter label was 140,000 characters and refused as too large.
  const quarter = translate('YEAR({due})&"-Q"&ROUNDUP(MONTH({due})/3,0)');
  assert.equal(quarter.reason, undefined, quarter.message);
  assert.ok(quarter.sql.length < 10000, `${quarter.sql.length} characters`);
  assert.match(
    quarter.sql,
    /\(SELECT .* FROM \(SELECT .* AS atlas_v\d+\) AS atlas_v\d+_\)/,
  );
  const monthEnd = translate("DATE(YEAR({due}), MONTH({due}) + 1, 0)");
  assert.ok(monthEnd.sql.length + monthEnd.error.length < 10000);
  // A window function inside a sub-select would see one row: windows are written out.
  const windowed = translate("ROUND(SUM(ALLROWS({rate})), 1)");
  assert.equal(windowed.windowed, true);
  assert.doesNotMatch(windowed.sql, /\(SELECT/);
});

test("IF leaves the error of the branch it does not take unread", () => {
  const result = translate("IF({days} = 0, 0, {rate} / {days})");
  assert.equal(result.reason, undefined, result.message);
  // The division's #DIV/0! sits behind the condition: a row with days 0 takes the other branch.
  assert.match(
    result.error,
    /^\(CASE WHEN .* THEN NULL(::text)? ELSE .*#DIV\/0!.* END\)$/s,
  );
});

test("SUBSTITUTE with a new text that can be empty removes the old text", () => {
  const result = translate('SUBSTITUTE({status}, "a", {status})');
  assert.equal(result.reason, undefined, result.message);
  assert.match(result.sql, /COALESCE\(\(t\.c_status\)::text, ''\)\)$/);
});

test("DATE and EDATE never build a PostgreSQL date beyond its range", () => {
  for (const formula of [
    "DATE({days} - 3000, 1, -999999)",
    "EDATE({due}, -100000)",
  ]) {
    const result = translate(formula);
    assert.equal(result.reason, undefined, result.message);
    assert.doesNotMatch(
      result.sql,
      /make_date|make_interval|interval/,
      formula,
    );
  }
});

test("a bind nested in another never takes the outer one's name", () => {
  // civilSerial's year of era is (yy - era * 400): two different bound values. When nested
  // binds shared a placeholder, both became one name and the date was wrong.
  for (const formula of ["DATE({days}, 1, 1)", "EDATE({due}, 1)"]) {
    const { sql } = translate(formula);
    const match = sql.match(/\((atlas_v\d+) - (atlas_v\d+) \* 400\)/);
    assert.ok(match, `${formula}: no year of era`);
    assert.notEqual(match[1], match[2], formula);
  }
});

test("DATE of a number beyond any date is #VALUE!, never an overflow", () => {
  for (const formula of ["DATE({rate}, 1, 1)", "DATE(2000, {rate}, 1)"]) {
    const result = translate(formula);
    assert.equal(result.reason, undefined, result.message);
    assert.match(result.sql, /LEAST\(GREATEST\(/, formula);
  }
});

test("formulas without a SQL form say why", () => {
  const reasons = {
    "RUNNING({rate})": "order-function",
    "PREVIOUS({rate})": "order-function",
    "FIRSTVALUE({rate})": "order-function",
    "MEDIAN({rate}, {days})": "no-sql-form",
    'IF({rate} > 1, "a", 1)': "mixed-kinds",
    "{status} + 1": "text-as-number",
    "{nothing}": "unknown-column",
    "NOSUCH({rate})": "unknown-function",
    "ALLROWS({rate}) + 1": "list-here",
    "SUM(ALLROWS(SUM(ALLROWS({rate}))))": "nested-list",
    "SUM(ALLROWS({rate} / {days}))": "needs-order",
    'SUBSTITUTE({status}, "a", "b", 1)': "no-sql-form",
    "1 +": "not-parsed",
  };
  for (const [formula, reason] of Object.entries(reasons)) {
    const result = translate(formula);
    assert.equal(
      result.reason,
      reason,
      `${formula}: ${JSON.stringify(result)}`,
    );
    assert.equal(typeof result.message, "string");
  }
  const big = Array.from({ length: 12 }, () => "{rate}").reduce(
    (sum, part) => `(${sum}+${part})`,
  );
  assert.equal(translate(big, { maxLength: 2000 }).reason, "too-large");
  // A constant call without a SQL form is worked out once, as JavaScript would.
  const folded = translate("NOW()");
  assert.equal(folded.error, "'#NAME?'::text");
  assert.equal(
    translate('YEAR("2026-12-17")', { fold: false }).reason,
    "text-as-number",
  );
});

test("a parsed tree or a parse result is accepted as well as text", () => {
  const { ast } = parse("{rate} + 1");
  assert.equal(translate(ast).sql, translate("{rate} + 1").sql);
  assert.equal(translate({ ast }).sql, translate("{rate} + 1").sql);
});

test("the SQL flag marks exactly the translated functions", () => {
  const flagged = FORMULA_FUNCTIONS.filter((fn) => fn.sql).map((fn) => fn.name);
  for (const name of [
    "IF",
    "IFS",
    "AND",
    "OR",
    "NOT",
    "ISBLANK",
    "SUM",
    "AVERAGE",
    "MIN",
    "MAX",
    "COUNT",
    "COUNTA",
    "ROUND",
    "ROUNDUP",
    "ROUNDDOWN",
    "INT",
    "ABS",
    "MOD",
    "POWER",
    "LEFT",
    "RIGHT",
    "MID",
    "LEN",
    "UPPER",
    "LOWER",
    "TRIM",
    "CONCAT",
    "SUBSTITUTE",
    "TODAY",
    "DATE",
    "YEAR",
    "MONTH",
    "DAY",
    "DAYS",
    "EDATE",
    "ALLROWS",
  ])
    assert.ok(flagged.includes(name), name);
  for (const name of ["RUNNING", "PREVIOUS", "FIRSTVALUE"])
    assert.ok(!flagged.includes(name), name);
  for (const fn of FORMULA_FUNCTIONS.filter(
    (f) => !f.sql && f.availableIn.includes("table"),
  )) {
    const args = Array.from(
      { length: Math.max(fn.minArgs, 1) },
      () => "{rate}",
    ).join(", ");
    assert.equal(
      translate(`${fn.name}(${args})`).reason,
      "no-sql-form",
      fn.name,
    );
  }
});

test("the ordering and date helpers", () => {
  const result = translate("{rate}/{days}");
  const order = orderBySql(result, "desc");
  assert.ok(order.startsWith(`(${result.error}) IS NOT NULL, `));
  assert.ok(order.endsWith(" DESC NULLS LAST"));
  assert.match(serialToDateSql("x"), /^\(DATE '1899-12-30' \+ floor\(/);
});
