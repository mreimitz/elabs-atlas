/**
 * DG-596: the one door to the function library, `@formulajs/formulajs` (the M1 choice, recorded in
 * docs/findings/2026-12-18-formula-engine-choice.md). The evaluator (`evaluate.mjs`) works out
 * operators, references, the logic functions, TODAY and the Atlas functions itself and hands every
 * other function of `FORMULA_FUNCTIONS` to `callFunction`. Only this file imports the library, so
 * it can be swapped without touching anything else. Never throws.
 *
 * Arguments arrive as formula values (number, text, boolean, `null` for empty, a `FormulaError`)
 * or as lists of them (an array: `ALLROWS`, a range); dates are Excel serial day numbers. The
 * answer is one formula value; a date the library answers as a `Date` becomes its serial on the
 * local calendar, the calendar the library builds dates in.
 *
 * Where the library answers differently from Excel, Atlas's own version in `excel-rules.mjs` is
 * used instead (the remaining differences: docs/formula-language.md, "Differences from Excel").
 */
import {
  ABS,
  CEILING,
  CONCAT,
  COUNTBLANK,
  DATE,
  DATEDIF,
  DAY,
  DAYS,
  EDATE,
  EOMONTH,
  EXACT,
  FIND,
  FLOOR,
  INT,
  ISBLANK,
  ISERROR,
  ISNUMBER,
  ISTEXT,
  LEN,
  LOWER,
  MID,
  MONTH,
  POWER,
  ROUND,
  ROUNDDOWN,
  ROUNDUP,
  SQRT,
  SUBSTITUTE,
  TEXTJOIN,
  TRIM,
  UPPER,
  WEEKNUM,
  WORKDAY,
  XOR,
  YEAR,
  utils,
} from "@formulajs/formulajs";
import { EXCEL_RULES } from "./excel-rules.mjs";

/** The library functions Atlas uses, by name: only these are imported. */
const LIBRARY = {
  ABS,
  CEILING,
  CONCAT,
  COUNTBLANK,
  DATE,
  DATEDIF,
  DAY,
  DAYS,
  EDATE,
  EOMONTH,
  EXACT,
  FIND,
  FLOOR,
  INT,
  ISBLANK,
  ISERROR,
  ISNUMBER,
  ISTEXT,
  LEN,
  LOWER,
  MID,
  MONTH,
  POWER,
  ROUND,
  ROUNDDOWN,
  ROUNDUP,
  SQRT,
  SUBSTITUTE,
  TEXTJOIN,
  TRIM,
  UPPER,
  WEEKNUM,
  WORKDAY,
  XOR,
  YEAR,
};

/** The library's own error objects: it tells errors apart by identity. */
const LIBRARY_ERRORS = new Map(
  Object.values(utils.errors).map((error) => [error.message, error]),
);
const CODES = new Set([
  "#DIV/0!",
  "#VALUE!",
  "#N/A",
  "#NUM!",
  "#NAME?",
  "#REF!",
  "#CALC!",
  "#CIRCLE!",
]);

/** Plain words for an error the library gives, by code. */
function libraryError(name, code) {
  switch (code) {
    case "#DIV/0!":
      return { error: code, message: "Divided by zero" };
    case "#NUM!":
      return {
        error: code,
        message: `${name} has no result for these numbers`,
      };
    case "#N/A":
      return { error: code, message: `${name} found no value` };
    case "#NAME?":
      return { error: code, message: `There is no function ${name}` };
    case "#REF!":
      return { error: code, message: `${name} refers to nothing` };
    case "#CALC!":
      return { error: code, message: `${name} could not be worked out` };
    default:
      return { error: "#VALUE!", message: `${name} cannot use these values` };
  }
}

const DAY_MS = 86_400_000;
const UNIX_EPOCH_SERIAL = 25_569;
/**
 * A date the library built (local time) as a serial of the same calendar day and time. The year
 * is set on its own: `Date.UTC` would read years 0..99 as 1900..1999.
 */
function serialOf(date) {
  const utc = new Date(0);
  utc.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());
  utc.setUTCHours(
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
    date.getMilliseconds(),
  );
  return utc.getTime() / DAY_MS + UNIX_EPOCH_SERIAL;
}

/** A value as the library reads a number argument it has already accepted. */
const plainNumber = (value) =>
  value === null || value === undefined ? 0 : Number(value);

/**
 * `x` rounded to `digits` decimal places on its shortest decimal form, as Excel rounds: ROUND half
 * away from zero, ROUNDDOWN toward zero, ROUNDUP away from zero. The library shifts the decimal
 * point in the number's text, which breaks from 1e21 up and below 1e-6 (E-notation).
 */
function roundDecimal(name, x, digits) {
  const [mantissa, exponent] = Math.abs(x).toExponential().split("e");
  const figures = mantissa.replace(".", "");
  const keep = Number(exponent) + 1 + digits;
  if (keep >= figures.length) return x;
  const kept = keep > 0 ? BigInt(figures.slice(0, keep)) : 0n;
  const up =
    name === "ROUNDUP" ||
    (name === "ROUND" && keep >= 0 && figures[keep] >= "5");
  const size = Number(`${kept + (up ? 1n : 0n)}e${-digits}`);
  return x < 0 ? -size : size;
}

/** ROUND, ROUNDUP, ROUNDDOWN: the library checks the arguments, the decimal form rounds. */
function exactRound(name) {
  return (args, library) => {
    const answer = library(name, args);
    if (typeof answer !== "number") return answer;
    const x = plainNumber(args[0]);
    const digits = plainNumber(args[1]);
    if (!Number.isFinite(x) || !Number.isInteger(digits)) return answer;
    // Digits beyond ±300 are #NUM!, as in the SQL form (the library answered 1.5e301).
    if (Math.abs(digits) > 300) return libraryError(name, "#NUM!");
    return roundDecimal(name, x, digits);
  };
}

/**
 * The library's fixes, in front of Excel rules and the library:
 *   - ROUND, ROUNDUP, ROUNDDOWN round the decimal form exactly (above).
 *   - SUBSTITUTE: an empty new text is '' (the library wrote "null"), and the instance counts every
 *     match, the first at position 0 too (the library skipped it); matches do not overlap.
 *   - MID counts characters (code points), as LEFT and RIGHT do, so it never cuts an emoji in two.
 *     Excel counts UTF-16 units there (LEN("😀") is 2 in Excel and in Atlas).
 */
const ADAPTER_RULES = {
  ROUND: exactRound("ROUND"),
  ROUNDUP: exactRound("ROUNDUP"),
  ROUNDDOWN: exactRound("ROUNDDOWN"),
  SUBSTITUTE(args, library) {
    const list =
      args.length >= 3 && args[2] === null
        ? [args[0], args[1], "", ...args.slice(3)]
        : args;
    const answer = library("SUBSTITUTE", list);
    const [text, old, replacement, instance] = list;
    if (
      list.length < 4 ||
      typeof answer !== "string" ||
      typeof text !== "string" ||
      typeof old !== "string" ||
      old === "" ||
      typeof replacement !== "string"
    )
      return answer;
    const nth = Math.floor(plainNumber(instance));
    let at = -1;
    for (let found = 0, from = 0; found < nth; found += 1) {
      at = text.indexOf(old, from);
      if (at < 0) return text;
      from = at + old.length;
    }
    return text.slice(0, at) + replacement + text.slice(at + old.length);
  },
  MID(args, library) {
    const answer = library("MID", args);
    if (typeof answer !== "string") return answer;
    const [text, start, count] = args;
    const whole = text === null || text === undefined ? "" : String(text);
    const begin = plainNumber(start) - 1;
    return [...whole].slice(begin, begin + plainNumber(count)).join("");
  },
};

const isError = (value) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  typeof value.error === "string";

/** A formula value as the library takes it. */
function toLibrary(value) {
  if (Array.isArray(value)) return value.map(toLibrary);
  if (isError(value))
    return LIBRARY_ERRORS.get(value.error) ?? new Error(value.error);
  return value === undefined ? null : value;
}

/** The library's answer as a formula value. */
function fromLibrary(name, result) {
  if (result instanceof Error) return libraryError(name, result.message);
  if (result instanceof Date)
    return Number.isNaN(result.getTime())
      ? libraryError(name, "#VALUE!")
      : serialOf(result);
  if (typeof result === "number")
    return Number.isFinite(result) ? result : libraryError(name, "#NUM!");
  if (typeof result === "string" || typeof result === "boolean") return result;
  if (result === null || result === undefined) return null;
  if (Array.isArray(result))
    return { error: "#VALUE!", message: "A list where one value is expected" };
  if (isError(result) && CODES.has(result.error)) return result;
  return libraryError(name, "#VALUE!");
}

/** The library's answer for `name` applied to `args`, as a formula value. */
function callLibrary(name, args) {
  const fn = Object.hasOwn(LIBRARY, name) ? LIBRARY[name] : undefined;
  if (typeof fn !== "function") return libraryError(name, "#NAME?");
  try {
    return fromLibrary(name, fn(...args.map(toLibrary)));
  } catch {
    return libraryError(name, "#VALUE!");
  }
}

/**
 * The answer of the function `name` (in capitals) applied to `args`: Atlas's own version where
 * the library differs from Excel, else the library's.
 * @param {string} name
 * @param {any[]} args
 * @returns {any}
 */
export function callFunction(name, args) {
  const list = Array.isArray(args) ? args : [];
  const own = Object.hasOwn(ADAPTER_RULES, name)
    ? ADAPTER_RULES[name]
    : Object.hasOwn(EXCEL_RULES, name)
      ? EXCEL_RULES[name]
      : undefined;
  if (own === undefined) return callLibrary(name, list);
  try {
    return fromLibrary(name, own(list, callLibrary));
  } catch {
    return libraryError(name, "#VALUE!");
  }
}
