/**
 * DG-583: formula columns in tables, on the Atlas formula language (DG-596). Pure and React free;
 * nothing here throws on user input. Shared by the table validator (table-source.mjs, every save)
 * and the rows API (server/managed/table-row-services.mjs, every read), so the browser and the
 * server check and work out a table's formulas with the same code.
 *
 * - `tableFormulaChecks(columns)` checks every formula column in the table's context: DG-596's
 *   checker with the table place (`RUNNING`, `PREVIOUS` and `FIRSTVALUE` are `order-function`,
 *   decision 35; `ALLROWS` is allowed), the table's columns as names (stored with keys), and
 *   circles through other formula columns of the table (`circle`).
 * - `tableFormulaKinds(columns)` derives each formula column's kind (number, text, date, yes or
 *   no, list) from its formula and the kinds of the columns it reads, never from its results.
 * - `evaluateTableFormulas(...)` works out the formula columns for exactly the rows given, with
 *   DG-596's `evaluateColumn`; a formula reading a column the reader may not open answers
 *   `hidden-source`, never a value (contract, "Lookups never widen").
 *
 * A formula is stored with keys (`{days} * {rate}`); labels are the editor's and MCP's to read
 * and write (DG-596 `readFormula`, `showFormula`).
 */
import { check } from "./formula/check.mjs";
import { evaluateColumn } from "./formula/evaluate.mjs";
import { functionByName } from "./formula/functions.mjs";
import { parse } from "./formula/parse.mjs";
import { dateToSerial, serialToIso } from "./formula/values.mjs";
import { FORMULA_KINDS } from "./table-schema.mjs";

export { FORMULA_KINDS };

/**
 * The answer of a formula cell whose formula reads a column the reader may not open: never a
 * value, never worked out. Its code is the contract's (section 5, "Lookups never widen"), not
 * one of DG-596's `#` codes, so no other formula takes it for a value of its own.
 */
export const HIDDEN_SOURCE = Object.freeze({
  error: "hidden-source",
  message: "This comes from a table you cannot open.",
});

/** A formula column in a circle: its cells are this error (the save refuses it first). */
const IN_A_CIRCLE = Object.freeze({
  error: "#REF!",
  message: "This calculation uses itself",
});

/**
 * Rows a formula with `ALLROWS` is worked out over in JavaScript, once per read. Beyond it, its
 * cells answer `TOO_MANY_ROWS` until the database works it out (DG-583, the SQL translation).
 */
export const ALLROWS_ROWS_MAX = 100_000;
export const TOO_MANY_ROWS = Object.freeze({
  error: "#CALC!",
  message: "This table has too many rows to work out ALLROWS here",
});

const ARITHMETIC = new Set(["*", "/", "^"]);
const COMPARISON = new Set(["=", "<>", "<", ">", "<=", ">="]);
/** The kind of a text literal `""`: empty, which takes the kind of the other branches. */
const EMPTY = "empty";

const isMap = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const formulaColumns = (columns) =>
  (Array.isArray(columns) ? columns : []).filter(
    (c) => isMap(c) && c.type === "formula" && typeof c.formula === "string",
  );

/** The keys a parsed formula names, in order, each once. */
export function formulaReads(ast) {
  const out = new Set();
  const walk = (node) => {
    if (!isMap(node)) return;
    if (node.type === "ref") out.add(node.key);
    else if (node.type === "call") node.args.forEach(walk);
    else if (node.type === "binary") {
      walk(node.left);
      walk(node.right);
    } else if (node.type === "unary" || node.type === "percent")
      walk(node.operand);
  };
  walk(ast);
  return [...out];
}

/** Whether a parsed formula calls ALLROWS. */
function callsAllRows(ast) {
  let found = false;
  const walk = (node) => {
    if (found || !isMap(node)) return;
    if (node.type === "call") {
      if (node.name === "ALLROWS") found = true;
      else node.args.forEach(walk);
    } else if (node.type === "binary") {
      walk(node.left);
      walk(node.right);
    } else if (node.type === "unary" || node.type === "percent")
      walk(node.operand);
  };
  walk(ast);
  return found;
}

/** The keys a stored formula names itself, other formula columns too; none where it does not parse. */
export const directReads = (formula) => formulaReads(parse(formula).ast);

/** What a formula may do with every row of a table and still hold no row's own value. */
const OVER_ALL_ROWS = new Set(["SUM", "AVERAGE", "COUNT"]);
/** Functions beside ALLROWS that read other rows of their own. Tables refuse them when saved. */
const OTHER_ROWS = new Set(["RUNNING", "PREVIOUS", "FIRSTVALUE"]);

/**
 * DG-593: whether a stored formula may hold the value of a single other row, which then stays in
 * a fixed copy when that row is deleted. It may unless every ALLROWS in it is the direct argument
 * of SUM, AVERAGE or COUNT. Read from the formula alone, never from values; a column it reads is
 * asked for itself. One that does not parse works nothing out.
 */
export function takesSingleValues(formula) {
  const walk = (node, within) => {
    if (!isMap(node)) return false;
    if (node.type === "call")
      return (
        OTHER_ROWS.has(node.name) ||
        (node.name === "ALLROWS" && !OVER_ALL_ROWS.has(within)) ||
        node.args.some((arg) => walk(arg, node.name))
      );
    if (node.type === "binary")
      return walk(node.left, null) || walk(node.right, null);
    if (node.type === "unary" || node.type === "percent")
      return walk(node.operand, null);
    return false;
  };
  return walk(parse(formula).ast, null);
}

/** Parsed once per columns array (a stored definition's columns are frozen and cached). */
const parsedCache = new WeakMap();
function parsedOf(columns) {
  const cached = Array.isArray(columns) ? parsedCache.get(columns) : null;
  if (cached) return cached;
  const map = new Map();
  for (const c of formulaColumns(columns)) {
    const { ast, diagnostics } = parse(c.formula);
    map.set(c.key, { column: c, ast, parseDiagnostics: diagnostics });
  }
  if (Array.isArray(columns)) parsedCache.set(columns, map);
  return map;
}

/**
 * The kind a formula reads from a column that is not a formula. A lookup's own kind is its
 * linked column's, which the definition does not hold: a list when its link holds several rows,
 * else `lookupKind(column)` when given, else text. A rollup's is `lookupKind(column)` too (the
 * largest of a date column is a date), else a number.
 */
function inputKind(column, byKey, lookupKind) {
  switch (column.type) {
    case "number":
      return "number";
    case "rollup": {
      // The largest or smallest of a date column is a date; the rest are numbers.
      const kind = lookupKind?.(column);
      return FORMULA_KINDS.includes(kind) ? kind : "number";
    }
    case "date":
      return "date";
    case "check":
      return "boolean";
    case "link":
      return column.many === true ? "list" : "text";
    case "lookup": {
      const via = byKey.get(column.via);
      if (via?.many === true) return "list";
      const kind = lookupKind?.(column);
      return FORMULA_KINDS.includes(kind) ? kind : "text";
    }
    default:
      return "text";
  }
}

/** One kind for the branches of a choice: empty takes the others' kind; mixed is text. */
function unify(kinds) {
  const filled = [...new Set(kinds.filter((k) => k !== EMPTY))];
  if (filled.length === 0) return kinds.length ? EMPTY : "text";
  if (filled.length === 1) return filled[0];
  return "text";
}

/** The kind of a parsed formula; `kindOfKey(key)` answers a name's kind. */
function kindOfNode(node, kindOfKey) {
  if (!isMap(node)) return "text";
  switch (node.type) {
    case "number":
      return "number";
    case "text":
      return node.value === "" ? EMPTY : "text";
    case "boolean":
      return "boolean";
    case "ref":
      return kindOfKey(node.key);
    case "unary":
    case "percent":
      return "number";
    case "binary": {
      if (node.op === "&") return "text";
      if (COMPARISON.has(node.op)) return "boolean";
      if (ARITHMETIC.has(node.op)) return "number";
      const left = kindOfNode(node.left, kindOfKey);
      const right = kindOfNode(node.right, kindOfKey);
      // A date and a number of days is a date; two dates apart are a number of days.
      if (node.op === "+")
        return (left === "date") !== (right === "date") ? "date" : "number";
      if (node.op === "-")
        return left === "date" && right !== "date" ? "date" : "number";
      return "number";
    }
    case "call": {
      const fn = functionByName(node.name);
      if (!fn) return "text";
      if (fn.returns !== "any")
        return FORMULA_KINDS.includes(fn.returns) ? fn.returns : "text";
      const at = (indexes) =>
        unify(
          indexes
            .filter((i) => i < node.args.length)
            .map((i) => kindOfNode(node.args[i], kindOfKey)),
        );
      const n = node.args.length;
      switch (node.name) {
        case "IF":
          // IF without a value for false answers FALSE when the condition is not met.
          return n < 3
            ? unify([kindOfNode(node.args[1], kindOfKey), "boolean"])
            : at([1, 2]);
        case "IFS":
          return at(Array.from({ length: n >> 1 }, (_, i) => i * 2 + 1));
        case "SWITCH": {
          const results = [];
          for (let i = 2; i < n; i += 2) results.push(i);
          if ((n - 1) % 2 === 1) results.push(n - 1);
          return at(results);
        }
        case "IFERROR":
        case "IFNA":
          return at([0, 1]);
        default:
          return at(node.args.map((_, i) => i));
      }
    }
    default:
      return "text";
  }
}

/**
 * Each formula column's kind, `{ [key]: "number"|"text"|"date"|"boolean"|"list" }`, derived from
 * its formula and the kinds of the columns it reads (a formula column it reads, its own derived
 * kind). A column in a circle, or a formula that does not parse, is text.
 * @param {object[]} columns  the table's columns
 * @param {{ lookupKind?: (column: object) => string|undefined }} [options]
 */
export function tableFormulaKinds(columns, options = {}) {
  const byKey = new Map(
    (Array.isArray(columns) ? columns : [])
      .filter(isMap)
      .map((c) => [c.key, c]),
  );
  const parsed = parsedOf(columns);
  const kinds = new Map();
  const busy = new Set();
  const kindOfKey = (key) => {
    const column = byKey.get(key);
    if (!column) return "text";
    if (column.type !== "formula")
      return inputKind(column, byKey, options.lookupKind);
    if (kinds.has(key)) return kinds.get(key);
    if (busy.has(key)) return "text";
    busy.add(key);
    const ast = parsed.get(key)?.ast;
    const kind = ast ? kindOfNode(ast, kindOfKey) : "text";
    busy.delete(key);
    const settled = kind === EMPTY ? "text" : kind;
    kinds.set(key, settled);
    return settled;
  };
  const out = {};
  for (const key of parsed.keys()) out[key] = kindOfKey(key);
  return out;
}

/**
 * What one entry of a list formula is ("number", "date", "boolean" or "text"), for sorting and
 * filtering by it: the kind its list columns hold. Lists of different kinds mix as text.
 * @param {object[]} columns
 * @param {string} key  a formula column of kind "list"
 * @param {(key: string) => string|undefined} entryKind  the kind of one entry of a list column that
 *   is not a formula, undefined for a column holding one value
 */
export function tableFormulaEntryKind(columns, key, entryKind) {
  const parsed = parsedOf(columns);
  const busy = new Set();
  const kindOfKey = (name) => {
    if (!parsed.has(name)) {
      const kind = entryKind(name);
      return kind ? `list ${kind}` : "text";
    }
    if (busy.has(name)) return "text";
    busy.add(name);
    const ast = parsed.get(name).ast;
    const kind = ast ? kindOfNode(ast, kindOfKey) : "text";
    busy.delete(name);
    return kind;
  };
  const kind = kindOfKey(key);
  return kind.startsWith("list ") ? kind.slice(5) : "text";
}

/**
 * DG-585 (column card): the names a formula of this table may read, `{key, label, type}` for each
 * column, as the checker reads them; the card's formula field offers them.
 * @param {object[]} columns
 * @param {{ lookupKind?: (column: object) => string|undefined }} [options]
 */
export function tableFormulaNames(columns, options = {}) {
  return namesOf(columns, options);
}

/** The names a formula of this table may read: every column, with the kind it gives. */
function namesOf(columns, options = {}) {
  const list = (Array.isArray(columns) ? columns : []).filter(
    (c) => isMap(c) && typeof c.key === "string",
  );
  const byKey = new Map(list.map((c) => [c.key, c]));
  const kinds = tableFormulaKinds(columns, options);
  return list.map((c) => ({
    key: c.key,
    label: typeof c.label === "string" ? c.label : c.key,
    type:
      c.type === "formula"
        ? (kinds[c.key] ?? "text")
        : inputKind(c, byKey, options.lookupKind),
  }));
}

/**
 * The problems of every formula column of a table, in DG-596's words and codes (`bad-formula`,
 * `unknown-function`, `not-available`, `unknown-reference`, `order-function`, `circle`,
 * `wrong-arguments`), each with its place in the formula and a fix where one is known.
 * `{ [key]: Diagnostic[] }`, every formula column present (an empty list when it is sound).
 * @param {object[]} columns
 * @param {{ lookupKind?: (column: object) => string|undefined }} [options]
 */
export function tableFormulaChecks(columns, options = {}) {
  const parsed = parsedOf(columns);
  const names = namesOf(columns, options);
  const dependsOn = (key) => {
    const ast = parsed.get(key)?.ast;
    return ast ? formulaReads(ast) : [];
  };
  const out = {};
  for (const [key, { ast, parseDiagnostics }] of parsed) {
    out[key] = [
      ...parseDiagnostics,
      ...check(ast, {
        kind: "table",
        names,
        self: key,
        dependsOn,
        match: "key",
      }),
    ];
  }
  return out;
}

/**
 * A stored cell as a formula value: a date as its serial day (so `{due} < TODAY() + 7` compares
 * days), a yes or no as a boolean, a value kept as typed (`{ v, bad: true }`) as it was typed (a
 * text that reads as a number still counts as one, as Excel does), an empty cell null.
 */
export function cellValue(column, stored) {
  if (stored === undefined || stored === null) return null;
  if (isMap(stored)) {
    if (stored.bad === true && "v" in stored) return stored.v ?? null;
    return null;
  }
  if (column?.type === "date" && typeof stored === "string") {
    const serial = dateToSerial(stored);
    return Number.isFinite(serial) ? serial : stored;
  }
  if (["string", "number", "boolean"].includes(typeof stored)) return stored;
  return null;
}

/** A worked-out value as the rows API answers it: a date kind's serial as `YYYY-MM-DD`. */
function shown(value, kind) {
  if (kind === "date" && typeof value === "number") {
    const iso = serialToIso(value);
    return iso || { error: "#NUM!", message: "Not a date" };
  }
  return value;
}

/**
 * What working out a table's formulas needs: each formula column's reads (its own and through
 * other formula columns), whether it calls ALLROWS (directly or through another formula column)
 * and so needs every row of the table, and the order to work them out in.
 * @param {object[]} columns
 * @returns {{ order: string[], circle: Set<string>, reads: Map<string, Set<string>>,
 *   wholeTable: Set<string> }}
 *   `reads` holds, per formula column, every column that is not a formula it depends on.
 */
export function tableFormulaPlan(columns) {
  const parsed = parsedOf(columns);
  const order = [];
  const circle = new Set();
  const reads = new Map();
  const wholeTable = new Set();
  const state = new Map();
  const visit = (key) => {
    if (state.get(key) === "done") return true;
    if (state.get(key) === "busy") return false;
    state.set(key, "busy");
    const entry = parsed.get(key);
    const own = entry?.ast ? formulaReads(entry.ast) : [];
    const sources = new Set();
    let sound = true;
    let whole = entry?.ast ? callsAllRows(entry.ast) : false;
    for (const read of own) {
      if (parsed.has(read)) {
        if (!visit(read) || circle.has(read)) sound = false;
        for (const s of reads.get(read) ?? []) sources.add(s);
        if (wholeTable.has(read)) whole = true;
      } else sources.add(read);
    }
    state.set(key, "done");
    if (!sound) circle.add(key);
    reads.set(key, sources);
    if (whole) wholeTable.add(key);
    order.push(key);
    return sound;
  };
  for (const key of parsed.keys()) if (!visit(key)) circle.add(key);
  return { order, circle, reads, wholeTable };
}

/**
 * The formula columns' values for exactly the rows given. Never throws.
 * @param {{
 *   columns: object[],
 *   rows: { cells?: Record<string, unknown> }[],
 *   inputs?: Record<string, unknown[]>,
 *   hidden?: Iterable<string>,
 *   only?: Iterable<string>,
 *   today?: number,
 *   lookupKind?: (column: object) => string|undefined,
 * }} args
 *   `columns`: the table's columns. `rows`: the stored cells of each row. `inputs`: values of
 *   columns the store does not hold in `cells` (a link's linked rows, a lookup's values), one
 *   per row, a list where a cell holds several. `hidden`: the keys of columns this reader may
 *   not open (a link or lookup into a table they cannot read): every formula reading one,
 *   directly or through another formula, answers `HIDDEN_SOURCE` and is never worked out.
 *   `only`: the formula columns wanted (default all); the ones they read are worked out too.
 *   `today`: the serial of today, fixed for the whole read. `lookupKind`: a lookup's or
 *   rollup's kind, as `tableFormulaKinds` takes it.
 * @returns {Record<string, unknown>[]}  per row, `{ [formulaKey]: value }`; an empty answer
 *   (null or "") is left out, as an empty stored cell is.
 */
export function evaluateTableFormulas({
  columns,
  rows,
  inputs = {},
  hidden = [],
  only = null,
  today,
  lookupKind,
}) {
  const n = Array.isArray(rows) ? rows.length : 0;
  const out = Array.from({ length: n }, () => ({}));
  if (n === 0) return out;
  try {
    const parsed = parsedOf(columns);
    const plan = tableFormulaPlan(columns);
    const kinds = tableFormulaKinds(columns, { lookupKind });
    const byKey = new Map(
      (Array.isArray(columns) ? columns : [])
        .filter(isMap)
        .map((c) => [c.key, c]),
    );
    const closed = new Set(hidden);
    const wanted = only ? new Set(only) : new Set(plan.order);
    // The formula columns the wanted ones read, through other formula columns.
    const needed = new Set();
    const need = (key) => {
      if (needed.has(key) || !parsed.has(key)) return;
      needed.add(key);
      for (const read of formulaReads(parsed.get(key).ast ?? null)) need(read);
    };
    wanted.forEach(need);
    const plain = new Map();
    const valuesOf = (key) => {
      if (plain.has(key)) return plain.get(key);
      let values;
      if (Object.hasOwn(inputs, key) && Array.isArray(inputs[key]))
        values = inputs[key];
      else if (byKey.has(key))
        values = rows.map((row) =>
          cellValue(byKey.get(key), row?.cells?.[key]),
        );
      else values = undefined;
      plain.set(key, values);
      return values;
    };
    const worked = new Map();
    for (const key of plan.order) {
      if (!needed.has(key)) continue;
      const { ast } = parsed.get(key);
      let values;
      if ([...(plan.reads.get(key) ?? [])].some((read) => closed.has(read)))
        values = new Array(n).fill(HIDDEN_SOURCE);
      else if (plan.circle.has(key)) values = new Array(n).fill(IN_A_CIRCLE);
      else {
        const given = {};
        for (const read of formulaReads(ast)) {
          const v = parsed.has(read) ? worked.get(read) : valuesOf(read);
          if (v) given[read] = v;
        }
        // A list-kind column answers its list (a lookup through a link with several rows). One
        // that works over the whole table (ALLROWS) stays #VALUE!: a list of every row in every row.
        values = evaluateColumn(ast, given, n, {
          kind: "table",
          today,
          lists: kinds[key] === "list" && !plan.wholeTable.has(key),
        });
      }
      worked.set(key, values);
      if (!wanted.has(key)) continue;
      for (let row = 0; row < n; row += 1) {
        const value = values[row];
        // An empty answer (no value, or the empty text) is left out, as an empty stored cell is.
        if (value === null || value === undefined || value === "") continue;
        out[row][key] = shown(value, kinds[key]);
      }
    }
  } catch {
    // Never throws: a read answers the rows without values it could not work out.
  }
  return out;
}
