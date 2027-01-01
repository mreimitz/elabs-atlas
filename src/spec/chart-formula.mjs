/**
 * DG-559, DG-596 (M3): the computed column of a chart. A number column with a `formula` holds no
 * cells of its own: its values are worked out from the other columns each time the chart is read,
 * so they cannot disagree with the data. Pure and React free. The format (chart-source.mjs), the
 * edits, the editor and the server's digest of a chart share it.
 *
 * A formula is written in the Atlas formula language (`src/spec/formula/`, docs/formula-language.md),
 * in a chart's row context: `{revenue}` is this row's value of that column, `ALLROWS({revenue})`
 * the whole column, `ALLROWS({revenue}, {month})` the rows of this row's month, and `RUNNING`,
 * `PREVIOUS` and `FIRSTVALUE` read the rows in their order. This file is a thin adapter: it reads,
 * checks and works out formulas with the language and keeps the chart's own rules round it.
 *
 *   {revenue} - {cost}
 *   ({revenue} - {cost}) / {revenue} * 100
 *   {revenue} / SUM(ALLROWS({revenue}, {month})) * 100     the share of each month's total
 *   {revenue} - PREVIOUS({revenue}, {region})              the change against the row before
 *
 * - Excel's values: an empty cell is 0 in arithmetic; a result that is empty text is an empty cell.
 * - A cell whose result is an error (`#DIV/0!`, a number too large, a text where a number belongs)
 *   is empty and reported (`errors`); the other cells keep their results.
 * - A formula may use another computed column, never itself, directly or around a corner; it may
 *   not calculate with a text or date column (`bad-column-type`), only compare, group or pass it.
 *
 * Transition (DG-596 M4): a saved chart may still hold a formula of the DG-559 language
 * (`revenue / total(revenue, month)`, `chart-formula-dg559.mjs`) until the conversion job has
 * rewritten it. A formula that is not valid in the language but that the old language reads is
 * worked out by the old language itself, so it draws exactly the values, empty cells and errors
 * (in their words) it drew before. It is shown, and stored by the conversion and by the editor, as
 * `storedFormulaFor` gives it: `convertChartFormula`'s text, wrapped for empty cells
 * (`wrapForEmpties`). Everything new is written in the language.
 */
import * as dg559 from "./chart-formula-dg559.mjs";
import { CHART_LIMITS } from "./chart-schema.mjs";
import {
  FORMULA_FUNCTIONS as LANGUAGE_FUNCTIONS,
  check,
  convertChartFormula,
  dateToSerial,
  evaluateColumn,
  isFormulaError,
  parse,
  readFormula,
  showFormula,
  tokenize,
  wrapForEmpties,
} from "./formula/index.mjs";

/**
 * The functions of the formula language a chart's formula may use: what the editor, the format
 * documentation and the MCP chart contract (`formulaFunctions`, DG-596 M7) list.
 */
export const CHART_FORMULA_FUNCTIONS = Object.freeze(
  LANGUAGE_FUNCTIONS.filter((fn) => fn.availableIn.includes("chart")),
);

/** Levels of brackets, functions and signs inside each other. */
const DEPTH = 20;
/** A key no formula can contain: the old language's checker reads a formula alone with it. */
const PROBE = "\u0001formula";

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
/** Whether the column is worked out from a formula. */
export const isComputed = (column) =>
  isRecord(column) && column.formula !== undefined && column.formula !== null;

// ── Read ───────────────────────────────────────────────────────────────────

/** Diagnostics that depend on the columns there are, not on the formula's own grammar. */
const OF_NAMES = new Set(["unknown-reference", "circle"]);
const errorsOf = (diagnostics) =>
  diagnostics.filter((item) => item.severity !== "warning");
const sentence = (text) => {
  const trimmed = String(text).trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
};

/** What the old language says of a formula, or null when it reads it. */
function oldProblem(text) {
  return (
    dg559
      .formulaProblems([{ key: PROBE, type: "number", formula: text }])
      .find((item) => item.code === "bad-formula")?.message ?? null
  );
}

/** Brackets inside each other, and calls and signs in the tree. */
function depthOf(text, ast) {
  let open = 0;
  let most = 0;
  for (const token of tokenize(text))
    if (token.type === "open") most = Math.max(most, (open += 1));
    else if (token.type === "close") open -= 1;
  const tree = (node) => {
    if (!isRecord(node)) return 0;
    if (node.type === "call")
      return 1 + Math.max(0, ...(node.args ?? []).map(tree));
    if (node.type === "unary" || node.type === "percent")
      return 1 + tree(node.operand);
    if (node.type === "binary")
      return Math.max(tree(node.left), tree(node.right));
    return 0;
  };
  return Math.max(most, tree(ast));
}

/**
 * A stored formula as the chart works it out: `{ ast, formula, legacy }` (`formula` the text in
 * the language, `legacy` true for a DG-559 formula, shown as its conversion and worked out by
 * DG-559), or
 * `{ problem }` with the words of why it cannot be read. Kept for the texts read last.
 */
const readings = new Map();
function reading(text) {
  const known = readings.get(text);
  if (known) return known;
  const read = readingOf(text);
  if (readings.size >= 500) readings.delete(readings.keys().next().value);
  readings.set(text, read);
  return read;
}

function readingOf(text) {
  if (text.length > CHART_LIMITS.formula)
    return {
      problem: `The formula has ${text.length.toLocaleString("en-US")} characters; the limit is ${CHART_LIMITS.formula.toLocaleString("en-US")}.`,
    };
  if (text.trim() === "") return { problem: "The formula is empty." };
  const parsed = parse(text);
  const own =
    parsed.ast === null
      ? parsed.diagnostics
      : errorsOf(check(parsed.ast, { kind: "chart", names: [] })).filter(
          (item) => !OF_NAMES.has(item.code),
        );
  if (errorsOf(own).length === 0) {
    if (depthOf(text, parsed.ast) > DEPTH)
      return {
        problem: `The formula nests deeper than ${DEPTH} levels; split it up.`,
      };
    return { ast: parsed.ast, formula: text, legacy: false };
  }
  const old = oldProblem(text);
  if (old === null) {
    const { formula, reads } = convertChartFormula(text);
    const converted = parse(formula);
    if (converted.ast !== null && converted.diagnostics.length === 0) {
      const wrapped = wrapForEmpties(formula, reads, guardsOf(converted.ast));
      const again = parse(wrapped);
      if (again.ast !== null && again.diagnostics.length === 0)
        return { ast: again.ast, formula: wrapped, legacy: true };
    }
  }
  return { problem: sentence(errorsOf(own)[0]?.message ?? "Not complete yet") };
}

/** A tree of a converted formula as text, or null for a node a guard never needs. */
function textOf(node) {
  if (node.type === "ref") return `{${node.key}}`;
  if (node.type === "number") return String(node.value);
  if (node.type === "call") {
    const args = node.args.map(textOf);
    return args.includes(null) ? null : `${node.name}(${args.join(", ")})`;
  }
  return null;
}

/**
 * The tests that made a DG-559 formula's result empty, or an error, beyond its own row's cells: a
 * `previous(x)` or `first(x)` that found nothing or an error, a `running(x)` that carries an
 * error, and a `total(x)` or `average(x)` over a group with no number (the language's SUM gives 0
 * there, AVERAGE #DIV/0!). Each is a comparison, so an error it meets comes ahead of an empty cell.
 */
function guardsOf(ast) {
  const guards = [];
  const add = (text, test) => {
    if (text === null) return;
    const guard = test(text);
    if (!guards.includes(guard)) guards.push(guard);
  };
  const walk = (node, root) => {
    if (node.type === "call") {
      const list = node.args[0];
      if (
        (node.name === "SUM" || node.name === "AVERAGE") &&
        list?.type === "call" &&
        list.name === "ALLROWS"
      ) {
        add(textOf(list), (text) => `COUNT(${text}) = 0`);
        add(textOf(list), (text) => `SUM(${text}) = ""`);
        return;
      }
      // At the top an empty or failed PREVIOUS or FIRSTVALUE is the result already.
      if (node.name === "PREVIOUS" || node.name === "FIRSTVALUE") {
        if (!root) add(textOf(node), (text) => `${text} = ""`);
        return;
      }
      if (node.name === "RUNNING") add(textOf(node), (text) => `${text} = ""`);
      for (const arg of node.args) walk(arg, false);
      return;
    }
    if (node.type === "unary" || node.type === "percent")
      walk(node.operand, false);
    if (node.type === "binary") {
      walk(node.left, false);
      walk(node.right, false);
    }
  };
  walk(ast, true);
  return guards;
}

/** Calls that sum, average or compare the numbers of a list. */
const OF_NUMBERS = new Set([
  "SUM",
  "AVERAGE",
  "MIN",
  "MAX",
  "MEDIAN",
  "PRODUCT",
]);
const ARITHMETIC = new Set(["^", "*", "/", "+", "-"]);

/**
 * The columns a tree reads: `{ key, number }`, `number` true where the formula calculates with
 * the column (an operand of `+ - * / ^`, the formula's whole result, the column of `RUNNING`, or
 * a column whose numbers a list function sums) and false where it only compares, groups or
 * passes it on.
 */
function readsOf(ast) {
  const found = new Map();
  const walk = (node, number) => {
    if (!isRecord(node)) return;
    if (node.type === "ref") {
      found.set(node.key, (found.get(node.key) ?? false) || number);
      return;
    }
    if (node.type === "unary" || node.type === "percent")
      return walk(node.operand, true);
    if (node.type === "binary") {
      const calculates = ARITHMETIC.has(node.op);
      walk(node.left, calculates);
      walk(node.right, calculates);
      return;
    }
    if (node.type !== "call") return;
    const args = node.args ?? [];
    args.forEach((arg, at) => {
      const ofColumn =
        at === 0 &&
        (node.name === "RUNNING" ||
          (OF_NUMBERS.has(node.name) &&
            arg?.type === "call" &&
            arg.name === "ALLROWS"));
      if (ofColumn && arg.type === "call")
        arg.args?.forEach((inner, i) => walk(inner, i === 0));
      else walk(arg, ofColumn);
    });
  };
  walk(ast, true);
  return [...found].map(([key, number]) => ({ key, number }));
}

const namesOf = (columns) =>
  columns.map((column) => ({
    key: column.key,
    label: String(column.label ?? column.key),
    type:
      column.type === "number" || column.type === "date" ? column.type : "text",
  }));

/**
 * What is wrong with the formulas of these columns: `[{ index, code, message }]`, one for each
 * formula that cannot be worked out. `columns` hold `key`, `type` and `formula`.
 */
export function formulaProblems(columns) {
  const byKey = new Map(columns.map((column) => [column.key, column]));
  const names = namesOf(columns);
  const problems = [];
  const uses = new Map();
  for (const [index, column] of columns.entries()) {
    if (!isComputed(column)) continue;
    const add = (code, message) => problems.push({ index, code, message });
    if (typeof column.formula !== "string") {
      add("bad-formula", "A formula is text.");
      continue;
    }
    const read = reading(column.formula);
    if (read.problem) {
      add("bad-formula", read.problem);
      continue;
    }
    const [first] = errorsOf(check(read.ast, { kind: "chart", names }));
    if (first?.code === "unknown-reference") {
      const name = read.formula
        .slice(first.from, first.to)
        .replace(/^\{|\}$/g, "");
      add(
        "unknown-column",
        `The formula of \`${column.key}\` uses \`${name.trim()}\`, and the data has no such column.`,
      );
      continue;
    }
    if (first) {
      add("bad-formula", sentence(first.message));
      continue;
    }
    // A DG-559 formula is checked by DG-559's own reading: every column it calculates with must be
    // a number column, as the old server required before it stored the formula.
    const reads = read.legacy
      ? dg559.formulaReads(column.formula)
      : readsOf(read.ast);
    uses.set(column.key, new Set(reads.map(({ key }) => key)));
    for (const { key, number } of reads) {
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
  }
  if (problems.length > 0) return problems;
  for (const [index, column] of columns.entries()) {
    if (!isComputed(column)) continue;
    const seen = new Set();
    const open = [...(uses.get(column.key) ?? [])];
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

const NOT_A_NUMBER = Object.freeze({
  error: "#VALUE!",
  message: "The result is not a number",
});
const TOO_LARGE = Object.freeze({
  error: "#NUM!",
  message: "The number is too large",
});

/** The words a chart says for a cell without a result (DG-559's, where it had them). */
function wordsOf(error) {
  if (error.error === "#DIV/0!") return "Division by 0";
  if (error.error === "#NUM!" && error.message === TOO_LARGE.message)
    return "Too large";
  return error.message;
}

/** A result as a cell of a number column: a number, null, or the error it is. */
function resultCell(value) {
  if (typeof value === "number")
    return Number.isFinite(value)
      ? Number(value.toPrecision(15)) + 0
      : TOO_LARGE;
  if (value === null || value === undefined || value === "") return null;
  if (isFormulaError(value)) return value;
  return NOT_A_NUMBER;
}

/** A stored cell as the language reads it: a date column's day as its serial number. */
function inputCell(value, type) {
  if (value === undefined || value === null) return null;
  if (type === "date" && typeof value === "string") {
    const serial = dateToSerial(value);
    return Number.isNaN(serial) ? value : serial;
  }
  return value;
}

const cellOf = (value) => (value === undefined ? null : value);

/** DG-559's two cell errors as the language's codes, so IFERROR and ISERROR see their kind. */
const OLD_ERROR_CODES = Object.freeze({
  "Division by 0": "#DIV/0!",
  "Too large": "#NUM!",
});

/**
 * A formula of numbers alone (`1/0`) that DG-559 reads as well: an old formula reading it drew it
 * the old way. Both languages agree on the value of a constant (it reads no column, so no row
 * or neighbour changes it); only a cell that is an error differs, and an old formula reading
 * that cell must draw DG-559's error, so it is worked out by DG-559.
 */
function oldReadsAlike(formula) {
  const read = reading(formula);
  if (!read.ast || read.legacy || readsOf(read.ast).length > 0) return false;
  return (
    dg559.formulaProblems([{ key: "\u0001probe", type: "number", formula }])
      .length === 0
  );
}

/**
 * The whole table: `rows` as stored (one cell per column without a formula) with the computed
 * cells in their places, and `errors: [{ row, column, message }]` for the cells that have no
 * result. Expects formulas `formulaProblems` accepts. Without a formula the rows are returned as
 * they are.
 */
export function computeRows(columns, rows) {
  if (!columns.some(isComputed)) return { rows, errors: [] };
  const count = rows.length;
  /** Each column's values as the language reads them; computed ones once worked out. */
  const values = Object.create(null);
  const stored = new Map();
  const formulas = new Map();
  let typed = 0;
  for (const column of columns)
    if (isComputed(column)) formulas.set(column.key, column.formula);
    else {
      const at = typed++;
      const cells = rows.map((row) => cellOf(row[at]));
      stored.set(column.key, cells);
      values[column.key] = cells.map((cell) => inputCell(cell, column.type));
    }
  const busy = new Set();
  const work = (key) => {
    if (key in values || !formulas.has(key) || busy.has(key)) return;
    busy.add(key);
    const read = reading(formulas.get(key));
    if (read.legacy) values[key] = oldValues(key);
    else if (read.ast) {
      for (const { key: used } of readsOf(read.ast)) work(used);
      values[key] =
        count === 0
          ? []
          : evaluateColumn(read.ast, values, count, { kind: "chart" }).map(
              resultCell,
            );
    } else values[key] = rows.map(() => null);
    busy.delete(key);
  };
  /**
   * A DG-559 formula not converted yet, worked out by DG-559 itself: its values, empty cells and
   * errors (with their words) are the ones it drew. The old formulas it reads are worked out with
   * it, and so is a formula of numbers alone both languages read (`1/0`), as DG-559 drew it; a
   * column of the language it reads comes in as its values, an error as an empty cell. One pass
   * gives every old column of the closure its values.
   */
  const oldValues = (key) => {
    const old = new Set();
    const language = new Set();
    const open = [key];
    while (open.length > 0) {
      const at = open.pop();
      if (old.has(at)) continue;
      old.add(at);
      for (const { key: used } of readsOf(reading(formulas.get(at)).ast)) {
        if (!formulas.has(used)) continue;
        const formula = formulas.get(used);
        if (reading(formula).legacy || oldReadsAlike(formula)) open.push(used);
        else language.add(used);
      }
    }
    for (const used of language) work(used);
    const table = columns.flatMap((column) => {
      if (!isComputed(column)) return [column];
      if (old.has(column.key)) return [column];
      if (!language.has(column.key)) return [];
      const { formula: _drop, ...plain } = column;
      return [plain];
    });
    const cells = (column) =>
      stored.get(column.key) ??
      (values[column.key] ?? []).map((value) =>
        isFormulaError(value) ? null : value,
      );
    const plain = table.filter((column) => !dg559.isComputed(column));
    const worked = dg559.computeRows(
      table,
      rows.map((_, row) => plain.map((column) => cells(column)[row])),
    );
    for (const [at, column] of table.entries()) {
      if (!old.has(column.key) || column.key === key) continue;
      if (!(column.key in values)) values[column.key] = resultOf(at);
    }
    return resultOf(table.findIndex((column) => column.key === key));

    function resultOf(at) {
      const result = worked.rows.map((row) => cellOf(row[at]));
      for (const error of worked.errors)
        if (error.column === at)
          result[error.row] = {
            error: OLD_ERROR_CODES[error.message] ?? "#VALUE!",
            message: error.message,
          };
      return result;
    }
  };
  // The old formulas no other old formula reads first: one DG-559 pass over each one's closure
  // gives the whole chain its values, so a chain is worked out once, not once per column.
  const readByOld = new Set();
  for (const formula of formulas.values()) {
    const read = reading(formula);
    if (read.legacy)
      for (const { key: used } of readsOf(read.ast)) readByOld.add(used);
  }
  const top = (key) =>
    reading(formulas.get(key)).legacy && !readByOld.has(key) ? 0 : 1;
  for (const key of [...formulas.keys()].sort((a, b) => top(a) - top(b)))
    work(key);
  const errors = [];
  const filled = rows.map((_, row) =>
    columns.map((column, at) => {
      if (!isComputed(column)) return stored.get(column.key)[row];
      const value = values[column.key][row];
      if (!isFormulaError(value)) return value;
      errors.push({ row, column: at, message: wordsOf(value) });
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

/** The columns a formula reads: `[{ key, number }]`, `number` false for one it does not calculate with. */
export function formulaReads(formula) {
  const read = reading(String(formula ?? ""));
  return read.ast ? readsOf(read.ast) : [];
}

/** The functions that read a column of other rows: those the language gives a `column` to read. */
const ACROSS_ROWS = new Set(
  CHART_FORMULA_FUNCTIONS.filter((fn) =>
    fn.params.some((param) => param.kind === "column"),
  ).map((fn) => fn.name),
);

/** Whether a result of the formula can change when another row goes (a total, the row before). */
export function readsAcrossRows(formula) {
  const walk = (node) =>
    isRecord(node) &&
    ((node.type === "call" && ACROSS_ROWS.has(node.name)) ||
      [node.operand, node.left, node.right, ...(node.args ?? [])].some(walk));
  return walk(reading(String(formula ?? "")).ast);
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

/**
 * The formula a chart shows for a stored one: the text itself in the language, or, for a DG-559
 * formula not converted yet, its conversion wrapped for empty cells (what the conversion stores;
 * until then DG-559 itself works out the values). Null when it cannot be read.
 */
export function drawnFormula(formula) {
  const read = reading(String(formula ?? ""));
  return read.ast ? read.formula : null;
}

/**
 * The text to store for a formula: a DG-559 formula becomes the form the chart draws for it
 * (`drawnFormula`), so converting it changes no cell; a formula of the language stays as it is.
 * Null when it cannot be read. The conversion of stored charts (DG-596 M4) writes this.
 */
export const storedFormulaFor = drawnFormula;

/**
 * DG-596 (M7): the conversion of a formula written in the DG-559 language, as a new formula is
 * refused: the language does not read it and the DG-559 checker does. Null for a formula the
 * language reads and for one neither language reads.
 */
function oldLanguageConversion(formula) {
  if (typeof formula !== "string") return null;
  const text = formula;
  if (text.trim() === "" || text.length > CHART_LIMITS.formula) return null;
  const parsed = parse(text);
  const own =
    parsed.ast === null
      ? parsed.diagnostics
      : check(parsed.ast, { kind: "chart", names: [] }).filter(
          (item) => !OF_NAMES.has(item.code),
        );
  if (errorsOf(own).length === 0 || oldProblem(text) !== null) return null;
  return convertChartFormula(text).formula;
}

/** True for a formula written in the DG-559 language (the language does not read it). */
export const isOldFormula = (formula) =>
  oldLanguageConversion(formula) !== null;

/**
 * The formula in the language (`convertChartFormula`'s text, not wrapped for empty cells) to
 * suggest instead of a DG-559 formula being written now. Null for a formula the language reads,
 * one neither language reads and, given the chart's `columns`, one whose conversion the language
 * would refuse against them (`foo - 1` where `foo` is no column converts to `{foo} - 1`, which
 * no column answers): that call meets the language's ordinary refusal instead. Given also the
 * `index` of the column the formula is for, the conversion must pass that column's own rules as
 * well (`formulaProblems`: no text column in arithmetic, not its own result). Stored old
 * formulas still draw (`drawnFormula`); this is only for one being written now.
 */
export function oldFormulaSuggestion(formula, columns, index) {
  const converted = oldLanguageConversion(formula);
  if (converted === null || columns === undefined) return converted;
  const parsed = parse(converted);
  if (parsed.ast === null || parsed.diagnostics.length > 0) return null;
  const names = namesOf(columns);
  if (errorsOf(check(parsed.ast, { kind: "chart", names })).length > 0)
    return null;
  if (index === undefined || columns[index] === undefined) return converted;
  const tried = columns.with(index, {
    ...columns[index],
    type: "number",
    formula: converted,
  });
  return formulaProblems(tried).some((problem) => problem.index === index)
    ? null
    : converted;
}

// ── The names an author sees ───────────────────────────────────────────────

/** The names a chart's formula may use: its columns, labels shown and keys stored. */
export const formulaNames = (columns) => namesOf(columns);

/**
 * DG-559's way to type a column's name (`Revenue`, `[Net cost]`), kept for formulas of that
 * language; the language writes `{Net cost}`.
 */
export const formulaName = dg559.formulaName;

/**
 * The stored formula with the columns' labels for their keys, as the editor shows it:
 * `{Revenue} - {Net cost}`. A DG-559 formula is shown as that language wrote it.
 */
export function formulaWithLabels(columns, formula) {
  const read = reading(String(formula ?? ""));
  if (read.legacy) return dg559.formulaWithLabels(columns, formula);
  return showFormula(String(formula ?? ""), namesOf(columns));
}

/** Why a stored formula is too long, in words; null when it fits. */
function tooLong(formula) {
  return formula.length > CHART_LIMITS.formula
    ? `The formula has ${formula.length.toLocaleString("en-US")} characters; the limit is ${CHART_LIMITS.formula.toLocaleString("en-US")}.`
    : null;
}

/**
 * The formula an author typed with labels (or keys) in braces, as it is stored: `{ formula }`, or
 * `{ problem }` when a name means no column or the stored text is over the length limit. A
 * formula typed in the DG-559 way (`Revenue - [Net cost]`) is stored as `storedFormulaFor` writes
 * it, the form the chart draws for it, so typed and stored old text give the same cells:
 * `IF(OR({revenue} = "", {cost} = ""), "", {revenue} - {cost})`.
 */
export function formulaWithKeys(columns, text) {
  const typed = String(text ?? "").trim();
  if (typed === "") return { formula: "", problem: null };
  const names = namesOf(columns);
  const stored = readFormula(typed, names);
  const parsed = parse(stored);
  const fits = (formula) => {
    const problem = tooLong(formula);
    return problem ? { formula: null, problem } : { formula, problem: null };
  };
  if (parsed.ast !== null && parsed.diagnostics.length === 0) {
    const unknown = errorsOf(check(parsed.ast, { kind: "chart", names })).find(
      (item) => item.code === "unknown-reference",
    );
    if (!unknown) return fits(stored);
    const name = stored.slice(unknown.from, unknown.to).replace(/^\{|\}$/g, "");
    return { formula: null, problem: `There is no column “${name.trim()}”.` };
  }
  if (!typed.includes("{")) {
    const old = dg559.formulaWithKeys(columns, typed);
    if (old.problem) return old;
    const converted = storedFormulaFor(old.formula);
    if (converted !== null && converted !== old.formula) return fits(converted);
  }
  return fits(stored);
}
