/**
 * DG-596: the evaluator of the Atlas formula language. It walks the tree of `parse` itself:
 * operators with Excel's coercion, references, empty cells, errors as values, the logic functions
 * (IF, IFS, IFERROR, IFNA, AND, OR, NOT, SWITCH, CHOOSE), TODAY and the Atlas functions (ALLROWS,
 * RUNNING, PREVIOUS, FIRSTVALUE). Every other function of `FORMULA_FUNCTIONS` goes to the library
 * through `engine-adapter.mjs`. Pure and React free; nothing here throws.
 *
 * `evaluate(ast, scope)` works out one value (a document, a story, a whiteboard, one row).
 * `evaluateColumn(ast, columns, rowCount)` works out a whole column at once: each node of the tree
 * is visited once and yields a constant, one value per row, or one value per group (what
 * `ALLROWS({x}, {g})` gives), so a whole-column function runs once per group, not once per row.
 *
 * Excel's rules, as the item specifies: an empty cell is 0 in arithmetic and "" in text; text that
 * reads as a number (`"1,000"`, `"19%"`, `"2026-12-22"`) counts as one in arithmetic; TRUE is 1;
 * text compares without case and sorts after every number and before every boolean; the first
 * error met is the answer. A formula that only passes an empty cell through (`{x}`,
 * `IF(…, {x}, 0)`) answers empty (`null`), as a spreadsheet cell shows it.
 */
import { callFunction } from "./engine-adapter.mjs";
import { check } from "./check.mjs";
import { NOT_AVAILABLE, functionByName } from "./functions.mjs";
import { parse } from "./parse.mjs";
import {
  isFormulaError,
  numberToText,
  textToNumber,
  todaySerial,
} from "./values.mjs";

export { isFormulaError } from "./values.mjs";

/** @typedef {number|string|boolean|null|{ error: string, message: string }} FormulaValue */

const fail = (error, message) => Object.freeze({ error, message });
const DIVIDED_BY_ZERO = fail("#DIV/0!", "Divided by zero");
const LIST = fail("#VALUE!", "A list where one value is expected");
const TOO_LARGE = fail("#NUM!", "The number is too large");
const NO_POWER = fail("#NUM!", "This power has no result");
const NOT_A_VALUE = fail("#VALUE!", "Not a value");
const FAILED = fail("#CALC!", "Could not be worked out");

const KIND_WORDS = {
  chart: "charts",
  table: "tables",
  document: "documents",
  story: "stories",
  whiteboard: "whiteboards",
};
const kindOf = (kind) => (Object.hasOwn(KIND_WORDS, kind) ? kind : "chart");

/** A short quote of a text for a message. */
const quote = (text) =>
  `“${text.length > 24 ? `${text.slice(0, 23)}…` : text}”`;
const notNumber = (text) => fail("#VALUE!", `${quote(text)} is not a number`);

// ── Coercion ────────────────────────────────────────────────────────────────

/** A value as a number, or the error it is or becomes. */
function toNumber(value) {
  if (typeof value === "number") return value;
  if (value === null || value === undefined) return 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") {
    const number = textToNumber(value);
    return number === null ? notNumber(value) : number;
  }
  if (Array.isArray(value)) return LIST;
  if (isFormulaError(value)) return value;
  return NOT_A_VALUE;
}

/** A value as text, or the error it is. */
function toText(value) {
  if (typeof value === "string") return value;
  if (typeof value === "number") return numberToText(value);
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (Array.isArray(value)) return LIST;
  if (isFormulaError(value)) return value;
  return NOT_A_VALUE;
}

/** A finite number, or the error a result too large for a number is. */
const settled = (number) => (Number.isFinite(number) ? number + 0 : TOO_LARGE);

/**
 * `a + b`, 0 where only a binary rounding error is left of it: `0.1 + 0.2 - 0.3` is 0, as in
 * Excel (and as DG-559's charts computed it).
 */
function added(a, b) {
  const sum = a + b;
  return Math.abs(sum) < Math.max(Math.abs(a), Math.abs(b)) * 4e-16 ? 0 : sum;
}

/** The first error of two values (a list is an error where one value is expected). */
function errorOf(a, b) {
  if (a !== null && typeof a === "object")
    return Array.isArray(a) ? LIST : isFormulaError(a) ? a : NOT_A_VALUE;
  if (b !== null && typeof b === "object")
    return Array.isArray(b) ? LIST : isFormulaError(b) ? b : NOT_A_VALUE;
  return null;
}

/** Excel's order: numbers, then text (without case), then booleans; empty takes the other's kind. */
function compare(a, b) {
  if (a === null || a === undefined)
    a = typeof b === "string" ? "" : typeof b === "boolean" ? false : 0;
  if (b === null || b === undefined)
    b = typeof a === "string" ? "" : typeof a === "boolean" ? false : 0;
  const rank = (value) =>
    typeof value === "number" ? 0 : typeof value === "string" ? 1 : 2;
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 1) {
    const x = a.toLowerCase();
    const y = b.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  }
  const x = Number(a);
  const y = Number(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function arithmetic(op, a, b) {
  const x = toNumber(a);
  if (typeof x !== "number") return x;
  const y = toNumber(b);
  if (typeof y !== "number") return y;
  return numeric(op, x, y);
}

function numeric(op, x, y) {
  switch (op) {
    case "+":
      return settled(added(x, y));
    case "-":
      return settled(added(x, -y));
    case "*":
      return settled(x * y);
    case "/":
      return y === 0 ? DIVIDED_BY_ZERO : settled(x / y);
    default: {
      if (x === 0 && y === 0) return NO_POWER;
      if (x === 0 && y < 0) return DIVIDED_BY_ZERO;
      const result = x ** y;
      if (Number.isNaN(result)) return NO_POWER;
      return settled(result);
    }
  }
}

const compared = {
  "=": (c) => c === 0,
  "<>": (c) => c !== 0,
  "<": (c) => c < 0,
  ">": (c) => c > 0,
  "<=": (c) => c <= 0,
  ">=": (c) => c >= 0,
};

/** One operator of two values, each a function so the column loop calls it directly. */
const OPERATORS = Object.fromEntries(
  ["+", "-", "*", "/", "^", "&", "=", "<>", "<", ">", "<=", ">="].map((op) => {
    if (op === "&")
      return [
        op,
        (a, b) => {
          const error = errorOf(a, b);
          if (error) return error;
          return toText(a) + toText(b);
        },
      ];
    if (Object.hasOwn(compared, op)) {
      const test = compared[op];
      return [
        op,
        (a, b) => {
          if (typeof a === "number" && typeof b === "number")
            return test(a < b ? -1 : a > b ? 1 : 0);
          const error = errorOf(a, b);
          if (error) return error;
          return test(compare(a, b));
        },
      ];
    }
    return [
      op,
      (a, b) => {
        if (typeof a === "number" && typeof b === "number")
          return numeric(op, a, b);
        const error = errorOf(a, b);
        if (error) return error;
        return arithmetic(op, a, b);
      },
    ];
  }),
);

function negate(value) {
  const number = toNumber(value);
  return typeof number === "number" ? (number === 0 ? 0 : -number) : number;
}
function percentOf(value) {
  const number = toNumber(value);
  return typeof number === "number" ? number / 100 : number;
}

/** A value read from outside (a column, a scope): anything that is no formula value is an error. */
function cell(value) {
  if (value === undefined || value === null) return null;
  switch (typeof value) {
    case "number":
      return Number.isFinite(value) ? value : TOO_LARGE;
    case "string":
    case "boolean":
      return value;
    default:
      if (Array.isArray(value)) return value.map(cell);
      return isFormulaError(value) ? value : NOT_A_VALUE;
  }
}

/** The answer of a function or a whole formula: one value, never a list. */
const answer = (value) =>
  value === undefined ? null : Array.isArray(value) ? LIST : value;

/**
 * The answer of a whole formula: numbers to 15 significant digits, the precision Excel shows and
 * DG-559's charts stored (`0.1 + 0.2` is 0.3).
 */
function result(value) {
  if (typeof value !== "number") return answer(value);
  return value === 0 || !Number.isFinite(value)
    ? value + 0
    : Number(value.toPrecision(15)) + 0;
}

/** A whole formula's answer where a list is one too: its items as they are, errors kept. */
function resultOrList(value) {
  return Array.isArray(value) ? value.map(cell) : result(value);
}

// ── Logic functions, with the arguments read one at a time ──────────────────

/**
 * Whether a value counts as true where one yes-or-no is expected: a boolean, a number (0 is
 * false), empty (false), the text TRUE or FALSE; anything else is an error.
 */
function truth(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (value === null || value === undefined) return false;
  if (typeof value === "string") {
    const upper = value.trim().toUpperCase();
    if (upper === "TRUE") return true;
    if (upper === "FALSE") return false;
    return fail("#VALUE!", `${quote(value)} is not TRUE or FALSE`);
  }
  if (Array.isArray(value)) return LIST;
  return isFormulaError(value) ? value : NOT_A_VALUE;
}

/**
 * AND, OR and XOR read their conditions as Excel does: from a column or a list, text and empty
 * cells are left out; a text written in the formula must be TRUE or FALSE; any error is the
 * answer. With no yes-or-no at all the answer is #VALUE!.
 */
function conditions(count, get, isRef, combine) {
  let seen = 0;
  let state = null;
  const take = (value) => {
    const flag = truth(value);
    if (typeof flag !== "boolean") return flag;
    seen += 1;
    state = combine(state, flag);
    return null;
  };
  for (let index = 0; index < count; index += 1) {
    const value = get(index);
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isFormulaError(item)) return item;
        if (typeof item === "boolean" || typeof item === "number") take(item);
      }
      continue;
    }
    if (isFormulaError(value)) return value;
    if (isRef(index) && (value === null || typeof value === "string")) continue;
    if (value === null) continue;
    const problem = take(value);
    if (problem) return problem;
  }
  return seen === 0 ? fail("#VALUE!", "No TRUE or FALSE to work with") : state;
}

const sameValue = (a, b) => compare(a, b) === 0;

/**
 * The functions Atlas works out itself. Each reads its arguments through `get(index)`, so the
 * one-value walk only works out the branch it takes.
 * @type {Record<string, (count: number, get: (index: number) => any, isRef: (index: number) => boolean) => any>}
 */
const LOGIC = {
  IF(count, get) {
    const flag = truth(get(0));
    if (typeof flag !== "boolean") return flag;
    if (flag) return get(1);
    return count > 2 ? get(2) : false;
  },
  IFS(count, get) {
    for (let index = 0; index + 1 < count; index += 2) {
      const flag = truth(get(index));
      if (typeof flag !== "boolean") return flag;
      if (flag) return get(index + 1);
    }
    return fail("#N/A", "No condition is true");
  },
  AND: (count, get, isRef) =>
    conditions(count, get, isRef, (state, flag) => (state ?? true) && flag),
  OR: (count, get, isRef) =>
    conditions(count, get, isRef, (state, flag) => (state ?? false) || flag),
  NOT(count, get) {
    const flag = truth(get(0));
    return typeof flag === "boolean" ? !flag : flag;
  },
  SWITCH(count, get) {
    const subject = get(0);
    if (isFormulaError(subject)) return subject;
    if (Array.isArray(subject)) return LIST;
    let index = 1;
    for (; index + 1 < count; index += 2) {
      const candidate = get(index);
      if (isFormulaError(candidate)) return candidate;
      if (Array.isArray(candidate)) return LIST;
      if (sameValue(subject, candidate)) return get(index + 1);
    }
    return index < count ? get(index) : fail("#N/A", "No value matches");
  },
  CHOOSE(count, get) {
    const number = toNumber(get(0));
    if (typeof number !== "number") return number;
    const choice = Math.trunc(number);
    if (choice < 1 || choice >= count)
      return fail("#VALUE!", `There is no choice ${numberToText(choice)}`);
    return get(choice);
  },
  IFERROR(count, get) {
    const value = get(0);
    return isFormulaError(value) ? get(1) : value;
  },
  IFNA(count, get) {
    const value = get(0);
    return isFormulaError(value) && value.error === "#N/A" ? get(1) : value;
  },
};

/** The functions of a whole column: they read every row, so they need a column context. */
const COLUMN_FUNCTIONS = new Set([
  "ALLROWS",
  "RUNNING",
  "PREVIOUS",
  "FIRSTVALUE",
]);

/**
 * How a call is worked out, decided once per call node: an error when the function cannot be used
 * here, else `{ kind: "logic"|"column"|"today"|"library", name }`.
 */
function plan(node, kind) {
  const name = String(node?.name ?? "").toUpperCase();
  const args = Array.isArray(node?.args) ? node.args : [];
  if (Object.hasOwn(NOT_AVAILABLE, name))
    return { error: fail("#NAME?", `${name} is not available`) };
  const fn = functionByName(name);
  if (!fn)
    return { error: fail("#NAME?", `There is no function ${name || "here"}`) };
  if (!fn.availableIn.includes(kind))
    return {
      error: fail(
        "#NAME?",
        `${name} works in ${fn.availableIn.map((k) => KIND_WORDS[k]).join(" and ")} only`,
      ),
    };
  const count = args.length;
  if (count < fn.minArgs)
    return { error: fail("#VALUE!", `${fn.signature}: a value is missing`) };
  if (count > fn.maxArgs)
    return { error: fail("#VALUE!", `${fn.signature}: one value too many`) };
  if (fn.pairs) {
    const repeatAt = fn.params.findIndex((param) => param.repeat);
    if ((count - repeatAt) % (fn.params.length - repeatAt) !== 0)
      return { error: fail("#VALUE!", `${fn.signature}: a value is missing`) };
  }
  if (Object.hasOwn(LOGIC, name)) return { kind: "logic", name, args };
  if (COLUMN_FUNCTIONS.has(name)) return { kind: "column", name, args };
  if (name === "TODAY") return { kind: "today", name, args };
  return { kind: "library", name, args };
}

/**
 * The functions that read a reference as a range of one cell, as Excel reads `SUM(A1)`: text and
 * booleans in it are passed over, while the same value written into the formula (`SUM("a", 1)`,
 * `SUM(TRUE, 1)`) is converted or refused.
 */
const REFERENCE_IS_RANGE = new Set([
  "SUM",
  "AVERAGE",
  "MIN",
  "MAX",
  "COUNT",
  "COUNTA",
  "MEDIAN",
  "PRODUCT",
]);

/** For each argument, whether it goes to the library as a range of one cell. */
const rangeArguments = (name, args) =>
  args.map((arg) => REFERENCE_IS_RANGE.has(name) && arg.type === "ref");

/** The library's answer, made a formula value whatever the library returns. */
function library(name, values) {
  let result;
  try {
    result = callFunction(name, values);
  } catch {
    return FAILED;
  }
  return answer(cell(result));
}

// ── Whole-column functions ──────────────────────────────────────────────────

/** A text and an empty cell are one group, as `"" = {empty}` is true; text without case. */
function groupKey(value) {
  if (value === null || value === "") return null;
  if (typeof value === "string") return `\u0001${value.toLowerCase()}`;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (isFormulaError(value)) return `\u0002${value.error}`;
  return "\u0003";
}

/**
 * Rows into groups by the value of `groups` (one value per row): `index[row]` is the row's group,
 * `error[group]` the error a group of error values stands for.
 */
function groupRows(groups, rowCount) {
  const index = new Int32Array(rowCount);
  const ids = new Map();
  const error = [];
  for (let row = 0; row < rowCount; row += 1) {
    const value = groups[row];
    const key = groupKey(value);
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
      error.push(
        isFormulaError(value) ? value : Array.isArray(value) ? LIST : null,
      );
    }
    index[row] = id;
  }
  return { index, count: ids.size, error };
}

/** A grouping of every row in one group. */
const oneGroup = (rowCount) => ({
  index: new Int32Array(rowCount),
  count: 1,
  error: [null],
});

/** ALLROWS: per group, the list of the column's values of its rows. */
function listsOf(values, grouping, rowCount) {
  const lists = Array.from({ length: grouping.count }, () => []);
  for (let row = 0; row < rowCount; row += 1)
    lists[grouping.index[row]].push(values[row]);
  return lists.map((list, group) => grouping.error[group] ?? list);
}

/** RUNNING: per row, the sum of the column's numbers in its group up to it; an error stays. */
function running(values, grouping, rowCount) {
  const sums = new Float64Array(grouping.count);
  const errors = grouping.error.slice();
  const out = new Array(rowCount);
  for (let row = 0; row < rowCount; row += 1) {
    const group = grouping.index[row];
    const value = values[row];
    if (typeof value === "number") sums[group] += value;
    else if (errors[group] === null && isFormulaError(value))
      errors[group] = value;
    else if (errors[group] === null && Array.isArray(value))
      errors[group] = LIST;
    out[row] = errors[group] ?? settled(sums[group]);
  }
  return out;
}

/** PREVIOUS: per row, the value of the row before it in its group (empty for the first). */
function previous(values, grouping, rowCount) {
  const last = new Array(grouping.count).fill(null);
  const out = new Array(rowCount);
  for (let row = 0; row < rowCount; row += 1) {
    const group = grouping.index[row];
    out[row] = grouping.error[group] ?? last[group];
    last[group] = values[row];
  }
  return out;
}

/** FIRSTVALUE: per group, the first filled value; an error only when nothing is filled. */
function firstValues(values, grouping, rowCount) {
  const first = new Array(grouping.count).fill(undefined);
  const error = grouping.error.slice();
  for (let row = 0; row < rowCount; row += 1) {
    const group = grouping.index[row];
    if (first[group] !== undefined) continue;
    const value = values[row];
    if (value === null || value === "") continue;
    if (isFormulaError(value)) error[group] ??= value;
    else first[group] = value;
  }
  return first.map(
    (value, group) => grouping.error[group] ?? value ?? error[group] ?? null,
  );
}

// ── One value ───────────────────────────────────────────────────────────────

/**
 * The value of a formula. Never throws.
 * @param {any} ast  a tree from `parse`
 * @param {{ value: (key: string) => FormulaValue|undefined, today?: number, kind?: string }} scope
 *   `value(key)` answers `undefined` for a name that does not exist (the formula's answer is then
 *   `#REF!`) and `null` for an empty one. `today`: the serial of today (default: this machine's
 *   day). `kind`: the asset the formula belongs to (default `chart`); in a chart or table the
 *   scope is one row, and the whole-column functions see that row only.
 * @returns {FormulaValue}
 */
export function evaluate(ast, scope) {
  try {
    const kind = kindOf(scope?.kind);
    const read =
      typeof scope?.value === "function" ? scope.value : () => undefined;
    let today;
    const context = {
      kind,
      today: () =>
        (today ??=
          typeof scope?.today === "number" && Number.isFinite(scope.today)
            ? scope.today
            : todaySerial()),
      read: (key) => {
        let value;
        try {
          value = read(key);
        } catch {
          return fail("#REF!", `{${key}} could not be read`);
        }
        if (value === undefined)
          return fail("#REF!", `Nothing here is called {${key}}`);
        return cell(value);
      },
    };
    return result(one(ast, context));
  } catch {
    return FAILED;
  }
}

function one(node, context) {
  if (!node || typeof node !== "object") return NOT_A_VALUE;
  switch (node.type) {
    case "number":
      return typeof node.value === "number" ? settled(node.value) : NOT_A_VALUE;
    case "text":
      return String(node.value ?? "");
    case "boolean":
      return node.value === true;
    case "ref":
      return context.read(String(node.key ?? ""));
    case "unary": {
      const value = one(node.operand, context);
      return node.op === "-" ? negate(value) : value;
    }
    case "percent":
      return percentOf(one(node.operand, context));
    case "binary": {
      const operator = OPERATORS[node.op];
      if (!operator) return NOT_A_VALUE;
      return operator(one(node.left, context), one(node.right, context));
    }
    case "call":
      return oneCall(node, context);
    default:
      return NOT_A_VALUE;
  }
}

function oneCall(node, context) {
  const step = plan(node, context.kind);
  if (step.error) return step.error;
  const { args, name } = step;
  switch (step.kind) {
    case "logic":
      return LOGIC[name](
        args.length,
        (index) => one(args[index], context),
        (index) => args[index]?.type === "ref",
      );
    case "today":
      return context.today();
    case "column": {
      // One row: the column is this row's value (or the list a name holds).
      const value = one(args[0], context);
      const values = Array.isArray(value) ? value : [value];
      const grouping =
        args.length > 1
          ? groupRows(
              Array.from(values, () => one(args[1], context)),
              values.length,
            )
          : oneGroup(values.length);
      return (
        columnFunction(name, values, grouping, values.length).at(-1) ?? null
      );
    }
    default: {
      const asRange = rangeArguments(name, args);
      return library(
        name,
        args.map((arg, index) => {
          const value = one(arg, context);
          return asRange[index] && !Array.isArray(value) ? [value] : value;
        }),
      );
    }
  }
}

/** The per-row answers of a whole-column function. */
function columnFunction(name, values, grouping, rowCount) {
  switch (name) {
    case "ALLROWS": {
      const lists = listsOf(values, grouping, rowCount);
      return Array.from(grouping.index, (group) => lists[group]);
    }
    case "RUNNING":
      return running(values, grouping, rowCount);
    case "PREVIOUS":
      return previous(values, grouping, rowCount);
    default: {
      const firsts = firstValues(values, grouping, rowCount);
      return Array.from(grouping.index, (group) => firsts[group]);
    }
  }
}

// ── A whole column ──────────────────────────────────────────────────────────

/*
 * A column of values while it is worked out, one of:
 *   { t: CONSTANT, v }                    the same value in every row
 *   { t: ROWS, a }                        a value per row
 *   { t: GROUPS, g: grouping, a }         a value per group of `g`
 */
const CONSTANT = 0;
const ROWS = 1;
const GROUPS = 2;
const constant = (v) => ({ t: CONSTANT, v });

/**
 * The values of a formula for every row of a table. Never throws.
 * @param {any} ast  a tree from `parse`
 * @param {Record<string, FormulaValue[]>} columns  each name's values, one per row
 * @param {number} rowCount
 * @param {{ today?: number, kind?: string, lists?: boolean }} [options]  `lists` keeps a list as
 *   a formula's answer (a table's list column); `kind` defaults to `chart`; the
 *   row-order functions (RUNNING, PREVIOUS, FIRSTVALUE) work in charts only, ALLROWS in charts
 *   and tables; elsewhere they are an error value.
 * @returns {FormulaValue[]}
 */
export function evaluateColumn(ast, columns, rowCount, options = {}) {
  const n =
    Number.isInteger(rowCount) && rowCount > 0
      ? Math.min(rowCount, 2 ** 31 - 1)
      : 0;
  try {
    if (n === 0) return [];
    const today =
      typeof options?.today === "number" && Number.isFinite(options.today)
        ? options.today
        : null;
    const context = {
      n,
      kind: kindOf(options?.kind),
      today: () => (context.todayValue ??= today ?? todaySerial()),
      todayValue: /** @type {number|null} */ (null),
      columns: columns && typeof columns === "object" ? columns : {},
      read: new Map(),
    };
    const vec = vector(ast, context);
    // A table's list column (`lists`) answers its list; everywhere else a list is #VALUE!.
    return rowsOf(vec, n).map(options?.lists === true ? resultOrList : result);
  } catch {
    return new Array(n).fill(FAILED);
  }
}

/** Every row's value of a column in the making. */
function rowsOf(vec, n) {
  if (vec.t === CONSTANT) return new Array(n).fill(vec.v);
  if (vec.t === ROWS) return vec.a;
  const out = new Array(n);
  const { index } = vec.g;
  for (let row = 0; row < n; row += 1) out[row] = vec.a[index[row]];
  return out;
}

/** A name's values, read once per column call and made formula values. */
function readColumn(key, context) {
  const cached = context.read.get(key);
  if (cached) return cached;
  let vec;
  const source = Object.hasOwn(context.columns, key)
    ? context.columns[key]
    : undefined;
  if (!Array.isArray(source))
    vec = constant(fail("#REF!", `Nothing here is called {${key}}`));
  else {
    const a = new Array(context.n);
    for (let row = 0; row < context.n; row += 1) {
      const value = source[row];
      a[row] =
        typeof value === "number" && Number.isFinite(value)
          ? value
          : cell(value);
    }
    vec = { t: ROWS, a };
  }
  context.read.set(key, vec);
  return vec;
}

/** `fn` on each value of one column in the making. */
function map1(vec, fn) {
  if (vec.t === CONSTANT) return constant(fn(vec.v));
  const a = vec.a;
  const out = new Array(a.length);
  for (let i = 0; i < a.length; i += 1) out[i] = fn(a[i]);
  return vec.t === ROWS ? { t: ROWS, a: out } : { t: GROUPS, g: vec.g, a: out };
}

/** `fn` on the values of two columns in the making, row by row (or group by group). */
function map2(x, y, fn, n) {
  if (x.t === CONSTANT && y.t === CONSTANT) return constant(fn(x.v, y.v));
  if (
    x.t !== ROWS &&
    y.t !== ROWS &&
    (x.t === CONSTANT || y.t === CONSTANT || x.g === y.g)
  ) {
    const g = x.t === GROUPS ? x.g : y.g;
    const out = new Array(g.count);
    for (let i = 0; i < g.count; i += 1)
      out[i] = fn(
        x.t === CONSTANT ? x.v : x.a[i],
        y.t === CONSTANT ? y.v : y.a[i],
      );
    return { t: GROUPS, g, a: out };
  }
  const out = new Array(n);
  if (x.t === ROWS && y.t === ROWS) {
    const a = x.a;
    const b = y.a;
    for (let row = 0; row < n; row += 1) out[row] = fn(a[row], b[row]);
  } else if (x.t === ROWS && y.t === CONSTANT) {
    const a = x.a;
    const v = y.v;
    for (let row = 0; row < n; row += 1) out[row] = fn(a[row], v);
  } else if (x.t === CONSTANT && y.t === ROWS) {
    const v = x.v;
    const b = y.a;
    for (let row = 0; row < n; row += 1) out[row] = fn(v, b[row]);
  } else {
    const a = rowsOf(x, n);
    const b = rowsOf(y, n);
    for (let row = 0; row < n; row += 1) out[row] = fn(a[row], b[row]);
  }
  return { t: ROWS, a: out };
}

/**
 * `fn(get)` for every row (or group, or once when every argument is the same in all rows), where
 * `get(index)` reads argument `index` there.
 */
function mapAll(vecs, fn, n) {
  let mode = CONSTANT;
  let g = null;
  for (const vec of vecs) {
    if (vec.t === ROWS) {
      mode = ROWS;
      break;
    }
    if (vec.t === GROUPS) {
      if (g && g !== vec.g) {
        mode = ROWS;
        break;
      }
      g = vec.g;
      mode = GROUPS;
    }
  }
  if (mode === CONSTANT) return constant(fn((index) => vecs[index].v));
  let at = 0;
  if (mode === GROUPS) {
    const get = (index) => {
      const vec = vecs[index];
      return vec.t === CONSTANT ? vec.v : vec.a[at];
    };
    const out = new Array(g.count);
    for (at = 0; at < g.count; at += 1) out[at] = fn(get);
    return { t: GROUPS, g, a: out };
  }
  const get = (index) => {
    const vec = vecs[index];
    return vec.t === CONSTANT
      ? vec.v
      : vec.t === ROWS
        ? vec.a[at]
        : vec.a[vec.g.index[at]];
  };
  const out = new Array(n);
  for (at = 0; at < n; at += 1) out[at] = fn(get);
  return { t: ROWS, a: out };
}

function vector(node, context) {
  if (!node || typeof node !== "object") return constant(NOT_A_VALUE);
  switch (node.type) {
    case "number":
      return constant(
        typeof node.value === "number" ? settled(node.value) : NOT_A_VALUE,
      );
    case "text":
      return constant(String(node.value ?? ""));
    case "boolean":
      return constant(node.value === true);
    case "ref":
      return readColumn(String(node.key ?? ""), context);
    case "unary": {
      const inner = vector(node.operand, context);
      return node.op === "-" ? map1(inner, negate) : inner;
    }
    case "percent":
      return map1(vector(node.operand, context), percentOf);
    case "binary": {
      const operator = OPERATORS[node.op];
      if (!operator) return constant(NOT_A_VALUE);
      return map2(
        vector(node.left, context),
        vector(node.right, context),
        operator,
        context.n,
      );
    }
    case "call":
      return vectorCall(node, context);
    default:
      return constant(NOT_A_VALUE);
  }
}

function vectorCall(node, context) {
  const step = plan(node, context.kind);
  if (step.error) return constant(step.error);
  const { args, name } = step;
  const n = context.n;
  switch (step.kind) {
    case "today":
      return constant(context.today());
    case "logic": {
      // A condition that is the same in every row decides the branch once.
      if (name === "IF") {
        const condition = vector(args[0], context);
        if (condition.t === CONSTANT) {
          const flag = truth(condition.v);
          if (typeof flag !== "boolean") return constant(flag);
          if (flag) return vector(args[1], context);
          return args.length > 2 ? vector(args[2], context) : constant(false);
        }
        const vecs = [
          condition,
          ...args.slice(1).map((arg) => vector(arg, context)),
        ];
        return mapAll(vecs, (get) => LOGIC.IF(args.length, get), n);
      }
      const vecs = args.map((arg) => vector(arg, context));
      const isRef = (index) => args[index]?.type === "ref";
      const logic = LOGIC[name];
      return mapAll(vecs, (get) => logic(args.length, get, isRef), n);
    }
    case "column":
      return columnVector(name, args, context);
    default: {
      const vecs = args.map((arg) => vector(arg, context));
      const asRange = rangeArguments(name, args);
      const values = new Array(vecs.length);
      return mapAll(
        vecs,
        (get) => {
          for (let index = 0; index < values.length; index += 1) {
            const value = get(index);
            values[index] =
              asRange[index] && !Array.isArray(value) ? [value] : value;
          }
          return library(name, values.slice());
        },
        n,
      );
    }
  }
}

function columnVector(name, args, context) {
  const n = context.n;
  const column = vector(args[0], context);
  if (column.t === CONSTANT && isFormulaError(column.v)) return column;
  const values = rowsOf(column, n);
  let grouping;
  if (args.length > 1) {
    const groups = vector(args[1], context);
    if (groups.t === CONSTANT && isFormulaError(groups.v)) return groups;
    grouping =
      groups.t === CONSTANT ? oneGroup(n) : groupRows(rowsOf(groups, n), n);
  } else grouping = oneGroup(n);
  switch (name) {
    case "ALLROWS": {
      const lists = listsOf(values, grouping, n);
      return grouping.count === 1 && args.length === 1
        ? constant(lists[0])
        : { t: GROUPS, g: grouping, a: lists };
    }
    case "FIRSTVALUE":
      return { t: GROUPS, g: grouping, a: firstValues(values, grouping, n) };
    case "RUNNING":
      return { t: ROWS, a: running(values, grouping, n) };
    default:
      return { t: ROWS, a: previous(values, grouping, n) };
  }
}

// ── Text in, value out ──────────────────────────────────────────────────────

/**
 * Parse, check and work out a formula text in one step. The value is null when the checker found
 * a problem (the diagnostics say which).
 * @param {string} text
 * @param {{ names?: { key: string, label?: string, type?: string, sample?: unknown }[], kind?: string,
 *   value?: (key: string) => FormulaValue|undefined, today?: number }} [options]
 *   Without `value`, a name's `sample` is its value.
 * @returns {{ value: FormulaValue|null, diagnostics: import("./parse.mjs").Diagnostic[] }}
 */
export function evaluateText(text, options = {}) {
  try {
    const names = Array.isArray(options?.names) ? options.names : [];
    const kind = kindOf(options?.kind);
    const parsed = parse(text);
    const diagnostics = [
      ...parsed.diagnostics,
      ...check(parsed.ast, {
        kind,
        names: names.map((name) => ({
          ...name,
          label: name.label ?? name.key,
          type: name.type ?? "any",
        })),
      }),
    ];
    if (!parsed.ast || diagnostics.some((item) => item.severity === "error"))
      return { value: null, diagnostics };
    const value =
      typeof options?.value === "function"
        ? options.value
        : (key) => {
            const name = names.find((item) => item.key === key);
            if (!name) return undefined;
            return name.sample === undefined ? null : name.sample;
          };
    return {
      value: evaluate(parsed.ast, { value, today: options?.today, kind }),
      diagnostics,
    };
  } catch {
    return { value: FAILED, diagnostics: [] };
  }
}
