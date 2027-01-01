/**
 * DG-593: what of a person's internal id a table column can show. Pure and React free.
 *
 * A person cell stores the person's id, and a formula works with it as text (letting formulas see
 * the name is DG-674). A copy that is published must show neither an id nor anything made from
 * one. This is decided here from the columns' definitions, never from the values:
 *
 * - "none": nothing of an id reaches the column's values.
 * - "person": where one does, it is a person's whole id, unchanged. A copy shows the name. Another
 *   cell of the column may hold something else: `IF(ISBLANK({owner}), "Open", {owner})`.
 * - "derived": something cut, changed, joined or worked out from an id, or a question that is
 *   misleading because it is asked of the id where people see a name (`{owner} = "Anna"`). A copy
 *   leaves the column empty. So does whatever cannot be told: an unknown table, column or
 *   function, a circle, a formula that does not parse, a chain past `COLUMNS_MAX`.
 *
 * Only what can reach a value counts: a condition that asks whether a person is empty, or whether
 * two people are the same, says nothing about an id; its branches count. What a function or an
 * operator does with a person is decided in one place, `FUNCTION_ROLES` and `OPERATOR_ROLES`.
 *
 * The walk uses its own stacks, never recursion, and visits a column once, so a circle ends and a
 * long chain or a long sum does not overflow.
 */
import { parse } from "./formula/parse.mjs";

/** Columns one answer may read, far past what the limits of a table let be saved. */
export const COLUMNS_MAX = 20_000;

/**
 * What a function does with a person's id, by role:
 *
 * - `branches`, `cases`, `switch`: IF, IFS and SWITCH: the answers count, the questions must be sound.
 * - `either`: any argument is answered unchanged.
 * - `row`: the first argument is answered unchanged, the second only groups the rows.
 * - `asks`: whether there is a value, or how many or how long; nothing of the id itself.
 * - `same`: whether two values are equal.
 * - `match`: a range asked for a value, then the numbers to add up.
 * - `changes`: works with the text or the number of what it is given.
 */
export const FUNCTION_ROLES = Object.freeze({
  IF: "branches",
  IFS: "cases",
  SWITCH: "switch",
  IFERROR: "either",
  IFNA: "either",
  AND: "changes",
  OR: "changes",
  NOT: "changes",
  XOR: "changes",
  ISBLANK: "asks",
  ISNUMBER: "asks",
  ISTEXT: "asks",
  ISERROR: "asks",
  SUM: "changes",
  AVERAGE: "changes",
  MIN: "changes",
  MAX: "changes",
  COUNT: "asks",
  COUNTA: "asks",
  COUNTBLANK: "asks",
  MEDIAN: "changes",
  PRODUCT: "changes",
  SUMIF: "match",
  COUNTIF: "match",
  AVERAGEIF: "match",
  ROUND: "changes",
  ROUNDUP: "changes",
  ROUNDDOWN: "changes",
  INT: "changes",
  ABS: "changes",
  MOD: "changes",
  POWER: "changes",
  SQRT: "changes",
  CEILING: "changes",
  FLOOR: "changes",
  CONCAT: "changes",
  TEXTJOIN: "changes",
  LEFT: "changes",
  RIGHT: "changes",
  MID: "changes",
  LEN: "asks",
  UPPER: "changes",
  LOWER: "changes",
  PROPER: "changes",
  TRIM: "changes",
  SUBSTITUTE: "changes",
  REPLACE: "changes",
  FIND: "changes",
  SEARCH: "changes",
  TEXT: "changes",
  VALUE: "changes",
  REPT: "changes",
  EXACT: "same",
  TODAY: "changes",
  DATE: "changes",
  YEAR: "changes",
  MONTH: "changes",
  DAY: "changes",
  WEEKDAY: "changes",
  WEEKNUM: "changes",
  DAYS: "changes",
  DATEDIF: "changes",
  EDATE: "changes",
  EOMONTH: "changes",
  WORKDAY: "changes",
  NETWORKDAYS: "changes",
  ALLROWS: "row",
  RUNNING: "changes",
  PREVIOUS: "row",
  FIRSTVALUE: "row",
});

/** The same for the operators between two values; `%` and a sign change what they stand at. */
export const OPERATOR_ROLES = Object.freeze({
  "+": "changes",
  "-": "changes",
  "*": "changes",
  "/": "changes",
  "^": "changes",
  "&": "changes",
  "=": "same",
  "<>": "same",
  "<": "changes",
  ">": "changes",
  "<=": "changes",
  ">=": "changes",
});

/** What a roll-up answers of the column it reads. */
const AGGREGATE_ROLES = Object.freeze({
  count: "asks",
  sum: "changes",
  average: "changes",
  largest: "changes",
  smallest: "changes",
  first: "either",
  list: "either",
});

/*
 * What one value of a formula, or one column, can be. `other`: it can also be something that is
 * no person. `cell`: it is a person cell as stored (or looked up), so a saved filter value it is
 * compared with is a person too.
 */
const value = (origin, other = false, cell = false) =>
  Object.freeze({ origin, other, cell });
const NOTHING = value("none");
const OTHER = value("none", true);
const PERSON = value("person", false, true);
const DERIVED = value("derived", true);

const isMap = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (map, name) => (Object.hasOwn(map, name) ? map[name] : undefined);
const has = (values, origin) => values.some((v) => v.origin === origin);

/** One of these values, unchanged. */
function oneOf(values) {
  if (has(values, "derived")) return DERIVED;
  return value(
    has(values, "person") ? "person" : "none",
    values.some((v) => v.other),
  );
}

/** Two values asked to be equal: two people, or whether one is empty, is all a person can be asked. */
function same(left, right) {
  const both = [left, right];
  if (has(both, "derived")) return DERIVED;
  return has(both, "person") && both.some((v) => v.other) ? DERIVED : OTHER;
}

/** What `role` answers of `args`. */
function answer(role, args) {
  // A derived argument stays one, also where only its being there is asked.
  if (has(args, "derived")) return DERIVED;
  switch (role) {
    case "asks":
      return OTHER;
    case "changes":
      return has(args, "person") ? DERIVED : OTHER;
    case "either":
      return oneOf(args);
    case "same":
      return args.length === 2 ? same(args[0], args[1]) : DERIVED;
    case "row":
      return args.length ? value(args[0].origin, args[0].other) : DERIVED;
    case "match": {
      if (args.length < 2) return DERIVED;
      const asked = same(args[0], args[1]);
      return args[2]?.origin === "person" ? DERIVED : asked;
    }
    case "branches":
      if (args.length < 2 || args[0].origin === "person") return DERIVED;
      // Without a value for false the answer is FALSE.
      return oneOf(args.length > 2 ? args.slice(1, 3) : [args[1], OTHER]);
    case "cases": {
      const questions = args.filter((_, i) => i % 2 === 0);
      if (has(questions, "person")) return DERIVED;
      return oneOf(args.filter((_, i) => i % 2 === 1));
    }
    case "switch": {
      const results = [];
      let i = 1;
      for (; i + 1 < args.length; i += 2) {
        if (same(args[0], args[i]).origin === "derived") return DERIVED;
        results.push(args[i + 1]);
      }
      if (i < args.length) results.push(args[i]);
      return oneOf(results);
    }
    default:
      return DERIVED;
  }
}

/** The parts of a parsed formula, each before the parts it is made of. */
function partsOf(ast) {
  const parts = [ast];
  for (let i = 0; i < parts.length; i += 1) {
    const node = parts[i];
    if (node?.type === "call") parts.push(...node.args);
    else if (node?.type === "binary") parts.push(node.left, node.right);
    else if (node?.type === "unary" || node?.type === "percent")
      parts.push(node.operand);
  }
  return parts;
}

/** What a parsed formula answers; `read(key)` says what a column is. */
function formulaValue(parts, read) {
  const done = new Map();
  const at = (node) => done.get(node) ?? DERIVED;
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const node = parts[i];
    let found = DERIVED;
    switch (node?.type) {
      case "number":
      case "boolean":
        found = OTHER;
        break;
      case "text":
        found = node.value === "" ? NOTHING : OTHER;
        break;
      case "ref": {
        const { origin, other } = read(node.key);
        found = value(origin, other);
        break;
      }
      case "unary":
        // A plus sign answers what it stands at.
        found =
          node.op === "+"
            ? at(node.operand)
            : answer("changes", [at(node.operand)]);
        break;
      case "percent":
        found = answer("changes", [at(node.operand)]);
        break;
      case "binary":
        found = answer(own(OPERATOR_ROLES, node.op), [
          at(node.left),
          at(node.right),
        ]);
        break;
      case "call":
        found = answer(own(FUNCTION_ROLES, node.name), node.args.map(at));
        break;
    }
    done.set(node, found);
  }
  return parts.length ? at(parts[0]) : DERIVED;
}

const NAME_TYPES = ["text", "choice", "number", "date"];
const PLAIN_TYPES = [...NAME_TYPES, "check"];

/**
 * What a column is worked out from: `reads` (`[tableRef, columnKey]`) and
 * `of(values)`, its own value from theirs, in the same order.
 */
function planOf(ref, table, key, tableOf) {
  const is = (known) => ({ reads: [], of: () => known });
  const columns = Array.isArray(table?.columns) ? table.columns : [];
  const column = columns.find((one) => one?.key === key);
  if (!isMap(column)) return is(DERIVED);
  if (column.type === "person") return is(PERSON);
  if (PLAIN_TYPES.includes(column.type)) return is(OTHER);
  switch (column.type) {
    case "formula": {
      const { ast } = parse(String(column.formula ?? ""));
      if (!ast) return is(DERIVED);
      const parts = partsOf(ast);
      const keys = [
        ...new Set(parts.flatMap((p) => (p?.type === "ref" ? [p.key] : []))),
      ];
      return {
        reads: keys.map((read) => [ref, read]),
        of: (values) =>
          formulaValue(parts, (read) => values[keys.indexOf(read)]),
      };
    }
    case "link": {
      // Its rows are shown by their names, a name without a row as it was typed.
      const target = tableOf(column.table);
      if (!Array.isArray(target?.columns)) return is(DERIVED);
      const names = nameKeys(target);
      return {
        reads: names.map((name) => [column.table, name]),
        of: (values) => oneOf([...values, OTHER]),
      };
    }
    case "lookup": {
      const via = columns.find((one) => one?.key === column.via);
      if (via?.type !== "link") return is(DERIVED);
      return {
        reads: [[via.table, column.column]],
        of: ([found]) => found,
      };
    }
    case "rollup": {
      const reads = [];
      if (column.column != null) reads.push([column.table, column.column]);
      if (column.where != null) reads.push([column.table, column.where.key]);
      return {
        reads,
        of: (values) => {
          const where = column.where == null ? null : values.at(-1);
          const from = column.column == null ? OTHER : values[0];
          if (where?.origin === "derived") return DERIVED;
          if (where?.origin === "person" && !where.cell) return DERIVED;
          return answer(own(AGGREGATE_ROLES, column.agg), [from]);
        },
      };
    }
    default:
      return is(DERIVED);
  }
}

/**
 * The columns a row of `table` may be named by: the one the caller knows (`nameKey`), else the
 * first plain one, else every formula, since which one names it depends on what can be worked out.
 */
function nameKeys({ columns, nameKey }) {
  if (nameKey !== undefined) return nameKey === null ? [] : [nameKey];
  const plain = columns.find((one) => NAME_TYPES.includes(one?.type));
  if (plain) return [plain.key];
  return columns.flatMap((one) => (one?.type === "formula" ? [one.key] : []));
}

/**
 * The same as `personOrigin` for many columns of the same tables, each worked out once:
 * `(tableRef, columnKey) => "none" | "person" | "derived"`.
 */
export function personOrigins(tableOf) {
  const known = new Map();
  const tables = new Map();
  const table = (ref) => {
    if (!tables.has(ref)) tables.set(ref, tableOf(ref) ?? null);
    return tables.get(ref);
  };
  const idOf = (ref, key) => JSON.stringify([ref ?? null, key ?? null]);
  return (tableRef, columnKey) => {
    const first = idOf(tableRef, columnKey);
    const busy = new Set();
    const stack = [];
    let read = 0;
    const enter = (ref, key, id) => {
      read += 1;
      busy.add(id);
      stack.push({ id, next: 0, ...planOf(ref, table(ref), key, table) });
    };
    if (!known.has(first)) enter(tableRef, columnKey, first);
    while (stack.length) {
      const step = stack.at(-1);
      if (step.next < step.reads.length) {
        const [ref, key] = step.reads[step.next];
        step.next += 1;
        const id = idOf(ref, key);
        if (known.has(id) || busy.has(id)) continue;
        if (read < COLUMNS_MAX) enter(ref, key, id);
        continue;
      }
      stack.pop();
      busy.delete(step.id);
      // One still being worked out is a circle, one never entered is too far: neither can be told.
      const values = step.reads.map(
        ([ref, key]) => known.get(idOf(ref, key)) ?? DERIVED,
      );
      known.set(step.id, step.of(values));
    }
    return known.get(first).origin;
  };
}

/**
 * What of a person's id column `columnKey` of table `tableRef` can show: "none", "person" or
 * "derived" (see above). `tableOf(ref)` answers a table's definition, `{ columns, nameKey? }`, for
 * `tableRef` and for every `table` a link or roll-up names, or nothing when it is not known. It is
 * pure and synchronous. `nameKey` is the column that names the table's rows (null: none), for a
 * caller that knows it. Never throws on a definition.
 */
export function personOrigin(tableRef, columnKey, tableOf) {
  return personOrigins(tableOf)(tableRef, columnKey);
}
