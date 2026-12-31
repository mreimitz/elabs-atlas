/**
 * DG-592: the tree of an Excel formula written as an Atlas formula. Only what gives the same
 * number is written; anything else is refused with one plain reason (`NotTranslated`). `scope`
 * (formulas.mjs) says what a place is: `own(node)` the columns of the formula's own row, or null;
 * `whole(node)` a whole column of its own table, or null; `other(node)` refuses with the reason;
 * `held(node)` the column that already holds a looked-up or added-up value; `name(node)` what a
 * defined name stands for. Percentages are held as 19 in Atlas and 0.19 in Excel. Pure.
 */
import { functionByName, NOT_AVAILABLE } from "../formula/index.mjs";
import { refuse } from "./excel-formula.mjs";

export const LOOKUPS = new Set([
  "XLOOKUP",
  "VLOOKUP",
  "HLOOKUP",
  "LOOKUP",
  "INDEX",
  "MATCH",
  "XMATCH",
]);
export const ADDS_UP = new Set([
  "SUMIFS",
  "COUNTIFS",
  "AVERAGEIFS",
  "MAXIFS",
  "MINIFS",
  "SUMIF",
  "COUNTIF",
  "AVERAGEIF",
]);

const FOLLOWED = {
  INDIRECT: "A cell address built from text cannot be followed.",
  OFFSET: "A place found by counting cells cannot be followed.",
  NOW: "It shows the time of day, which Atlas does not work with.",
  RAND: "It draws a new number each time.",
  RANDBETWEEN: "It draws a new number each time.",
  RANDARRAY: "It draws a new number each time.",
};
const RENAMED = { CONCATENATE: "CONCAT" };
/** Functions that read places as lists: words and empty cells in them are passed over. */
const RANGES = new Set([
  "SUM",
  "AVERAGE",
  "MIN",
  "MAX",
  "MEDIAN",
  "PRODUCT",
  "COUNT",
  "COUNTA",
  "COUNTBLANK",
]);
const COUNTS = new Set(["COUNT", "COUNTA", "COUNTBLANK"]);
const LISTS = new Set(["CONCAT", "TEXTJOIN", "AND", "OR", "XOR"]);
/** They ask what a cell holds, so an empty percentage must stay empty. */
const ASKS = new Set(["ISBLANK", "ISTEXT", "ISNUMBER", "ISERROR"]);
const TEXTS = new Set([
  "CONCAT",
  "TEXTJOIN",
  "LEFT",
  "RIGHT",
  "MID",
  "UPPER",
  "LOWER",
  "PROPER",
  "TRIM",
  "SUBSTITUTE",
  "REPLACE",
  "TEXT",
  "REPT",
]);
const GIVES_DATE = new Set(["DATE", "TODAY", "EDATE", "EOMONTH", "WORKDAY"]);
const READS_DATE = new Set([
  "YEAR",
  "MONTH",
  "DAY",
  "WEEKDAY",
  "WEEKNUM",
  "DAYS",
  "DATEDIF",
  "EDATE",
  "EOMONTH",
  "WORKDAY",
  "NETWORKDAYS",
  "TEXT",
]);
const SAME_DATE = new Set(["MIN", "MAX", "MEDIAN", "AVERAGE"]);
const LEVEL = {
  "=": 1,
  "<>": 1,
  "<": 1,
  ">": 1,
  "<=": 1,
  ">=": 1,
  "&": 2,
  "+": 3,
  "-": 3,
  "*": 4,
  "/": 4,
  "^": 5,
};
const PERCENT = 6;
const UNARY = 7;
const ATOM = 9;

const FROM_1904 =
  "This file counts its days from 1904, so the number of a day would be another one.";

const atom = (text, more = {}) => ({ text, level: ATOM, ...more });
const within = (made, level) =>
  made.level >= level ? made.text : `(${made.text})`;
const isEmptyText = (node) => node.type === "text" && node.value === "";
const words = (value) => `"${value.replaceAll('"', '""')}"`;
const digits = (value) => {
  const text = String(value);
  if (!text.includes("e")) return text;
  const plain = value.toLocaleString("en-US", {
    useGrouping: false,
    maximumSignificantDigits: 17,
  });
  return Number(plain) === value
    ? plain
    : refuse("It holds a number Atlas cannot write.");
};

/**
 * The Atlas formula of `tree`. `scope.percent`: the column it fills is a percentage.
 * `scope.date`: that column holds dates. `scope.date1904`: the file counts days from 1904.
 */
export function atlasFormula(tree, scope) {
  const strict = scope.date1904;

  const reference = (column, { raw, hundred, text }) => {
    const ref = `{${column.ref}}`;
    const date = column.type === "date";
    if (column.scale === 1)
      return hundred && column.type === "number"
        ? { text: `${ref} * 100`, level: LEVEL["*"] }
        : atom(ref, { date });
    if (raw || hundred) return atom(ref);
    return text
      ? atom(`IF(${ref} = "", "", ${ref} / 100)`)
      : { text: `${ref} / 100`, level: LEVEL["/"] };
  };

  function rangeCall(name, args, how) {
    const parts = [];
    let scaled = 0;
    let dates = 0;
    for (const arg of args) {
      if (arg.type === "missing") refuse("It leaves out a value.");
      const isPlace = ["place", "columns", "name"].includes(arg.type);
      const all = isPlace ? scope.whole(arg) : null;
      const columns = all ? [all] : isPlace ? scope.own(arg) : null;
      if (!columns) {
        const made = write(arg, {});
        parts.push(made.text);
        if (made.date) dates += 1;
        continue;
      }
      for (const column of columns) {
        parts.push(all ? `ALLROWS({${column.ref}})` : `{${column.ref}}`);
        if (column.scale !== 1) scaled += 1;
        if (column.type === "date") dates += 1;
      }
    }
    const text = `${name}(${parts.join(", ")})`;
    const plain = (more) =>
      how.hundred
        ? { text: `${text} * 100`, level: LEVEL["*"] }
        : atom(text, more);
    if (COUNTS.has(name)) return plain();
    if (strict && dates && (!SAME_DATE.has(name) || dates < parts.length))
      refuse(FROM_1904);
    const date = dates === parts.length && SAME_DATE.has(name);
    if (!scaled) return plain({ date });
    if (scaled < parts.length || name === "PRODUCT")
      refuse("It mixes percentages with other numbers.");
    // Every number is held a hundred times larger, so the answer is too.
    return how.hundred
      ? atom(text)
      : { text: `${text} / 100`, level: LEVEL["/"] };
  }

  /** The places of a call whose value is the call's own answer. */
  const answers = (name, count) => {
    const all = [...Array(count).keys()];
    if (name === "IF") return new Set([1, 2]);
    if (name === "IFS") return new Set(all.filter((i) => i % 2 === 1));
    if (name === "SWITCH")
      return new Set(
        all.filter((i) => i > 0 && (i % 2 === 0 || i === count - 1)),
      );
    return name === "IFERROR" || name === "IFNA" ? new Set([0, 1]) : null;
  };

  function call(node, how) {
    const name = Object.hasOwn(RENAMED, node.name)
      ? RENAMED[node.name]
      : node.name;
    if (LOOKUPS.has(name) || ADDS_UP.has(name))
      return reference(scope.held(node), how);
    if (Object.hasOwn(FOLLOWED, name)) refuse(FOLLOWED[name]);
    const known = functionByName(name);
    if (
      !known ||
      Object.hasOwn(NOT_AVAILABLE, name) ||
      !known.availableIn.includes("table") ||
      name === "ALLROWS"
    )
      refuse(`Atlas has no function ${name}.`);
    if (RANGES.has(name)) return rangeCall(name, node.args, how);
    if (LISTS.has(name)) {
      const parts = node.args.flatMap((arg) => {
        const isPlace = ["place", "columns", "name"].includes(arg.type);
        const columns = isPlace ? scope.own(arg) : null;
        const text = name === "CONCAT" || name === "TEXTJOIN";
        if (columns)
          return columns.map((column) => {
            const made = reference(column, { text });
            if (strict && made.date) refuse(FROM_1904);
            return made.text;
          });
        const made = write(arg, { text });
        if (strict && made.date) refuse(FROM_1904);
        return [made.text];
      });
      return atom(`${name}(${parts.join(", ")})`);
    }
    const inner = answers(name, node.args.length);
    const dated = [];
    const parts = node.args.map((arg, at) => {
      if (arg.type === "missing") {
        // Excel reads a value left out of IF as 0.
        if (name === "IF" && at > 0) return "0";
        refuse("It leaves out a value.");
      }
      const made = write(arg, {
        raw: ASKS.has(name),
        hundred: how.hundred && Boolean(inner?.has(at)),
      });
      if (inner?.has(at)) {
        if (arg.type !== "text") dated.push(Boolean(made.date));
      } else if (
        strict &&
        made.date &&
        !READS_DATE.has(name) &&
        !ASKS.has(name)
      )
        refuse(FROM_1904);
      else if (
        strict &&
        !made.date &&
        at === 0 &&
        READS_DATE.has(name) &&
        name !== "TEXT"
      )
        refuse(FROM_1904);
      return made.text;
    });
    const date =
      GIVES_DATE.has(name) || (dated.length > 0 && dated.every(Boolean));
    if (strict && !date && dated.some(Boolean)) refuse(FROM_1904);
    const made = atom(`${name}(${parts.join(", ")})`, { date });
    return how.hundred && !inner && !TEXTS.has(name)
      ? { text: `${made.text} * 100`, level: LEVEL["*"] }
      : made;
  }

  function binary(node, how) {
    const { op } = node;
    const level = LEVEL[op];
    if (level === 1) {
      const raw = isEmptyText(node.left) || isEmptyText(node.right);
      const left = write(node.left, { raw });
      const right = write(node.right, { raw });
      if (strict && !raw && Boolean(left.date) !== Boolean(right.date))
        refuse(FROM_1904);
      return {
        text: `${within(left, level)} ${op} ${within(right, level + 1)}`,
        level,
      };
    }
    const text = op === "&";
    const left = write(node.left, { text });
    const right = write(node.right, { text });
    let date = false;
    if (op === "+") date = Boolean(left.date) !== Boolean(right.date);
    if (op === "-") date = Boolean(left.date) && !right.date;
    if (strict && (left.date || right.date)) {
      const sound = (op === "+" && date) || (op === "-" && Boolean(left.date));
      if (!sound) refuse(FROM_1904);
    }
    const made = {
      text: `${within(left, level)} ${op} ${within(right, level + 1)}`,
      level,
      date,
    };
    return how.hundred && !text
      ? { text: `${within(made, LEVEL["*"])} * 100`, level: LEVEL["*"] }
      : made;
  }

  /**
   * `how.hundred`: write a hundred times the value, for a percentage column. `how.raw`: the
   * cell as it is held. `how.text`: it becomes part of a text.
   */
  function write(node, how) {
    switch (node.type) {
      case "number":
        return atom(
          digits(
            how.hundred
              ? Number((node.value * 100).toPrecision(15))
              : node.value,
          ),
        );
      case "text":
        return atom(words(node.value));
      case "boolean":
        return atom(node.value ? "TRUE" : "FALSE");
      case "percent": {
        if (how.hundred) return write(node.operand, {});
        const made = write(node.operand, {});
        if (strict && made.date) refuse(FROM_1904);
        return { text: `${within(made, PERCENT)}%`, level: PERCENT };
      }
      case "minus": {
        const made = write(node.operand, { hundred: how.hundred });
        if (strict && made.date) refuse(FROM_1904);
        return { text: `-${within(made, UNARY)}`, level: UNARY };
      }
      case "binary":
        return binary(node, how);
      case "call":
        return call(node, how);
      case "name": {
        const meant = scope.name(node);
        return write(meant, how);
      }
      case "place":
      case "columns": {
        const columns = scope.own(node);
        if (columns?.length === 1) return reference(columns[0], how);
        if (columns) refuse("It reads several cells where one belongs.");
        return scope.other(node);
      }
      default:
        return refuse("Atlas cannot read this formula.");
    }
  }

  const made = write(tree, { hundred: scope.percent });
  if (strict && Boolean(made.date) !== Boolean(scope.date)) refuse(FROM_1904);
  return made.text;
}
