/**
 * DG-583: the formula language as one PostgreSQL expression, so the database can sort and filter a
 * table by a formula column without reading every row into JavaScript.
 *
 * `toSql(formula, options)` answers `{ sql, error, params, kind, type, windowed }` or, when the
 * formula has no SQL form, `{ reason, message }`. Only the functions flagged `sql: true` in
 * `FORMULA_FUNCTIONS` are translated; each of them gives the same answer as `evaluate.mjs` on the
 * conformance fixtures (scripts/integration/formula-to-sql-conformance.test.mjs proves it).
 *
 * The representation of one formula value in SQL is two expressions:
 *   - `sql`, the value: `float8` for a number and for a date (an Excel serial day number, as in
 *     JavaScript; `serialToDateSql` turns it into a `date`), `text`, or `boolean`. SQL NULL is the
 *     empty value. A number answer is rounded to 15 significant digits, as `evaluate` rounds it.
 *   - `error`, a `text` expression: NULL when the row has a value, else the error code
 *     (`#DIV/0!`, `#VALUE!`, `#NUM!`, `#N/A`). Where `error` is not NULL, `sql` means nothing.
 * Sorting puts errors after values and empties last: `orderBySql(result, "ASC")`.
 *
 * Safety: nothing the author wrote is ever put into the SQL text. Every number and text literal is
 * a bind parameter (`params`, numbered from `firstParam`); column references become the
 * expressions the caller's `column(key)` gives. The SQL text holds only this module's own
 * constants (operators, function names, error codes, regular expressions, date constants).
 * The key passed to `column(key)` is the author's text: the caller looks it up, never pastes it.
 * `today` (as a string) and `order` are put in as written, so they must be the caller's constant
 * SQL. The regular expressions are string literals with backslashes, which assumes
 * `standard_conforming_strings = on` (PostgreSQL's default since 9.1).
 *
 * Empty values follow Excel, as `evaluate.mjs` does: empty is 0 in arithmetic (`COALESCE(x, 0)`)
 * and '' in text; division by 0 is NULL with the error `#DIV/0!`. No expression raises an error for
 * any row value except a float overflow beyond ±1.8e308 in `+`, `-` or `*` (SQLSTATE 22003): the
 * caller falls back to JavaScript then. Date functions never raise: DATE clamps its year and month
 * to ±1e9 (beyond JavaScript's dates either way, so `#VALUE!`) and works serials out in arithmetic. The JavaScript answer is the reference everywhere.
 *
 * `ALLROWS(column[, group])` becomes window aggregates (`sum(..) OVER (PARTITION BY group)`), so
 * the database works a group out once per read; a windowed expression belongs in a SELECT list
 * (wrap it in a subquery to filter on it). RUNNING, PREVIOUS and FIRSTVALUE depend on the row
 * order of a chart and have no table SQL form (`reason: "order-function"`).
 *
 * A value the translation reads several times (a date serial, a rounded number, a number shown as
 * text) is worked out once in a one-row sub-select, `(SELECT .. FROM (SELECT x AS atlas_vN) AS
 * atlas_vN_)`; written out, nested date and text formulas grew past 100,000 characters. A window
 * function is never put inside one (it would see one row), so windowed parts are written out.
 *
 * Refused rather than guessed: a text column, or a text written into a library function, used as
 * a number (`reason: "text-as-number"`): JavaScript reads numeric text there, a typed column here.
 *
 * Known differences, each outside the conformance fixtures:
 *   - JavaScript's `a + b` drops binary rounding noise below 4e-16 of the larger side; SQL does the
 *     same test, but its float sums over ALLROWS run in the window's row order only when `order`
 *     is given.
 *   - Text compares and changes case through ICU's root locale (`und-x-icu`) and orders by code
 *     point; JavaScript orders by UTF-16 code unit (they differ only between characters above
 *     U+FFFF and U+E000..U+FFFF).
 *   - ROUND, ROUNDUP and ROUNDDOWN digits beyond ±300 are `#NUM!` here.
 *   - Dates before 1900-03-01 follow the library's calendar as it is in time zones at or east of
 *     UTC; EDATE beyond three million months is `#VALUE!`. DATE and EDATE work the serial out in
 *     arithmetic (`civilSerial`), so no date leaves PostgreSQL's range and no row raises.
 *   - A constant call that has no SQL form (`YEAR("2026-12-17")`, a text written as a number of a
 *     library function) is worked out once in JavaScript when `fold` is on (the default); its
 *     number is then rounded to 15 significant digits, as a formula's answer is.
 */
import { evaluate } from "./evaluate.mjs";
import { functionByName, NOT_AVAILABLE } from "./functions.mjs";
import { parse } from "./parse.mjs";
import { inferType, isFormulaError, textToNumber } from "./values.mjs";

const D0 = "DATE '1899-12-30'";
/** The serial of 1970-01-01 and of 1 January of year 0 (1 BC). */
const UNIX_EPOCH = 25569;
const YEAR_ZERO = -693959;

const SIMPLE = /^[\w$.:]+$/;
const WINDOWED = /\bOVER \(/;

/**
 * `body(name)` with `expr` worked out once: `(SELECT body FROM (SELECT expr AS name) AS name_)`.
 * A value a translation reads several times would otherwise be written out several times, and
 * nested formulas grow exponentially. A window function inside the sub-select would see one
 * row, so an expression with a window, or a body with one, is written out instead.
 */
function bind(expr, body) {
  if (SIMPLE.test(expr) || WINDOWED.test(expr)) return body(expr);
  // The name is a one-off placeholder until the body is built: binds nested in the body pick
  // their own names first, and they must not take the placeholder of this one.
  const unnamed = `atlas_p${Math.random().toString(36).slice(2)}_`;
  const inner = body(unnamed);
  if (WINDOWED.test(inner)) return body(expr);
  // The name differs from every name the body or the expression already holds: no shared counter
  // and no module state. A body refers to the names of the binds around it, so those are avoided.
  let top = 0;
  for (const match of `${expr} ${inner}`.matchAll(/atlas_v(\d+)/g))
    top = Math.max(top, Number(match[1]));
  const name = `atlas_v${top + 1}`;
  return `(SELECT ${inner.replaceAll(unnamed, name)} FROM (SELECT ${expr} AS ${name}) AS ${name}_)`;
}

/**
 * The serial of the proleptic Gregorian day `y`-`m`-`d` (`m` 1..12, `d` any day offset), worked out
 * in float8 arithmetic (days from civil), so no year is outside PostgreSQL's date range.
 */
function civilSerial(y, m, d) {
  return bind(`(${y} - CASE WHEN ${m} <= 2 THEN 1 ELSE 0 END)`, (yy) =>
    bind(`floor(${yy} / 400)`, (era) =>
      bind(
        `(${yy} - ${era} * 400)`,
        (yoe) =>
          `(${era} * 146097 + ${yoe} * 365 + floor(${yoe} / 4) - floor(${yoe} / 100) + floor((153 * (CASE WHEN ${m} > 2 THEN ${m} - 3 ELSE ${m} + 9 END) + 2) / 5) + ${d} - 1 - 693899)`,
      ),
    ),
  );
}
const ICU = 'COLLATE "und-x-icu"';
/** JavaScript's `\s`, written as a PostgreSQL bracket expression. */
const SPACE = String.raw`[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]`;
const NOT_ASTRAL = String.raw`[^\U00010000-\U0010FFFF]`;
const ORDER_FUNCTIONS = new Set(["RUNNING", "PREVIOUS", "FIRSTVALUE"]);
const LIST_TAKERS = new Set([
  "SUM",
  "AVERAGE",
  "MIN",
  "MAX",
  "COUNT",
  "COUNTA",
  "AND",
  "OR",
]);
const DEFAULT_MAX_LENGTH = 200_000;

/** Why a formula has no SQL form; thrown inside, answered as `{ reason, message }`. */
class NoSql extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}
const refuse = (reason, message) => {
  throw new NoSql(reason, message);
};

/** An error code as a SQL literal: only the codes the language has, never author text. */
const code = (error) =>
  `'${/^#[A-Z0-9/!?]{1,8}$/.test(error) ? error : "#VALUE!"}'::text`;

/** The first error of several (each a SQL text expression or null). */
function firstError(...errors) {
  const list = errors.filter(Boolean);
  if (list.length === 0) return null;
  return list.length === 1 ? list[0] : `COALESCE(${list.join(", ")})`;
}

const NULL_OF = {
  number: "NULL::float8",
  text: "NULL::text",
  boolean: "NULL::boolean",
};

/**
 * A compiled node: `t` its type (`number`, `text`, `boolean`, or `any` for a value that is only an
 * error or empty), `v` the value expression, `e` the error expression (null: never an error),
 * `nul` whether `v` can be NULL, `ref` a column reference, `win` it holds a window function,
 * `lit` the JavaScript value of a literal, `list` an ALLROWS call.
 */
const make = (t, v, e = null, extra = {}) => ({
  t,
  v,
  e,
  nul: true,
  ref: false,
  win: false,
  ...extra,
});

const valueAs = (node, t) => (node.t === "any" ? NULL_OF[t] : node.v);

/**
 * The PostgreSQL translation of a formula.
 * @param {string|object} formula  formula text with column keys (`{due} < TODAY()`), a `parse`
 *   result, or its `ast`
 * @param {object} options
 * @param {(key: string) => ({ sql: string, type: string }|undefined)} options.column  the SQL of
 *   a column and its type (`number` numeric, `date` date, `check` boolean, `text`/`choice`/`person`
 *   text); NULL is an empty cell. `key` is untrusted author text: look it up, never put it in SQL
 * @param {number|string} [options.today]  today as a serial (bound as a parameter) or a SQL `date`
 *   expression (`$3::date`); default `CURRENT_DATE`. A string goes in as written: constant SQL only
 * @param {number} [options.firstParam]  the number of the first bind parameter (default 1)
 * @param {string} [options.order]  a SQL expression of the row order; ALLROWS sums in this order
 *   and reports the first error of a column by it. It goes in as written: constant SQL only
 * @param {boolean} [options.fold]  work a constant call without SQL form out in JavaScript
 * @param {number} [options.maxLength]  the longest SQL accepted (default 200000 characters)
 */
export function toSql(formula, options = {}) {
  let ast;
  if (typeof formula === "string") {
    const parsed = parse(formula);
    ast = parsed.ast;
    if (!ast || parsed.diagnostics?.some((d) => d.severity !== "warning"))
      return { reason: "not-parsed", message: "The formula does not read." };
  } else ast = formula?.ast !== undefined ? formula.ast : formula;
  if (!ast || typeof ast !== "object")
    return { reason: "not-parsed", message: "There is no formula." };
  if (typeof options.column !== "function")
    return { reason: "no-columns", message: "options.column is missing." };
  const first = Number.isInteger(options.firstParam) ? options.firstParam : 1;
  const params = [];
  const columns = new Map();
  const cx = {
    params,
    fold: options.fold !== false,
    order: typeof options.order === "string" ? options.order : null,
    param(value, type) {
      params.push(value);
      return `$${first + params.length - 1}::${type}`;
    },
    column(key) {
      if (!columns.has(key)) {
        let spec;
        try {
          spec = options.column(key);
        } catch {
          spec = undefined;
        }
        columns.set(key, spec);
      }
      return columns.get(key);
    },
    today: null,
  };
  cx.todaySql = () => {
    if (cx.today) return cx.today;
    const today = options.today;
    cx.today =
      typeof today === "number" && Number.isFinite(today)
        ? cx.param(today, "float8")
        : typeof today === "string" && today.trim()
          ? `((${today})::date - ${D0})::float8`
          : `(CURRENT_DATE - ${D0})::float8`;
    return cx.today;
  };
  try {
    const node = compile(ast, cx);
    if (node.list) refuse("list-here", "ALLROWS gives a list, not one value.");
    const type = node.t === "any" ? "number" : node.t;
    const v = valueAs(node, type);
    const sql = type === "number" ? `(${v})::numeric::float8` : v;
    const error = node.e ?? "NULL::text";
    const max = Number.isInteger(options.maxLength)
      ? options.maxLength
      : DEFAULT_MAX_LENGTH;
    if (sql.length + error.length > max)
      refuse("too-large", "The SQL of this formula would be too long.");
    const kind = inferType(ast, (key) => {
      const spec = cx.column(key);
      if (!spec) return undefined;
      return spec.type === "number"
        ? "number"
        : spec.type === "date"
          ? "date"
          : spec.type === "check"
            ? "boolean"
            : "text";
    });
    return { sql, error, params, kind, type, windowed: Boolean(node.win) };
  } catch (problem) {
    if (problem instanceof NoSql)
      return { reason: problem.reason, message: problem.message };
    throw problem;
  }
}

/** ORDER BY terms for a result: values, then empties, then errors. */
export function orderBySql(result, direction = "ASC") {
  const dir = String(direction).toUpperCase() === "DESC" ? "DESC" : "ASC";
  return `(${result.error}) IS NOT NULL, ${result.sql} ${dir} NULLS LAST`;
}

/** A serial day number (a `float8` expression) as a SQL `date`. */
export function serialToDateSql(sql) {
  return `(${D0} + floor(LEAST(GREATEST(${sql}, -1e6), 3e6))::int)`;
}

// ── Compiling ───────────────────────────────────────────────────────────────

/** Whether a tree reads nothing but its own literals. */
function isConstant(ast) {
  if (!ast || typeof ast !== "object") return true;
  switch (ast.type) {
    case "ref":
      return false;
    case "call": {
      const name = String(ast.name ?? "").toUpperCase();
      if (name === "TODAY" || name === "ALLROWS" || ORDER_FUNCTIONS.has(name))
        return false;
      return (ast.args ?? []).every(isConstant);
    }
    case "unary":
    case "percent":
      return isConstant(ast.operand);
    case "binary":
      return isConstant(ast.left) && isConstant(ast.right);
    default:
      return true;
  }
}

/** A JavaScript formula value as a literal node. */
function literal(value, cx) {
  if (typeof value === "number" || typeof value === "string") {
    const type = typeof value === "number" ? "float8" : "text";
    let sql;
    // The parameter is bound only when the SQL uses the literal, so none is left unused.
    return {
      t: typeof value === "number" ? "number" : "text",
      get v() {
        return (sql ??= cx.param(value, type));
      },
      e: null,
      nul: false,
      ref: false,
      win: false,
      lit: { value },
    };
  }
  if (typeof value === "boolean")
    return make("boolean", value ? "TRUE" : "FALSE", null, {
      nul: false,
      lit: { value },
    });
  if (isFormulaError(value))
    return make("any", "NULL", code(value.error), { lit: { value } });
  return make("any", "NULL", null, { lit: { value: null } });
}

/** The value of a constant tree, worked out in JavaScript. */
const constantValue = (ast) =>
  evaluate(ast, { value: () => undefined, kind: "table" });

function compile(ast, cx) {
  const mark = cx.params.length;
  try {
    const node = compileNode(ast, cx);
    node.ast = ast;
    node.constant = isConstant(ast);
    return node;
  } catch (problem) {
    if (
      problem instanceof NoSql &&
      cx.fold &&
      ast?.type === "call" &&
      isConstant(ast)
    ) {
      cx.params.length = mark;
      const node = literal(constantValue(ast), cx);
      node.ast = ast;
      node.constant = true;
      return node;
    }
    throw problem;
  }
}

/** The JavaScript value of a literal or constant node, or undefined. */
function knownValue(node) {
  if (node.lit) return node.lit.value;
  return undefined;
}

function compileNode(ast, cx) {
  switch (ast.type) {
    case "number":
      return typeof ast.value === "number" && Number.isFinite(ast.value)
        ? literal(ast.value, cx)
        : literal({ error: "#NUM!" }, cx);
    case "text":
      return literal(String(ast.value ?? ""), cx);
    case "boolean":
      return literal(ast.value === true, cx);
    case "ref":
      return reference(String(ast.key ?? ""), cx);
    case "unary": {
      const x = compile(ast.operand, cx);
      if (x.list) refuse("list-here", "ALLROWS gives a list, not one value.");
      if (ast.op !== "-") return x;
      const n = number(x, "atlas", cx);
      return make("number", `(-${n.v})`, firstError(x.e, n.ce), {
        nul: false,
        win: x.win,
      });
    }
    case "percent": {
      const x = compile(ast.operand, cx);
      if (x.list) refuse("list-here", "ALLROWS gives a list, not one value.");
      const n = number(x, "atlas", cx);
      return make("number", `(${n.v} / 100::float8)`, firstError(x.e, n.ce), {
        nul: false,
        win: x.win,
      });
    }
    case "binary":
      return binary(ast, cx);
    case "call":
      return call(ast, cx);
    default:
      return refuse("not-parsed", "An unknown part of a formula.");
  }
}

function reference(key, cx) {
  const spec = cx.column(key);
  if (!spec || typeof spec.sql !== "string")
    refuse("unknown-column", `There is no column {${key}}.`);
  const sql = `(${spec.sql})`;
  switch (spec.type) {
    case "number":
      return make("number", `${sql}::float8`, null, { ref: true });
    case "date":
      return make("number", `(${sql}::date - ${D0})::float8`, null, {
        ref: true,
      });
    case "check":
      return make("boolean", `${sql}::boolean`, null, { ref: true });
    case "text":
    case "choice":
    case "person":
      return make("text", `${sql}::text`, null, { ref: true });
    default:
      return refuse("unknown-column", `Column {${key}} has no known type.`);
  }
}

// ── Conversions ─────────────────────────────────────────────────────────────

/**
 * A node as a number that is never NULL: `{ v, ce }`, `ce` the error the conversion itself makes
 * (a text written in the formula that is no number). `mode` "atlas" reads text as Atlas does
 * (`textToNumber`); "library" refuses text (the function library reads it its own way).
 */
function number(node, mode, cx) {
  switch (node.t) {
    case "number":
      return {
        v: node.nul ? `COALESCE(${node.v}, 0::float8)` : node.v,
        ce: null,
      };
    case "boolean":
      return {
        v: `(CASE WHEN ${node.v} THEN 1::float8 ELSE 0::float8 END)`,
        ce: null,
      };
    case "any":
      return { v: "0::float8", ce: null };
    default: {
      const text = textValue(node, cx);
      if (text === undefined || mode !== "atlas")
        refuse(
          "text-as-number",
          "A text is used as a number; in a table it must be a number column or a number.",
        );
      if (text === null) return { v: "0::float8", ce: null };
      const read = textToNumber(text);
      return read === null
        ? { v: "0::float8", ce: code("#VALUE!") }
        : { v: cx.param(read, "float8"), ce: null };
    }
  }
}

/** The JavaScript text of a text literal or a constant text tree; undefined when not known. */
function textValue(node, cx) {
  const known = knownValue(node);
  if (known !== undefined) return known;
  if (cx.fold && node.constant && node.ast) {
    const value = constantValue(node.ast);
    if (typeof value === "string" || value === null) return value;
  }
  return undefined;
}

/** Atlas's text of a number (`numberToText`): 15 significant digits, E-notation outside 1e-9..1e15. */
function atlasNumberText(x) {
  return bind(`(${x})::numeric`, (n) => {
    const a = `abs(${n})`;
    const k = `(CASE WHEN ${a} >= 1 THEN length(trunc(${a})::text) - 1 ELSE -1 - length(substring(${a}::text from '^0\\.(0*)')) END)`;
    const e = bind(
      k,
      (k) =>
        `trim_scale(${n} * power(10::numeric, -${k}))::text || 'E' || CASE WHEN ${k} < 0 THEN '-' ELSE '+' END || lpad(abs(${k})::text, 2, '0')`,
    );
    return `(CASE WHEN ${n} = 0 THEN '0' WHEN ${a} >= 1e15 OR ${a} < 1e-9 THEN ${e} ELSE ${n}::text END)`;
  });
}

/** JavaScript's `String(number)`, as the function library writes a number. */
function libraryNumberText(number) {
  return bind(
    number,
    (x) =>
      `(CASE WHEN (${x}) = 0 OR (abs(${x}) >= 1e-6::float8 AND abs(${x}) < 1e21::float8) THEN ((${x})::text)::numeric::text ELSE regexp_replace((${x})::text, 'e([+-])0(\\d)$', 'e\\1\\2') END)`,
  );
}

/**
 * A node as text that is never NULL. `mode`: "atlas" (TRUE/FALSE, Atlas number text), "library"
 * (true/false, `String(n)`), "concat" (TRUE/FALSE, `String(n)`).
 */
function text(node, mode) {
  switch (node.t) {
    case "text":
      return node.nul ? `COALESCE(${node.v}, '')` : node.v;
    case "number": {
      if (!node.nul)
        return mode === "atlas"
          ? atlasNumberText(node.v)
          : libraryNumberText(node.v);
      return bind(
        node.v,
        (v) =>
          `(CASE WHEN ${v} IS NULL THEN '' ELSE ${mode === "atlas" ? atlasNumberText(v) : libraryNumberText(v)} END)`,
      );
    }
    case "boolean": {
      const [yes, no] =
        mode === "library" ? ["true", "false"] : ["TRUE", "FALSE"];
      return `(CASE WHEN ${node.v} THEN '${yes}' WHEN NOT ${node.v} THEN '${no}' ELSE '' END)`;
    }
    default:
      return "''::text";
  }
}

/** The text without JavaScript's whitespace at either end. */
const jsTrim = (sql) =>
  `regexp_replace(${sql}, '^${SPACE}+|${SPACE}+$', '', 'g')`;

/**
 * A node as a condition: `{ b, ce }`, `b` a boolean that is NULL only when `keepEmpty` and the
 * value is empty; `ce` the conversion's own error (a text that is not TRUE or FALSE).
 */
function truth(node, cx, keepEmpty = false) {
  const orFalse = (sql) =>
    keepEmpty || !node.nul ? sql : `COALESCE(${sql}, FALSE)`;
  switch (node.t) {
    case "boolean":
      return { b: orFalse(node.v), ce: null };
    case "number":
      return { b: orFalse(`(${node.v} <> 0)`), ce: null };
    case "any":
      return { b: keepEmpty ? "NULL::boolean" : "FALSE", ce: null };
    default: {
      const known = textValue(node, cx);
      if (known === null)
        return { b: keepEmpty ? "NULL::boolean" : "FALSE", ce: null };
      if (known !== undefined) {
        const word = known.trim().toUpperCase();
        if (word === "TRUE") return { b: "TRUE", ce: null };
        if (word === "FALSE") return { b: "FALSE", ce: null };
        return { b: "FALSE", ce: code("#VALUE!") };
      }
      const word = `upper(${jsTrim(node.v)} ${ICU})`;
      return {
        b: orFalse(`(${word} = 'TRUE')`),
        ce: `(CASE WHEN ${node.v} IS NOT NULL AND ${word} NOT IN ('TRUE', 'FALSE') THEN ${code("#VALUE!")} END)`,
      };
    }
  }
}

// ── Operators ───────────────────────────────────────────────────────────────

const RANK = { number: 0, text: 1, boolean: 2 };
const ZERO = { number: "0::float8", text: "''::text", boolean: "FALSE" };
const SQL_OPERATOR = {
  "=": "=",
  "<>": "<>",
  "<": "<",
  ">": ">",
  "<=": "<=",
  ">=": ">=",
};

/** `a op b` for two values of one type, empties as that type's zero. */
function sameCompare(t, a, b, op) {
  const side = (sql) => `COALESCE(${sql}, ${ZERO[t]})`;
  if (t === "text") {
    const low = (sql) => `(lower(${side(sql)} ${ICU}) COLLATE "C")`;
    return `(${low(a)} ${op} ${low(b)})`;
  }
  return `(${side(a)} ${op} ${side(b)})`;
}

function compare(left, right, op) {
  const sqlOp = SQL_OPERATOR[op];
  const lt =
    left.t === "any" ? (right.t === "any" ? "number" : right.t) : left.t;
  const rt = right.t === "any" ? lt : right.t;
  const a = valueAs(left, lt);
  const b = valueAs(right, rt);
  if (lt === rt) return sameCompare(lt, a, b, sqlOp);
  const order = Math.sign(RANK[lt] - RANK[rt]);
  const fixed = {
    "=": order === 0,
    "<>": order !== 0,
    "<": order < 0,
    ">": order > 0,
    "<=": order <= 0,
    ">=": order >= 0,
  }[op];
  return `(CASE WHEN ${a} IS NULL THEN ${sameCompare(rt, ZERO[rt], b, sqlOp)} WHEN ${b} IS NULL THEN ${sameCompare(lt, a, ZERO[lt], sqlOp)} ELSE ${fixed ? "TRUE" : "FALSE"} END)`;
}

/**
 * `x ^ y` (`fn` false) or POWER(x, y) (`fn` true): 0^0 and a negative base with a broken power
 * are #NUM!, 0 to a negative power #DIV/0! (POWER: #NUM!), a result beyond float8 #NUM!, one
 * below it 0. The arguments of `power` are made harmless first, so it never raises.
 */
function power(base, exponent, fn) {
  const both = (build) =>
    bind(base, (x) =>
      bind(exponent, (y) =>
        bind(
          `ln(CASE WHEN ${x} = 0 THEN 1::float8 ELSE abs(${x}) END)`,
          (span) => build(x, y, span),
        ),
      ),
    );
  return {
    v: both((x, y, span) => powerParts(x, y, span, fn).v),
    e: both((x, y, span) => powerParts(x, y, span, fn).e),
  };
}

function powerParts(x, y, span, fn) {
  const over = `(${span} <> 0 AND sign(${y}) = sign(${span}) AND abs(${y}) > 709.782712893384::float8 / GREATEST(abs(${span}), 1e-300::float8))`;
  const under = `(${span} <> 0 AND sign(${y}) = -sign(${span}) AND abs(${y}) > 744::float8 / GREATEST(abs(${span}), 1e-300::float8))`;
  const broken = `(${x} < 0 AND ${y} <> trunc(${y}))`;
  const bad = `(${x} = 0 OR ${broken} OR ${over} OR ${under})`;
  const v = `(CASE WHEN ${x} = 0 OR ${under} THEN 0::float8 WHEN ${bad} THEN NULL::float8 ELSE power(CASE WHEN ${bad} THEN 1::float8 ELSE ${x} END, CASE WHEN ${bad} THEN 1::float8 ELSE ${y} END) END)`;
  const e = `(CASE WHEN ${x} = 0 AND ${y} = 0 THEN ${code("#NUM!")} WHEN ${x} = 0 AND ${y} < 0 THEN ${code(fn ? "#NUM!" : "#DIV/0!")} WHEN ${broken} OR ${over} THEN ${code("#NUM!")} END)`;
  return { v, e };
}

function binary(ast, cx) {
  const left = compile(ast.left, cx);
  const right = compile(ast.right, cx);
  if (left.list || right.list)
    refuse("list-here", "ALLROWS gives a list, not one value.");
  const win = left.win || right.win;
  const operands = firstError(left.e, right.e);
  const op = ast.op;
  if (op === "&")
    return make(
      "text",
      `(${text(left, "atlas")} || ${text(right, "atlas")})`,
      operands,
      {
        nul: false,
        win,
      },
    );
  if (Object.hasOwn(SQL_OPERATOR, op))
    return make("boolean", compare(left, right, op), operands, {
      nul: false,
      win,
    });
  const a = number(left, "atlas", cx);
  const b = number(right, "atlas", cx);
  const converted = firstError(operands, a.ce, b.ce);
  switch (op) {
    case "+":
    case "-": {
      const added = bind(a.v, (x) =>
        bind(b.v, (y) =>
          bind(
            `(${x} ${op} ${y})`,
            (sum) =>
              `(CASE WHEN abs(${sum}) < GREATEST(abs(${x}), abs(${y})) * 4e-16::float8 THEN 0::float8 ELSE ${sum} END)`,
          ),
        ),
      );
      return make("number", added, converted, { nul: false, win });
    }
    case "*":
      return make("number", `(${a.v} * ${b.v})`, converted, {
        nul: false,
        win,
      });
    case "/":
      return make(
        "number",
        `(${a.v} / NULLIF(${b.v}, 0::float8))`,
        firstError(
          converted,
          `(CASE WHEN ${b.v} = 0 THEN ${code("#DIV/0!")} END)`,
        ),
        { win },
      );
    case "^": {
      const p = power(a.v, b.v, false);
      return make("number", p.v, firstError(converted, p.e), { win });
    }
    default:
      return refuse("not-parsed", `Unknown operator ${op}.`);
  }
}

// ── Functions ───────────────────────────────────────────────────────────────

function call(ast, cx) {
  const name = String(ast.name ?? "").toUpperCase();
  const args = Array.isArray(ast.args) ? ast.args : [];
  if (ORDER_FUNCTIONS.has(name))
    refuse(
      "order-function",
      `${name} depends on the row order of a chart; a table has no SQL form of it.`,
    );
  const fn = functionByName(name);
  if (!fn || Object.hasOwn(NOT_AVAILABLE, name))
    refuse("unknown-function", `There is no function ${name}.`);
  if (!fn.sql) refuse("no-sql-form", `${name} has no SQL form yet.`);
  if (!fn.availableIn.includes("table"))
    refuse("unknown-function", `${name} does not work in tables.`);
  if (args.length < fn.minArgs || args.length > fn.maxArgs)
    refuse("arguments", `${fn.signature}: the number of values is wrong.`);
  if (name === "ALLROWS") return allRows(args, cx);
  if (name === "TODAY")
    return make("number", cx.todaySql(), null, { nul: false });
  const nodes = args.map((arg) => compile(arg, cx));
  if (!LIST_TAKERS.has(name) && nodes.some((node) => node.list))
    refuse("list-here", `${name} takes one value, not a list.`);
  const win = nodes.some((node) => node.win || node.list);
  const node = FUNCTIONS[name](nodes, cx, args);
  node.win = node.win || win;
  return node;
}

/** ALLROWS(column[, group]): a list node the aggregates below turn into window functions. */
function allRows(args, cx) {
  const x = compile(args[0], cx);
  if (x.win || x.list)
    refuse("nested-list", "ALLROWS inside ALLROWS has no SQL form.");
  let partition = "";
  if (args.length > 1) {
    const g = compile(args[1], cx);
    if (g.win || g.list)
      refuse("nested-list", "ALLROWS inside ALLROWS has no SQL form.");
    if (g.e)
      refuse("error-argument", "A group that can be an error has no SQL form.");
    const by =
      g.t === "text"
        ? `NULLIF(lower(${g.v} ${ICU}), '')`
        : g.t === "any"
          ? "NULL::text"
          : g.v;
    partition = `PARTITION BY ${by}`;
  }
  const frame = cx.order
    ? `${partition} ORDER BY ${cx.order} ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING`
    : partition;
  const over = `OVER (${frame})`;
  let error = null;
  if (x.e) {
    if (!cx.order)
      refuse(
        "needs-order",
        "ALLROWS of a value that can be an error needs options.order.",
      );
    error = `first_value(${x.e}) OVER (${partition} ORDER BY (${x.e}) IS NULL, ${cx.order} ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)`;
  }
  return make("any", "NULL", null, { list: { x, over, error }, win: true });
}

/** The function library reads a number its own way: no text, empty is 0. */
function libraryNumber(node, cx) {
  return number(node, "library", cx).v;
}

/** A number argument of a date function: empty and booleans stay NULL (the library's NaN). */
function dateNumber(node) {
  if (node.t === "number") return node.v;
  if (node.t === "boolean" || node.t === "any") return "NULL::float8";
  return refuse("text-as-number", "A text is used as a date.");
}

/** The library's date of a serial (`serialToDate`), for a serial known to be in range. */
const jsDate = (serial) =>
  bind(
    serial,
    (s) =>
      `(CASE WHEN ${s} < 59 THEN DATE '1899-12-31' + floor(${s})::int WHEN ${s} < 61 THEN DATE '1900-03-01' ELSE ${D0} + floor(${s})::int END)`,
  );

/** A serial made harmless: 0 where it is empty or out of the library's range. */
const safeSerial = (serial) =>
  bind(
    serial,
    (s) =>
      `(CASE WHEN ${s} IS NULL OR ${s} < 0 OR ${s} >= 2958466 THEN 0::float8 ELSE ${s} END)`,
  );

const outOfRange = (s) => `(${s} < 0 OR ${s} >= 2958466)`;

/** The checks a date function makes of one serial argument, in the library's order. */
function serialError(node, s) {
  return `(CASE WHEN ${node.e ?? "NULL"} IS NOT NULL THEN ${code("#VALUE!")} WHEN ${bind(s, outOfRange)} THEN ${code("#NUM!")} END)`;
}

function unify(a, b) {
  if (a.t === "any") return b.t === "any" ? "number" : b.t;
  if (b.t === "any" || a.t === b.t) return a.t;
  return refuse(
    "mixed-kinds",
    "The branches give values of different kinds; this has no SQL form.",
  );
}

/** An aggregate's items: one per argument, ALLROWS lists as window functions. */
function aggregateItems(nodes, cx, name) {
  return nodes.map((node) => {
    if (node.list) {
      const { x, over, error } = node.list;
      return { list: true, x, over, error };
    }
    if (node.ref) return { ref: true, node };
    if (node.t === "text") {
      const known = textValue(node, cx);
      if (known === undefined)
        refuse("text-as-number", `A text is used as a number in ${name}.`);
      if (known === null) return { node: literal(null, cx) };
      const read = textToNumber(known);
      return read === null
        ? { node: literal({ error: "#VALUE!" }, cx), textual: true }
        : { node: literal(read, cx), textual: true };
    }
    return { node };
  });
}

/** SUM, AVERAGE, MIN, MAX: `{ terms, counts, error }` of the numbers an aggregate reads. */
function numbersOf(nodes, cx, name) {
  const terms = [];
  const errors = [];
  for (const item of aggregateItems(nodes, cx, name)) {
    if (item.list) {
      if (item.error) errors.push(item.error);
      if (item.x.t === "number")
        terms.push({ list: true, x: item.x.v, over: item.over });
      continue;
    }
    const { node } = item;
    if (node.e) errors.push(node.e);
    if (item.ref && node.t !== "number") continue;
    if (node.t === "any") continue;
    const v =
      node.t === "boolean"
        ? `(CASE WHEN ${node.v} THEN 1::float8 WHEN NOT ${node.v} THEN 0::float8 END)`
        : node.v;
    terms.push({ v, nul: node.nul });
  }
  return { terms, error: firstError(...errors) };
}

const sumOf = (terms) =>
  terms
    .map((term) =>
      term.list
        ? `COALESCE(sum(${term.x}) ${term.over}, 0::float8)`
        : term.nul
          ? `COALESCE(${term.v}, 0::float8)`
          : term.v,
    )
    .reduce((sum, term) => `(${sum} + ${term})`, "0::float8");

const countOf = (terms) =>
  terms
    .map((term) =>
      term.list
        ? `count(${term.x}) ${term.over}`
        : term.nul
          ? `(CASE WHEN ${term.v} IS NULL THEN 0 ELSE 1 END)`
          : "1",
    )
    .reduce((count, term) => `(${count} + ${term})`, "0");

function extreme(fn) {
  const sqlFn = fn === "MIN" ? "LEAST" : "GREATEST";
  const windowFn = fn === "MIN" ? "min" : "max";
  return (nodes, cx) => {
    const { terms, error } = numbersOf(nodes, cx, fn);
    const parts = terms.map((term) =>
      term.list ? `${windowFn}(${term.x}) ${term.over}` : term.v,
    );
    const v = parts.length
      ? `COALESCE(${sqlFn}(${parts.join(", ")}), 0::float8)`
      : "0::float8";
    return make("number", v, error, { nul: false });
  };
}

function round(kind) {
  return (nodes, cx) => {
    const [x, digits] = nodes;
    const bad = (d) => `(${d} <> trunc(${d}) OR abs(${d}) > 300)`;
    const value = bind(libraryNumber(x, cx), (n) =>
      bind(libraryNumber(digits, cx), (d) => {
        const places = `(CASE WHEN ${bad(d)} THEN 0 ELSE ${d} END)::int`;
        const shifted = bind(`((abs(${n}))::text)::numeric`, (a) =>
          bind(places, (places) =>
            kind === "ROUND"
              ? `round(${a}, ${places})`
              : kind === "ROUNDDOWN"
                ? `trunc(${a}, ${places})`
                : `(CASE WHEN trunc(${a}, ${places}) = ${a} THEN ${a} ELSE trunc(${a}, ${places}) + power(10::numeric, -${places}) END)`,
          ),
        );
        return `(CASE WHEN ${bad(d)} THEN NULL::float8 ELSE (CASE WHEN ${n} < 0 THEN -1 ELSE 1 END * ${shifted})::float8 END)`;
      }),
    );
    return make(
      "number",
      value,
      firstError(
        x.e,
        digits.e,
        bind(
          libraryNumber(digits, cx),
          (d) => `(CASE WHEN ${bad(d)} THEN ${code("#NUM!")} END)`,
        ),
      ),
    );
  };
}

/** Text functions of the function library: the first argument error is the answer. */
function libraryText(build) {
  return (nodes) => {
    const [x] = nodes;
    return make("text", build(text(x, "library")), x.e, { nul: false });
  };
}

/** AND and OR: the conditions Excel reads, as `conditions` in evaluate.mjs does. */
function logic(fn) {
  const aggregate = fn === "AND" ? "bool_and" : "bool_or";
  const join = fn === "AND" ? " AND " : " OR ";
  const neutral = fn === "AND" ? "TRUE" : "FALSE";
  return (nodes, cx) => {
    const errors = [];
    const flags = [];
    const seen = [];
    for (const node of nodes) {
      if (node.list) {
        const { x, over, error } = node.list;
        if (error) errors.push(error);
        if (x.t !== "number" && x.t !== "boolean") continue;
        const flag = x.t === "number" ? `(${x.v} <> 0)` : x.v;
        flags.push(`COALESCE(${aggregate}(${flag}) ${over}, ${neutral})`);
        seen.push(`(count(${flag}) ${over} > 0)`);
        continue;
      }
      if (node.ref && node.t === "text") continue;
      const t = truth(node, cx, true);
      const error = firstError(node.e, t.ce);
      if (error) errors.push(error);
      if (node.t === "any") continue;
      flags.push(`COALESCE(${t.b}, ${neutral})`);
      const always =
        t.b === "TRUE" ||
        t.b === "FALSE" ||
        (!node.nul && (node.t === "number" || node.t === "boolean"));
      seen.push(always ? "TRUE" : `(${t.b} IS NOT NULL)`);
    }
    const none = seen.includes("TRUE")
      ? null
      : seen.length
        ? `NOT (${seen.join(" OR ")})`
        : "TRUE";
    return make(
      "boolean",
      flags.length ? `(${flags.join(join)})` : neutral,
      firstError(
        ...errors,
        none && `(CASE WHEN ${none} THEN ${code("#VALUE!")} END)`,
      ),
      { nul: false },
    );
  };
}

const FUNCTIONS = {
  IF(nodes, cx) {
    const [condition, yes] = nodes;
    const no = nodes[2] ?? literal(false, cx);
    const t = unify(yes, no);
    const c = truth(condition, cx);
    const cError = firstError(condition.e, c.ce);
    const branchError =
      yes.e || no.e
        ? `(CASE WHEN ${c.b} THEN ${yes.e ?? "NULL::text"} ELSE ${no.e ?? "NULL::text"} END)`
        : null;
    const e = cError
      ? `(CASE WHEN ${cError} IS NOT NULL THEN ${cError} ELSE ${branchError ?? "NULL::text"} END)`
      : branchError;
    return make(
      t,
      `(CASE WHEN ${c.b} THEN ${valueAs(yes, t)} ELSE ${valueAs(no, t)} END)`,
      e,
      { nul: yes.nul || no.nul },
    );
  },
  IFS(nodes, cx) {
    let t = "any";
    for (let i = 1; i < nodes.length; i += 2) t = unify({ t }, nodes[i]);
    if (t === "any") t = "number";
    const values = [];
    const errors = [];
    for (let i = 0; i + 1 < nodes.length; i += 2) {
      const c = truth(nodes[i], cx);
      const cError = firstError(nodes[i].e, c.ce);
      if (cError) errors.push(`WHEN ${cError} IS NOT NULL THEN ${cError}`);
      errors.push(`WHEN ${c.b} THEN ${nodes[i + 1].e ?? "NULL::text"}`);
      values.push(`WHEN ${c.b} THEN ${valueAs(nodes[i + 1], t)}`);
    }
    return make(
      t,
      `(CASE ${values.join(" ")} END)`,
      `(CASE ${errors.join(" ")} ELSE ${code("#N/A")} END)`,
    );
  },
  AND: logic("AND"),
  OR: logic("OR"),
  NOT(nodes, cx) {
    const [x] = nodes;
    const c = truth(x, cx);
    return make("boolean", `(NOT ${c.b})`, firstError(x.e, c.ce), {
      nul: false,
    });
  },
  ISBLANK(nodes) {
    const [x] = nodes;
    const v = x.t === "any" ? "NULL" : x.v;
    return make(
      "boolean",
      x.e ? `(${x.e} IS NULL AND ${v} IS NULL)` : `(${v} IS NULL)`,
      null,
      { nul: false },
    );
  },
  SUM(nodes, cx) {
    const { terms, error } = numbersOf(nodes, cx, "SUM");
    return make("number", sumOf(terms), error, { nul: false });
  },
  AVERAGE(nodes, cx) {
    const { terms, error } = numbersOf(nodes, cx, "AVERAGE");
    const count = countOf(terms);
    return make(
      "number",
      `(${sumOf(terms)} / NULLIF(${count}, 0))`,
      firstError(error, `(CASE WHEN ${count} = 0 THEN ${code("#DIV/0!")} END)`),
    );
  },
  MIN: extreme("MIN"),
  MAX: extreme("MAX"),
  COUNT(nodes, cx) {
    const parts = [];
    for (const item of aggregateItems(nodes, cx, "COUNT")) {
      if (item.list) {
        if (item.x.t === "number")
          parts.push(`count(${item.x.v}) ${item.over}`);
        continue;
      }
      const { node } = item;
      if (item.textual) {
        if (!node.e) parts.push("1");
        continue;
      }
      if (node.t === "any" || (item.ref && node.t !== "number")) continue;
      if (node.t === "text") continue;
      const filled = node.nul ? `${node.v} IS NOT NULL` : "TRUE";
      parts.push(
        `(CASE WHEN ${node.e ? `${node.e} IS NULL AND ` : ""}${filled} THEN 1 ELSE 0 END)`,
      );
    }
    return make(
      "number",
      `(${parts.reduce((a, b) => `${a} + ${b}`, "0")})::float8`,
      null,
      {
        nul: false,
      },
    );
  },
  COUNTA(nodes) {
    const parts = nodes.map((node) => {
      if (node.list) {
        const { x, over } = node.list;
        const filled = [
          x.t === "any" ? null : `${x.v} IS NOT NULL`,
          x.e ? `${x.e} IS NOT NULL` : null,
        ].filter(Boolean);
        return filled.length
          ? `count(*) FILTER (WHERE ${filled.join(" OR ")}) ${over}`
          : "0";
      }
      const filled = [
        node.t === "any" ? null : `${node.v} IS NOT NULL`,
        node.e ? `${node.e} IS NOT NULL` : null,
      ].filter(Boolean);
      return filled.length
        ? `(CASE WHEN ${filled.join(" OR ")} THEN 1 ELSE 0 END)`
        : "0";
    });
    return make(
      "number",
      `(${parts.reduce((a, b) => `${a} + ${b}`, "0")})::float8`,
      null,
      {
        nul: false,
      },
    );
  },
  ROUND: round("ROUND"),
  ROUNDUP: round("ROUNDUP"),
  ROUNDDOWN: round("ROUNDDOWN"),
  INT(nodes, cx) {
    const [x] = nodes;
    return make("number", `floor(${libraryNumber(x, cx)})`, x.e, {
      nul: false,
    });
  },
  ABS(nodes, cx) {
    const [x] = nodes;
    return make("number", `abs(${libraryNumber(x, cx)})`, x.e, { nul: false });
  },
  MOD(nodes, cx) {
    const [x, y] = nodes;
    const a = number(x, "atlas", cx);
    const b = number(y, "atlas", cx);
    return make(
      "number",
      `(${a.v} - ${b.v} * floor(${a.v} / NULLIF(${b.v}, 0::float8)))`,
      firstError(
        x.e,
        a.ce,
        y.e,
        b.ce,
        `(CASE WHEN ${b.v} = 0 THEN ${code("#DIV/0!")} END)`,
      ),
    );
  },
  POWER(nodes, cx) {
    const [x, y] = nodes;
    const p = power(libraryNumber(x, cx), libraryNumber(y, cx), true);
    return make("number", p.v, firstError(x.e, y.e, p.e));
  },
  LEFT: side(false),
  RIGHT: side(true),
  MID(nodes, cx) {
    const [x, start, count] = nodes;
    const s = libraryNumber(start, cx);
    const c = libraryNumber(count, cx);
    const valid = `(${s} > 0 AND ${c} > 0)`;
    const sc = `LEAST(${s}, 1e15::float8)`;
    const cc = `LEAST(${c}, 1e15::float8)`;
    const begin = `LEAST(trunc(${sc} - 1), 1e9)::int`;
    const end = `LEAST(trunc(${sc} - 1 + ${cc}), 1e9)::int`;
    return make(
      "text",
      `(CASE WHEN ${valid} THEN substr(${text(x, "library")}, ${begin} + 1, GREATEST(${end} - ${begin}, 0)) ELSE '' END)`,
      firstError(
        x.e,
        start.e,
        count.e,
        `(CASE WHEN NOT ${valid} THEN ${code("#VALUE!")} END)`,
      ),
      { nul: false },
    );
  },
  LEN(nodes) {
    const [x] = nodes;
    const t = text(x, "library");
    return make(
      "number",
      `(char_length(${t}) + char_length(regexp_replace(${t}, '${NOT_ASTRAL}', '', 'g')))::float8`,
      x.e,
      { nul: false },
    );
  },
  UPPER: libraryText((t) => `upper(${t} ${ICU})`),
  LOWER: libraryText((t) => `lower(${t} ${ICU})`),
  TRIM: libraryText(
    (t) => `btrim(regexp_replace(${t}, '${SPACE}+', ' ', 'g'), ' ')`,
  ),
  CONCAT(nodes) {
    return make(
      "text",
      `(${nodes.map((node) => text(node, "concat")).join(" || ")})`,
      firstError(...nodes.map((node) => node.e)),
      { nul: false },
    );
  },
  SUBSTITUTE(nodes) {
    if (nodes.length > 3)
      refuse(
        "no-sql-form",
        "SUBSTITUTE with an instance number has no SQL form yet.",
      );
    const [whole, old, replacement] = nodes;
    if (nodes.some((node) => node.t !== "text"))
      refuse("text-argument", "SUBSTITUTE needs three texts for its SQL form.");
    if (nodes.some((node) => node.e))
      refuse(
        "error-argument",
        "SUBSTITUTE of a value that can be an error has no SQL form.",
      );
    return make(
      "text",
      `replace(${whole.v}, COALESCE(${old.v}, ''), ${replacement.nul ? `COALESCE(${replacement.v}, '')` : replacement.v})`,
      null,
      { nul: whole.nul },
    );
  },
  DATE(nodes, cx) {
    // The library calls `new Date(year, month - 1, day)`, which truncates `month - 1`, not month;
    // a date before year 0 is #NUM!, one beyond JavaScript's dates (1e8 days from 1970) #VALUE!.
    const [Y, M, Dd] = nodes.map((node) => libraryNumber(node, cx));
    // Year and month are clamped to ±1e9 first: still far beyond JavaScript's dates (#VALUE!),
    // but era * 146097 can no longer overflow float8 and raise for the whole query.
    const clamp = (x) => `LEAST(GREATEST(${x}, -1e9::float8), 1e9::float8)`;
    const serial = bind(`trunc(${clamp(Y)})`, (y) =>
      bind(`trunc(${clamp(`(${M}) - 1`)})`, (m) =>
        bind(`trunc(${Dd})`, (d) => {
          const year = `(CASE WHEN ${y} >= 0 AND ${y} <= 99 THEN ${y} + 1900 ELSE ${y} END)`;
          return civilSerial(
            `(${year} + floor(${m} / 12))`,
            `(${m} - 12 * floor(${m} / 12) + 1)`,
            d,
          );
        }),
      ),
    );
    const check = (build) =>
      bind(serial, (s) =>
        build(`(abs(${s} - ${UNIX_EPOCH}) > 1e8)`, `(${s} < ${YEAR_ZERO})`, s),
      );
    const errors = nodes.map((node) => node.e).filter(Boolean);
    return make(
      "number",
      check(
        (invalid, early, s) =>
          `(CASE WHEN ${invalid} OR ${early} THEN NULL::float8 ELSE ${s} END)`,
      ),
      firstError(
        errors.length
          ? `(CASE WHEN ${firstError(...errors)} IS NOT NULL THEN ${code("#VALUE!")} END)`
          : null,
        check(
          (invalid, early) =>
            `(CASE WHEN ${invalid} THEN ${code("#VALUE!")} WHEN ${early} THEN ${code("#NUM!")} END)`,
        ),
      ),
    );
  },
  YEAR: datePart("year"),
  MONTH: datePart("month"),
  DAY: datePart("day"),
  DAYS(nodes) {
    const [end, start] = nodes;
    const e = dateNumber(end);
    const s = dateNumber(start);
    const serial = (date) =>
      `(${date} - CASE WHEN ${date} > DATE '1900-03-01' THEN ${D0} ELSE DATE '1899-12-31' END)`;
    return make(
      "number",
      `(${serial(jsDate(safeSerial(e)))} - ${serial(jsDate(safeSerial(s)))})::float8`,
      firstError(
        serialError(end, e),
        serialError(start, s),
        `(CASE WHEN ${e} IS NULL OR ${s} IS NULL THEN ${code("#NUM!")} END)`,
      ),
    );
  },
  EDATE(nodes) {
    const [start, months] = nodes;
    const s = dateNumber(start);
    const m = dateNumber(months);
    const bad = `(${m} IS NULL OR abs(${m}) >= 3e6::float8)`;
    // The library keeps the day, clamped to the target month, and the time of day; the serial is
    // worked out in arithmetic, so a date thousands of years back stays a number, as in JavaScript.
    const value = bind(safeSerial(s), (safe) =>
      bind(jsDate(safe), (date) =>
        bind(
          `(extract(month from ${date})::float8 - 1 + (CASE WHEN ${bad} THEN 0 ELSE trunc(${m}) END))`,
          (months) =>
            bind(
              `(extract(year from ${date})::float8 + floor(${months} / 12))`,
              (y) =>
                bind(`(${months} - 12 * floor(${months} / 12) + 1)`, (mo) => {
                  const leap = `((${y} - 4 * floor(${y} / 4) = 0 AND ${y} - 100 * floor(${y} / 100) <> 0) OR ${y} - 400 * floor(${y} / 400) = 0)`;
                  const length = `(CASE WHEN ${mo} = 2 THEN CASE WHEN ${leap} THEN 29 ELSE 28 END WHEN ${mo} IN (4, 6, 9, 11) THEN 30 ELSE 31 END)`;
                  const day = `LEAST(extract(day from ${date})::float8, ${length})`;
                  const time = `floor(86400 * (${safe} - floor(${safe}) + 1e-7::float8)) / 86400`;
                  return `(${civilSerial(y, mo, day)} + ${time})`;
                }),
            ),
        ),
      ),
    );
    return make(
      "number",
      value,
      firstError(
        serialError(start, s),
        months.e
          ? `(CASE WHEN ${months.e} IS NOT NULL THEN ${code("#VALUE!")} END)`
          : null,
        `(CASE WHEN ${s} IS NULL OR ${bad} THEN ${code("#VALUE!")} END)`,
      ),
    );
  },
};

/** LEFT and RIGHT (Atlas's own): Atlas text, a truncated count, a negative count #VALUE!. */
function side(fromEnd) {
  return (nodes, cx) => {
    const [x, count] = nodes;
    const n = count ? number(count, "atlas", cx) : { v: "1::float8", ce: null };
    const size = `GREATEST(LEAST(trunc(${n.v}), 1e9), 0)::int`;
    return make(
      "text",
      `${fromEnd ? "right" : "left"}(${text(x, "atlas")}, ${size})`,
      firstError(
        x.e,
        count?.e,
        n.ce,
        `(CASE WHEN trunc(${n.v}) < 0 THEN ${code("#VALUE!")} END)`,
      ),
      { nul: false },
    );
  };
}

/** YEAR, MONTH, DAY of the library's date of a serial. */
function datePart(part) {
  return (nodes) => {
    const [x] = nodes;
    const s = dateNumber(x);
    return make(
      "number",
      `extract(${part} from ${jsDate(safeSerial(s))})::float8`,
      firstError(
        x.e
          ? `(CASE WHEN ${x.e} IS NOT NULL THEN ${code("#VALUE!")} END)`
          : null,
        bind(
          s,
          (s) =>
            `(CASE WHEN ${s} IS NULL OR ${outOfRange(s)} THEN ${code("#NUM!")} END)`,
        ),
      ),
      { nul: false },
    );
  };
}
