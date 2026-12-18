/**
 * DG-596: the values of the Atlas formula language: dates as Excel serial day numbers (1900 date
 * system, valid from 1900-03-01, so serial 61 and up), reading a typed value from text
 * (`:value[19 %]`), the type a formula's result has, and showing a value as text. Pure and React
 * free; nothing here throws.
 *
 * A value (`FormulaValue`) is a number, a text, a boolean, `null` for empty, or a
 * `FormulaError` (`{ error: "#DIV/0!", message: "Divided by zero" }`). Dates are numbers; their
 * type comes from where they were read, not from the value.
 */
import { functionByName } from "./functions.mjs";

const DAY_MS = 86_400_000;
/** Serial of 1970-01-01: Excel counts the made-up 1900-02-29, so later serials are one higher. */
const UNIX_EPOCH_SERIAL = 25_569;
/** 1900-03-01, the first day whose serial means the same in Excel and here. */
const FIRST_SERIAL = 61;
/** 9999-12-31, Excel's last day. */
const LAST_SERIAL = 2_958_465;

/** Whether `value` is a formula error value. */
export function isFormulaError(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof value.error === "string" &&
    value.error.startsWith("#")
  );
}

/**
 * The serial day number of a calendar date written `YYYY-MM-DD`; NaN when it is no real date or
 * lies before 1900-03-01 or after 9999-12-31.
 * @param {string} isoDate
 * @returns {number}
 */
export function dateToSerial(isoDate) {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(
    String(isoDate ?? "").trim(),
  );
  if (!match) return Number.NaN;
  const serial = serialOf(Number(match[1]), Number(match[2]), Number(match[3]));
  return serial ?? Number.NaN;
}

/** The serial of year, month (1-12) and day when that day exists and Excel can hold it. */
function serialOf(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;
  const serial = time / DAY_MS + UNIX_EPOCH_SERIAL;
  return serial >= FIRST_SERIAL && serial <= LAST_SERIAL ? serial : null;
}

/**
 * The calendar date of a serial day number, `YYYY-MM-DD` (a fraction of a day is dropped); ""
 * when the serial is not a date Excel and Atlas agree on.
 * @param {number} serial
 * @returns {string}
 */
export function serialToIso(serial) {
  if (typeof serial !== "number" || !Number.isFinite(serial)) return "";
  const day = Math.floor(serial);
  if (day < FIRST_SERIAL || day > LAST_SERIAL) return "";
  const date = new Date((day - UNIX_EPOCH_SERIAL) * DAY_MS);
  const pad = (number, size) => String(number).padStart(size, "0");
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`;
}

/**
 * The serial of the calendar day `now` falls on in this machine's time zone.
 * @param {Date} [now]
 * @returns {number}
 */
export function todaySerial(now = new Date()) {
  const date =
    now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  return (
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS +
    UNIX_EPOCH_SERIAL
  );
}

const PLAIN_NUMBER =
  /^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** A number written plainly (`1000`, `1,000.5`, `-2.5e3`), or null. */
function plainNumber(text) {
  if (!PLAIN_NUMBER.test(text)) return null;
  const number = Number(text.replaceAll(",", ""));
  return Number.isFinite(number) ? number : null;
}

/** A number as Excel writes it into text: at most 15 significant digits. */
export function numberToText(number) {
  if (number === 0) return "0";
  const rounded = Number(number.toPrecision(15));
  const size = Math.abs(rounded);
  if (size >= 1e15 || size < 1e-9) {
    const [mantissa, exponent] = rounded.toExponential().split("e");
    const power = Number(exponent);
    return `${mantissa}E${power < 0 ? "-" : "+"}${String(Math.abs(power)).padStart(2, "0")}`;
  }
  const text = String(rounded);
  if (!text.includes("e")) return text;
  const digits = Math.min(100, Math.max(0, 14 - Math.floor(Math.log10(size))));
  return rounded.toFixed(digits).replace(/\.?0+$/, "");
}

/**
 * The number a text stands for when it is used in a calculation, as Excel reads it: a plain number
 * (thousands separated by `,`), a percentage (`19%`), an amount in dollars (`$5`), a negative in
 * brackets (`(5)`) or a date (`2026-12-22`, its serial). Null when the text is none of these.
 * @param {string} text
 * @returns {number|null}
 */
export function textToNumber(text) {
  let rest = String(text).trim();
  if (rest === "") return null;
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(rest)) {
    const serial = dateToSerial(rest);
    return Number.isNaN(serial) ? null : serial;
  }
  let sign = 1;
  if (/^\(.*\)$/.test(rest)) {
    sign = -1;
    rest = rest.slice(1, -1).trim();
  }
  let scale = 1;
  if (rest.endsWith("%")) {
    scale = 0.01;
    rest = rest.slice(0, -1).trim();
  }
  rest = rest.replace(/^([+-]?)\$\s*/, "$1");
  const number = plainNumber(rest);
  if (number === null) return null;
  return sign * number * scale;
}

/**
 * A value an author wrote, with its type: `"1000"` is the number 1000, `"19 %"` the percentage
 * 0.19, `"2026-12-22"` that date's serial, `"CHF 1,190"` the amount 1190, `"TRUE"` the boolean;
 * anything else stays the text it is.
 * @param {string} text
 * @returns {{ value: any, type: "number"|"percent"|"currency"|"date"|"text"|"boolean" }}
 */
export function readValue(text) {
  if (typeof text === "number")
    return Number.isFinite(text)
      ? { value: text, type: "number" }
      : { value: String(text), type: "text" };
  if (typeof text === "boolean") return { value: text, type: "boolean" };
  const source = text === null || text === undefined ? "" : String(text);
  const trimmed = source.trim();
  const upper = trimmed.toUpperCase();
  if (upper === "TRUE" || upper === "FALSE")
    return { value: upper === "TRUE", type: "boolean" };
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(trimmed)) {
    const serial = dateToSerial(trimmed);
    if (!Number.isNaN(serial)) return { value: serial, type: "date" };
    return { value: source, type: "text" };
  }
  const plain = plainNumber(trimmed);
  if (plain !== null) return { value: plain, type: "number" };
  const percent = /^(.*?)\s*%$/.exec(trimmed);
  if (percent) {
    const number = plainNumber(percent[1]);
    if (number !== null)
      return { value: toPrecision15(number / 100), type: "percent" };
  }
  const amount =
    /^(?:([A-Z]{3}|[$€£¥])\s*([+-]?[\d.,]+(?:[eE][+-]?\d+)?)|([+-]?[\d.,]+(?:[eE][+-]?\d+)?)\s*([A-Z]{3}|[$€£¥]))$/.exec(
      trimmed,
    );
  if (amount) {
    const number = plainNumber(amount[2] ?? amount[3]);
    if (number !== null) return { value: number, type: "currency" };
  }
  return { value: source, type: "text" };
}

/** `19 / 100` is 0.19000000000000003 in binary; a value an author wrote keeps its digits. */
function toPrecision15(number) {
  return Number(number.toPrecision(15));
}

/** @typedef {"number"|"percent"|"currency"|"date"|"text"|"boolean"|"any"} ValueType */

const NUMERIC = new Set(["number", "percent", "currency", "date"]);
/** Functions whose answer has the type of their first argument (a sum of amounts is an amount). */
const KEEPS_FIRST = new Set([
  "SUM",
  "AVERAGE",
  "MIN",
  "MAX",
  "MEDIAN",
  "ROUND",
  "ROUNDUP",
  "ROUNDDOWN",
  "INT",
  "ABS",
  "CEILING",
  "FLOOR",
  "SUMIF",
  "AVERAGEIF",
]);
const VALUE_BRANCHES = {
  IF: (count) => [1, 2].filter((index) => index < count),
  IFS: (count) =>
    Array.from({ length: Math.floor(count / 2) }, (_, index) => index * 2 + 1),
  IFERROR: () => [0, 1],
  IFNA: () => [0, 1],
  SWITCH: (count) => {
    const out = [];
    for (let index = 2; index < count; index += 2) out.push(index);
    if (count > 1 && count % 2 === 0) out.push(count - 1);
    return out;
  },
  CHOOSE: (count) => Array.from({ length: count - 1 }, (_, index) => index + 1),
};
const RETURNS = {
  number: "number",
  text: "text",
  date: "date",
  boolean: "boolean",
};

/**
 * The type of a formula's result, for showing it when no format is given.
 * @param {any} ast  a tree from `parse`
 * @param {(key: string) => string|undefined} typeOf  the type of a name (`list` counts as any)
 * @returns {ValueType}
 */
export function inferType(ast, typeOf) {
  try {
    return typeOfNode(
      ast,
      typeof typeOf === "function" ? typeOf : () => "any",
      functionByName,
    );
  } catch {
    return "any";
  }
}

function known(type) {
  return ["number", "percent", "currency", "date", "text", "boolean"].includes(
    type,
  )
    ? type
    : "any";
}

function typeOfNode(node, typeOf, functionOf) {
  if (!node || typeof node !== "object") return "any";
  switch (node.type) {
    case "number":
      return "number";
    case "text":
      return "text";
    case "boolean":
      return "boolean";
    case "ref":
      return known(typeOf(node.key));
    case "percent":
      return "percent";
    case "unary": {
      const inner = typeOfNode(node.operand, typeOf, functionOf);
      return NUMERIC.has(inner) ? inner : "number";
    }
    case "binary":
      return binaryType(
        node.op,
        typeOfNode(node.left, typeOf, functionOf),
        typeOfNode(node.right, typeOf, functionOf),
      );
    case "call":
      return callType(node, typeOf, functionOf);
    default:
      return "any";
  }
}

function binaryType(op, left, right) {
  if (op === "&") return "text";
  if (["=", "<>", "<", ">", "<=", ">="].includes(op)) return "boolean";
  if (op === "^") return "number";
  const either = (type) => left === type || right === type;
  if (op === "+" || op === "-") {
    if (left === "date" && right === "date")
      return op === "-" ? "number" : "any";
    if (either("date")) return op === "-" && right === "date" ? "any" : "date";
    if (either("currency")) return "currency";
    if (left === "percent" && right === "percent") return "percent";
    return "number";
  }
  // * and /
  if (op === "/" && left === "currency" && right === "currency")
    return "number";
  if (either("currency"))
    return op === "/" && right === "currency" ? "number" : "currency";
  return "number";
}

function callType(node, typeOf, functionOf) {
  const args = Array.isArray(node.args) ? node.args : [];
  const name = String(node.name ?? "");
  if (
    name === "ALLROWS" ||
    name === "RUNNING" ||
    name === "PREVIOUS" ||
    name === "FIRSTVALUE"
  )
    return args[0] ? typeOfNode(args[0], typeOf, functionOf) : "any";
  if (KEEPS_FIRST.has(name)) {
    const first =
      args[name === "SUMIF" ? 2 : name === "AVERAGEIF" ? 2 : 0] ?? args[0];
    const type = first ? typeOfNode(first, typeOf, functionOf) : "number";
    return NUMERIC.has(type) ? type : "number";
  }
  if (Object.hasOwn(VALUE_BRANCHES, name)) {
    const types = new Set(
      VALUE_BRANCHES[name](args.length)
        .filter((index) => args[index])
        // An empty text ("") is how a formula leaves a cell blank: it does not decide the type.
        .filter(
          (index) => !(args[index].type === "text" && args[index].value === ""),
        )
        .map((index) => typeOfNode(args[index], typeOf, functionOf)),
    );
    if (types.size === 1) return [...types][0];
    if (types.size === 0)
      return name === "IF" && args.length < 3 ? "any" : "text";
    return "any";
  }
  const fn = typeof functionOf === "function" ? functionOf(name) : undefined;
  return RETURNS[fn?.returns] ?? "any";
}

/**
 * A value as text: errors as their message, empty as "".
 * @param {any} value
 * @param {{ format?: string, decimals?: number, type?: ValueType, locale?: string }} [options]
 *   `format`: `number`, `percent`, `currency:<code>` (`currency:CHF`) or `date`; without one the
 *   value is shown by `type`. `decimals`: 0 to 6; without it a number shows its own decimals, at
 *   most 2, without trailing zeros.
 * @returns {string}
 */
export function formatValue(value, options = {}) {
  try {
    return format(value, options ?? {});
  } catch {
    return String(value ?? "");
  }
}

function format(value, options) {
  if (value === null || value === undefined) return "";
  if (isFormulaError(value)) return String(value.message || value.error);
  if (Array.isArray(value))
    return value.map((item) => format(item, options)).join(", ");
  const locale =
    typeof options.locale === "string" && options.locale
      ? options.locale
      : "en-US";
  const decimals =
    Number.isInteger(options.decimals) &&
    options.decimals >= 0 &&
    options.decimals <= 6
      ? options.decimals
      : null;
  const formatText =
    typeof options.format === "string" ? options.format.trim() : "";
  const [style, code] = formatText.split(":");
  const type = formatText ? style : (options.type ?? null);
  if (typeof value === "boolean" && type !== "number")
    return value ? "TRUE" : "FALSE";
  if (typeof value === "string" && !formatText) return value;
  const number =
    typeof value === "number"
      ? value
      : typeof value === "boolean"
        ? Number(value)
        : textToNumber(value);
  if (number === null || !Number.isFinite(number)) return String(value);
  const digits = (fraction) =>
    decimals === null
      ? { minimumFractionDigits: 0, maximumFractionDigits: fraction }
      : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  const plain = (amount) => numberText(amount, locale, digits(2));
  switch (type) {
    case "percent":
      return `${numberText(number * 100, locale, digits(2))}%`;
    case "currency": {
      const currency = /^[A-Za-z]{3}$/.test(code ?? "")
        ? code.toUpperCase()
        : "";
      return currency ? `${currency} ${plain(number)}` : plain(number);
    }
    case "date": {
      const iso = serialToIso(number);
      if (!iso) return plain(number);
      if (!options.locale) return iso;
      return new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale, {
        timeZone: "UTC",
        dateStyle: "medium",
      });
    }
    case "text":
      return typeof value === "string" ? value : plain(number);
    default:
      return plain(number);
  }
}

function numberText(number, locale, digits) {
  try {
    // Two decimals of 0.004 are 0.00; show 0, not -0.
    const text = new Intl.NumberFormat(locale, digits).format(number);
    return /^-0(?:[.,]0*)?$/.test(text) ? text.slice(1) : text;
  } catch {
    return new Intl.NumberFormat("en-US", digits).format(number);
  }
}
