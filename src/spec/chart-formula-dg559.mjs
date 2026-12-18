/**
 * DG-559: the chart formula language before DG-596, kept only to read the formulas saved charts
 * still hold until the conversion job (DG-596 M4) has rewritten them: `chart-formula.mjs` checks
 * and works out such a formula with this file, exactly as before, and shows it as its conversion
 * (`convertChartFormula`, src/spec/formula/convert-chart.mjs, which reads it with this file's
 * checker). New formulas are written in the Atlas formula language. Pure and React free; it
 * imports the format's limits only.
 *
 * A formula is arithmetic over column keys: numbers, `+ - * /`, brackets, and the functions of
 * `FORMULA_FUNCTIONS`. It is read by the small parser below and walked as a tree; nothing in it
 * is ever run as code.
 *
 *   revenue - cost
 *   (revenue - cost) / revenue * 100
 *   revenue / total(revenue, month) * 100      the share of each month's total
 *   revenue - previous(revenue, region)        the change against the row before of that region
 *
 * - An empty cell makes the result empty. `total`, `average` and `running` skip empty cells,
 *   `first` takes the first filled one.
 * - A division by 0 and a result too large for a number leave that cell empty and are reported
 *   for it (`errors`); the other cells keep their results.
 * - A formula may use another computed column, never itself, directly or around a corner.
 */
import { CHART_LIMITS } from "./chart-schema.mjs";

/** The functions, as the editor and the documentation list them. */
export const FORMULA_FUNCTIONS = Object.freeze([
  ["total", "total(column)", "the sum of the column"],
  ["average", "average(column)", "the mean of the column"],
  ["running", "running(column)", "the sum up to this row"],
  ["previous", "previous(column)", "the value one row up"],
  ["first", "first(column)", "the first value"],
  ["round", "round(value, 1)", "rounded to so many decimals"],
  ["abs", "abs(value)", "without its sign"],
  ["min", "min(value, value)", "the smallest of them"],
  ["max", "max(value, value)", "the largest of them"],
]);
/** Functions that read a whole column; a second column groups its rows. */
const OF_COLUMN = new Set(["total", "average", "running", "previous", "first"]);
const OF_VALUES = new Set(["round", "abs", "min", "max"]);
const ROUND_DECIMALS = 6;
/** Levels of brackets, functions and signs inside each other. */
const DEPTH = 20;

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
/** Whether the column is worked out from a formula. */
export const isComputed = (column) =>
  isRecord(column) && column.formula !== undefined && column.formula !== null;

// ── Read ───────────────────────────────────────────────────────────────────

class FormulaError extends Error {}
const fail = (message) => {
  throw new FormulaError(message);
};

const TOKEN =
  /\s*(?:(\d+(?:\.\d+)?|\.\d+)|\[([^[\]]*)\]|([\p{L}_][\p{L}\p{N}_]*)|([-+*/(),]))/uy;

/** The formula in pieces: `{ kind: number | label | name | sign, text, from, to }`. */
function tokens(text) {
  const out = [];
  const end = text.trimEnd().length;
  TOKEN.lastIndex = 0;
  for (let at = 0; at < end;) {
    const match = TOKEN.exec(text);
    if (!match) {
      const rest = text.slice(at).trimStart();
      fail(`\`${[...rest][0]}\` cannot be read in a formula.`);
    }
    const index = match.findIndex((part, i) => i > 0 && part !== undefined);
    const kind = ["", "number", "label", "name", "sign"][index];
    const to = TOKEN.lastIndex;
    const from = at + (/^\s*/.exec(match[0])?.[0].length ?? 0);
    const before = out.at(-1);
    // `2.5.1`, `12abc`: two pieces with nothing between them are one unreadable one.
    if (
      before?.to === from &&
      (before.kind === "number" || before.kind === "name") &&
      (kind === "number" || kind === "name")
    )
      fail(`\`${before.text}${match[index]}\` cannot be read in a formula.`);
    out.push({ kind, text: match[index], from, to });
    at = to;
  }
  return out;
}

/**
 * The formula as a tree; throws a `FormulaError` in words an author can act on. One over the
 * limit is refused unread: each term of `a + a + …` is a level of the tree, which is walked by
 * recursion.
 */
function tree(text) {
  if (text.length > CHART_LIMITS.formula)
    fail(
      `The formula has ${text.length.toLocaleString("en-US")} characters; the limit is ${CHART_LIMITS.formula}.`,
    );
  const list = tokens(text);
  if (list.length === 0) fail("The formula is empty.");
  let at = 0;
  let depth = 0;
  const sign = (...signs) =>
    list[at]?.kind === "sign" && signs.includes(list[at].text)
      ? list[at++].text
      : null;
  const inside = (read) => {
    depth += 1;
    if (depth > DEPTH)
      fail(`The formula nests deeper than ${DEPTH} levels; split it up.`);
    const node = read();
    depth -= 1;
    return node;
  };
  const close = () => {
    if (!sign(")")) fail("A bracket is opened and not closed.");
  };
  const sum = () => {
    let left = product();
    for (let op; (op = sign("+", "-"));) left = { op, left, right: product() };
    return left;
  };
  const product = () => {
    let left = single();
    for (let op; (op = sign("*", "/"));) left = { op, left, right: single() };
    return left;
  };
  const single = () => {
    if (sign("-")) return inside(() => ({ op: "negate", of: single() }));
    if (sign("("))
      return inside(() => {
        const node = sum();
        close();
        return node;
      });
    const token = list[at];
    if (!token) fail("The formula stops in the middle.");
    at += 1;
    if (token.kind === "number") return { number: Number(token.text) };
    if (token.kind === "name")
      return sign("(")
        ? inside(() => call(token.text))
        : { column: token.text };
    if (token.kind === "label")
      fail(`A formula names a column by its key, not as \`[${token.text}]\`.`);
    return fail(`\`${token.text}\` stands where a value is expected.`);
  };
  const call = (name) => {
    if (!OF_COLUMN.has(name) && !OF_VALUES.has(name))
      fail(
        `There is no function \`${name}\`. Functions: ${FORMULA_FUNCTIONS.map(([known]) => known).join(", ")}.`,
      );
    const given = [];
    if (!sign(")")) {
      do given.push(sum());
      while (sign(","));
      close();
    }
    if (OF_COLUMN.has(name)) {
      if (
        given.length < 1 ||
        given.length > 2 ||
        given.some((node) => node.column === undefined)
      )
        fail(
          `\`${name}\` takes a column, and a second one to group by: \`${name}(sales)\`, \`${name}(sales, region)\`.`,
        );
      return { call: name, of: given[0].column, by: given[1]?.column ?? null };
    }
    if (name === "abs" && given.length !== 1) fail("`abs` takes one value.");
    if ((name === "min" || name === "max") && given.length < 2)
      fail(`\`${name}\` takes two values or more.`);
    if (name === "round") {
      const decimals = given.length === 1 ? 0 : given[1]?.number;
      if (
        given.length < 1 ||
        given.length > 2 ||
        !Number.isInteger(decimals) ||
        decimals > ROUND_DECIMALS
      )
        fail(
          `\`round\` takes a value and the number of decimals, 0 to ${ROUND_DECIMALS}.`,
        );
      return { call: name, values: [given[0]], decimals };
    }
    return { call: name, values: given };
  };
  const node = sum();
  if (at < list.length)
    fail(
      `\`${list[at].text}\` stands where \`+ - * /\` or the end is expected.`,
    );
  return node;
}

/** The columns a tree reads: `{ key, number }`, `number` false for one that only groups. */
function* reads(node) {
  if (node.column !== undefined) yield { key: node.column, number: true };
  else if (node.of !== undefined && node.call) {
    yield { key: node.of, number: true };
    if (node.by !== null) yield { key: node.by, number: false };
  } else if (node.values) for (const value of node.values) yield* reads(value);
  else if (node.op === "negate") yield* reads(node.of);
  else if (node.op) {
    yield* reads(node.left);
    yield* reads(node.right);
  }
}

/**
 * What is wrong with the formulas of these columns: `[{ index, code, message }]`, one for each
 * formula that cannot be worked out. `columns` hold `key`, `type` and `formula`.
 */
export function formulaProblems(columns) {
  const byKey = new Map(columns.map((column) => [column.key, column]));
  const problems = [];
  const uses = new Map();
  for (const [index, column] of columns.entries()) {
    if (!isComputed(column)) continue;
    const add = (code, message) => problems.push({ index, code, message });
    if (typeof column.formula !== "string") {
      add("bad-formula", "A formula is text.");
      continue;
    }
    try {
      const read = [...reads(tree(column.formula))];
      uses.set(column.key, new Set(read.map(({ key }) => key)));
      for (const { key, number } of read) {
        const used = byKey.get(key);
        if (!used)
          add(
            "unknown-column",
            `The formula of \`${column.key}\` uses \`${key}\`, and the data has no such column.`,
          );
        else if (number && used.type !== "number")
          add(
            "bad-column-type",
            `The formula of \`${column.key}\` calculates with \`${key}\`, which is a ${used.type} column.`,
          );
        else continue;
        break;
      }
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      add("bad-formula", error.message);
    }
  }
  if (problems.length > 0) return problems;
  for (const [index, column] of columns.entries()) {
    if (!isComputed(column)) continue;
    const seen = new Set();
    const open = [...uses.get(column.key)];
    while (open.length > 0) {
      const key = open.pop();
      if (seen.has(key)) continue;
      seen.add(key);
      open.push(...(uses.get(key) ?? []));
    }
    if (seen.has(column.key))
      problems.push({
        index,
        code: "bad-formula",
        message: `The formula of \`${column.key}\` uses its own result.`,
      });
  }
  return problems;
}

// ── Work out ───────────────────────────────────────────────────────────────

/** In place of a value: why this cell has none. */
class CellError {
  constructor(message) {
    this.message = message;
  }
}
const BY_ZERO = new CellError("Division by 0");
const TOO_LARGE = new CellError("Too large");

/** A finite result, without the last digits a computer gets wrong (0.1 + 0.2 is 0.3). */
function finite(value) {
  if (!Number.isFinite(value)) return TOO_LARGE;
  return Number(value.toPrecision(15)) + 0;
}

/** `a + b`, 0 where only a rounding error is left of it. */
function added(a, b) {
  const sum = a + b;
  return Math.abs(sum) < Math.max(Math.abs(a), Math.abs(b)) * 4e-16 ? 0 : sum;
}

function rounded(value, decimals) {
  const factor = 10 ** decimals;
  const scaled = Math.abs(value) * factor;
  if (!Number.isFinite(scaled)) return value;
  const whole = Math.round(Number(scaled.toPrecision(15)));
  return (Math.sign(value) * whole) / factor;
}

/** A function of a column, for every row: `cells` and the group each row is in. */
function ofColumn(name, cells, groups) {
  const states = new Map();
  const perRow = cells.map((cell, row) => {
    const group = groups ? String(groups[row]) : "";
    let state = states.get(group);
    if (!state) {
      state = { sum: 0, count: 0, before: null, first: null, error: null };
      states.set(group, state);
    }
    const before = state.before;
    state.before = cell;
    if (cell instanceof CellError) state.error ??= cell;
    else if (cell !== null) {
      state.sum = added(state.sum, cell);
      state.count += 1;
      state.first ??= cell;
    }
    if (name === "previous") return before;
    if (name === "running")
      return state.error ?? (cell === null ? null : state.sum);
    return state;
  });
  if (name === "previous" || name === "running") return perRow;
  return perRow.map((state) => {
    if (name === "first") return state.first ?? state.error;
    if (state.error) return state.error;
    if (state.count === 0) return null;
    return name === "total" ? state.sum : state.sum / state.count;
  });
}

/** The value of `node` in `row`: a number, null (empty) or a `CellError`. */
function valueOf(node, row, cellsOf) {
  if (node.number !== undefined) return node.number;
  if (node.column !== undefined) return cellsOf(node.column)[row];
  if (node.call && node.of !== undefined) return cellsOf(node)[row];
  const parts =
    node.values ?? (node.op === "negate" ? [node.of] : [node.left, node.right]);
  const values = parts.map((part) => valueOf(part, row, cellsOf));
  const error = values.find((value) => value instanceof CellError);
  if (error) return error;
  if (values.includes(null)) return null;
  if (node.op === "/" && values[1] === 0) return BY_ZERO;
  const result = worked(node, values);
  return Number.isFinite(result) ? result : TOO_LARGE;
}

function worked(node, values) {
  const [a, b] = values;
  if (node.op === "negate") return -a;
  if (node.op === "+") return added(a, b);
  if (node.op === "-") return added(a, -b);
  if (node.op === "*") return a * b;
  if (node.op === "/") return a / b;
  if (node.call === "abs") return Math.abs(a);
  if (node.call === "round") return rounded(a, node.decimals);
  return Math[node.call](...values);
}

const cellOf = (value) => (value === undefined ? null : value);

/**
 * The whole table: `rows` as stored (one cell per column without a formula) with the computed
 * cells in their places, and `errors: [{ row, column, message }]` for the cells that have no
 * result. Expects formulas `formulaProblems` accepts. Without a formula the rows are returned as
 * they are.
 */
export function computeRows(columns, rows) {
  if (!columns.some(isComputed)) return { rows, errors: [] };
  const done = new Map();
  let typed = 0;
  const computed = [];
  for (const [index, column] of columns.entries())
    if (isComputed(column)) computed.push({ index, column });
    else {
      const at = typed++;
      done.set(
        column.key,
        rows.map((row) => cellOf(row[at])),
      );
    }
  const trees = new Map(
    computed.map(({ column }) => [column.key, tree(column.formula)]),
  );
  /** The cells of a column, or of a function of one, worked out once. */
  const cellsOf = (what) => {
    const name =
      typeof what === "string" ? what : `${what.call} ${what.of} ${what.by}`;
    let cells = done.get(name);
    if (cells) return cells;
    cells =
      typeof what === "string"
        ? rows.map((_, row) => {
            const value = valueOf(trees.get(what), row, cellsOf);
            return typeof value === "number" ? finite(value) : value;
          })
        : ofColumn(
            what.call,
            cellsOf(what.of),
            what.by === null ? null : cellsOf(what.by),
          );
    done.set(name, cells);
    return cells;
  };
  const errors = [];
  const all = columns.map((column) => cellsOf(column.key));
  const filled = rows.map((_, row) =>
    all.map((cells, column) => {
      const value = cells[row];
      if (!(value instanceof CellError)) return value;
      errors.push({ row, column, message: value.message });
      return null;
    }),
  );
  return { rows: filled, errors };
}

/**
 * `computeRows` for a table nobody has checked (the server's digest of a stored chart): where the
 * formulas cannot be worked out, their cells are empty, and every other cell keeps its place.
 */
export function filledRows(columns, rows) {
  if (!columns.some(isComputed)) return rows;
  if (formulaProblems(columns).length === 0)
    return computeRows(columns, rows).rows;
  return rows.map((row) => {
    let typed = 0;
    return columns.map((column) =>
      isComputed(column) ? null : cellOf(row[typed++]),
    );
  });
}

/** The columns a formula reads: `[{ key, number }]`, `number` false for one that only groups. */
export function formulaReads(formula) {
  try {
    return [...reads(tree(formula))];
  } catch (error) {
    if (error instanceof FormulaError) return [];
    throw error;
  }
}

/** The rows as the format stores them: a whole table without its computed cells. */
export function storedRows(columns, rows) {
  if (!columns.some(isComputed)) return rows;
  return rows.map((row) => row.filter((_, at) => !isComputed(columns[at])));
}

/** The cells of a whole table (a chart's `data`) that have no result, and why. */
export const formulaErrors = ({ columns, rows }) =>
  computeRows(columns, storedRows(columns, rows)).errors;

/** A whole table with its computed cells worked out again; the same table without a formula. */
export function recomputed(data) {
  if (
    !data.columns.some(isComputed) ||
    formulaProblems(data.columns).length > 0
  )
    return data;
  return {
    columns: data.columns,
    rows: computeRows(data.columns, storedRows(data.columns, data.rows)).rows,
  };
}

// ── The names an author sees ───────────────────────────────────────────────

const sameName = (text) =>
  String(text).trim().replace(/\s+/g, " ").toLowerCase();
const BARE = /^[\p{L}_][\p{L}\p{N}_]*$/u;

/** The column's name as it is typed into a formula: `Revenue`, `[Net revenue]`. */
export function formulaName(column) {
  const label = String(column.label ?? column.key).trim();
  if (BARE.test(label)) return label;
  return label === "" || /[[\]]/.test(label) ? column.key : `[${label}]`;
}

/** `text` with each column name replaced; a name before `(` is a function and stays. */
function renamed(text, rename) {
  let list;
  try {
    list = tokens(text);
  } catch (error) {
    if (error instanceof FormulaError) return text;
    throw error;
  }
  let out = "";
  let at = 0;
  for (const [index, token] of list.entries()) {
    const next = list[index + 1];
    const named =
      token.kind === "label" ||
      (token.kind === "name" && !(next?.kind === "sign" && next.text === "("));
    if (!named) continue;
    out += text.slice(at, token.from) + rename(token);
    at = token.to;
  }
  return out + text.slice(at);
}

/** The stored formula with the columns' labels for their keys, as the editor shows it. */
export function formulaWithLabels(columns, formula) {
  const byKey = new Map(columns.map((column) => [column.key, column]));
  return renamed(formula, ({ text }) =>
    byKey.has(text) ? formulaName(byKey.get(text)) : text,
  );
}

/**
 * The formula an author typed with labels (or keys), as it is stored: `{ formula }`, or
 * `{ problem }` when a name means no column or two.
 */
export function formulaWithKeys(columns, text) {
  let problem = null;
  const formula = renamed(String(text).trim(), (token) => {
    const name = sameName(token.text);
    const labelled = columns.filter(
      (column) => sameName(column.label) === name,
    );
    if (labelled.length === 1) return labelled[0].key;
    if (labelled.length > 1)
      problem ??= `${labelled.length} columns are called “${token.text}”. Give them different names.`;
    const key = columns.find((column) => column.key === token.text)?.key;
    if (key) return key;
    problem ??= `There is no column “${token.text}”.`;
    return token.text;
  });
  return problem ? { formula: null, problem } : { formula, problem: null };
}
