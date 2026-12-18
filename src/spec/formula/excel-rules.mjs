/**
 * DG-596: Atlas's own versions of the library functions where `@formulajs/formulajs` 4.6.1 answers
 * differently from Excel (measured in docs/findings/2026-12-18-formula-engine-choice.md and by
 * scripts/tests/formula-conformance.test.mjs). `engine-adapter.mjs` calls these before the library;
 * nothing else imports this file. Never throws.
 *
 * Arguments are formula values or lists of them (a list is a range: `ALLROWS`, or a reference the
 * evaluator passes to an aggregate as a range of one cell); dates are Excel serial day numbers.
 *
 * - SUM, AVERAGE, MIN, MAX, MEDIAN, PRODUCT, COUNT, COUNTA: a range passes text, booleans and empty
 *   cells over; a value written into the formula is converted (`TRUE` is 1, `"5"` is 5) or refused.
 * - SUMIF, COUNTIF, AVERAGEIF: criteria with `?` and `*` (`~` escapes), without case; `""` finds
 *   empty cells; `TRUE` finds booleans only; AVERAGEIF with no match is #DIV/0!.
 * - TEXT: Excel's number and date format codes.
 * - PROPER, SEARCH, LEFT, RIGHT, REPLACE, REPT, VALUE, MOD, WEEKDAY, DATEDIF, NETWORKDAYS: Excel's
 *   answers and errors where the library's differ.
 */
import { numberToText, serialToIso, textToNumber } from "./values.mjs";

const isError = (value) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  typeof value.error === "string";

const fail = (error, message) => ({ error, message });
const notANumber = (name) => fail("#VALUE!", `${name} needs a number here`);
const notAllowed = (name) => fail("#VALUE!", `${name} cannot use this number`);
const noResult = (name) =>
  fail("#NUM!", `${name} has no result for these numbers`);
const DIVIDED_BY_ZERO = fail("#DIV/0!", "Divided by zero");
const LIST = fail("#VALUE!", "A list where one value is expected");

// ── Coercion ────────────────────────────────────────────────────────────────

/** One value as a number, as Excel converts an argument; an error when it cannot. */
function toNumber(name, value) {
  if (Array.isArray(value))
    return value.length === 1 ? toNumber(name, value[0]) : LIST;
  if (isError(value)) return value;
  if (value === null || value === undefined) return 0;
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  const number = textToNumber(value);
  return number === null ? notANumber(name) : number;
}

/** One value as text, as Excel converts an argument; an error when it cannot. */
function toText(value) {
  if (Array.isArray(value)) return value.length === 1 ? toText(value[0]) : LIST;
  if (isError(value)) return value;
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return numberToText(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return String(value);
}

/** The values of a range argument: a list, or one value as a range of one cell. */
const cells = (value) =>
  Array.isArray(value) ? value.flat(Infinity) : [value];

// ── Aggregates ──────────────────────────────────────────────────────────────

/** The numbers of the arguments: ranges keep only numbers, written values are converted. */
function numbers(name, args) {
  const out = [];
  for (const arg of args) {
    if (Array.isArray(arg)) {
      for (const item of arg.flat(Infinity)) {
        if (isError(item)) return item;
        if (typeof item === "number") out.push(item);
      }
      continue;
    }
    if (arg === null || arg === undefined) continue;
    const number = toNumber(name, arg);
    if (isError(number)) return number;
    out.push(number);
  }
  return out;
}

/** Whether a written value counts for COUNT: a number, a boolean, or text that reads as one. */
const countsAsNumber = (value) =>
  typeof value === "number" ||
  typeof value === "boolean" ||
  (typeof value === "string" && textToNumber(value) !== null);

function aggregate(name, reduce) {
  return (args) => {
    const list = numbers(name, args);
    return isError(list) ? list : reduce(list);
  };
}

function median(list) {
  if (list.length === 0) return fail("#NUM!", "MEDIAN has no numbers");
  const sorted = [...list].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

// ── Criteria (SUMIF, COUNTIF, AVERAGEIF) ────────────────────────────────────

/** A pattern with Excel's wildcards (`?` one character, `*` any, `~` escapes) as a pattern. */
function wildcardSource(pattern) {
  let source = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === "~" && index + 1 < pattern.length) {
      index += 1;
      source += pattern[index].replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    } else if (char === "?") source += ".";
    else if (char === "*") source += ".*";
    else source += char.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  }
  return source;
}

const lower = (text) => text.toLowerCase();
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const TESTS = {
  "=": (order) => order === 0,
  "<>": (order) => order !== 0,
  "<": (order) => order < 0,
  "<=": (order) => order <= 0,
  ">": (order) => order > 0,
  ">=": (order) => order >= 0,
};

/** The test a criterion stands for, as Excel's COUNTIF reads it. */
function criterionTest(criterion) {
  if (Array.isArray(criterion))
    return criterion.length === 1 ? criterionTest(criterion[0]) : LIST;
  if (isError(criterion)) return criterion;
  if (typeof criterion === "number")
    return (value) => typeof value === "number" && value === criterion;
  if (typeof criterion === "boolean") return (value) => value === criterion;
  const text = criterion === null || criterion === undefined ? "" : criterion;
  const [, operator = "=", rest] =
    /^(<=|>=|<>|=|<|>)?([\s\S]*)$/.exec(text) ?? [];
  const passes = TESTS[operator];
  const blank = (value) =>
    value === null || value === undefined || value === "";
  if (rest === "") {
    if (operator === "=") return blank;
    if (operator === "<>") return (value) => !blank(value);
    return () => false;
  }
  const number = textToNumber(rest);
  if (number !== null)
    return (value) =>
      typeof value === "number"
        ? passes(compare(value, number))
        : operator === "<>";
  const upper = rest.toUpperCase();
  if (upper === "TRUE" || upper === "FALSE") {
    const flag = upper === "TRUE";
    return (value) =>
      typeof value === "boolean"
        ? passes(compare(Number(value), Number(flag)))
        : operator === "<>";
  }
  if (operator === "=" || operator === "<>") {
    const pattern = new RegExp(`^${wildcardSource(rest)}$`, "isu");
    return (value) =>
      (typeof value === "string" && pattern.test(value)) === (operator === "=");
  }
  const bound = lower(rest);
  return (value) =>
    typeof value === "string" && passes(compare(lower(value), bound));
}

/** The values to add (or average) of the cells of `range` that meet `criterion`. */
function matching(range, criterion, sumRange) {
  const test = criterionTest(criterion);
  if (isError(test)) return test;
  const tested = cells(range);
  const summed = sumRange === undefined ? tested : cells(sumRange);
  const out = [];
  for (let index = 0; index < tested.length; index += 1) {
    if (!test(tested[index])) continue;
    const value = summed[index];
    if (isError(value)) return value;
    if (typeof value === "number") out.push(value);
  }
  return out;
}

// ── TEXT ────────────────────────────────────────────────────────────────────

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** The sections of a format (`positive;negative;zero;text`), split outside quotes. */
function sections(format) {
  const out = [""];
  for (let index = 0; index < format.length; index += 1) {
    const char = format[index];
    if (char === '"') {
      const end = format.indexOf('"', index + 1);
      const stop = end === -1 ? format.length : end;
      out[out.length - 1] += format.slice(index, stop + 1);
      index = stop;
    } else if (char === "\\") {
      out[out.length - 1] += format.slice(index, index + 2);
      index += 1;
    } else if (char === ";") out.push("");
    else out[out.length - 1] += char;
  }
  return out;
}

/** A format split into literal text and code tokens. */
function tokens(section) {
  const out = [];
  for (let index = 0; index < section.length; index += 1) {
    const char = section[index];
    if (char === '"') {
      const end = section.indexOf('"', index + 1);
      const stop = end === -1 ? section.length : end;
      out.push({ text: section.slice(index + 1, stop) });
      index = stop;
    } else if (char === "\\") {
      out.push({ text: section[index + 1] ?? "" });
      index += 1;
    } else if (char === "_") {
      out.push({ text: " " });
      index += 1;
    } else if (char === "*") index += 1;
    else if (char === "[") {
      const end = section.indexOf("]", index);
      index = end === -1 ? section.length : end;
    } else out.push({ code: char });
  }
  return out;
}

const isDateSection = (list) =>
  list.some(
    (token) => token.code !== undefined && /[ydhsYDHS]/.test(token.code),
  ) ||
  (list.some((token) => token.code === "m" || token.code === "M") &&
    !list.some(
      (token) => token.code !== undefined && /[0#?]/.test(token.code),
    ));

/** A serial in a date format. */
function formatDate(serial, list) {
  if (serial < 0 || serial > 2958465.99999)
    return fail("#VALUE!", "TEXT cannot show this date");
  const iso = serialToIso(Math.floor(serial));
  const [year, month, day] = iso.split("-").map(Number);
  const weekday = (((Math.floor(serial) - 1) % 7) + 7) % 7;
  const seconds = Math.round((serial - Math.floor(serial)) * 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  const secs = seconds % 60;
  // AM/PM and A/P are one code each, and make the hours count to 12.
  const marked = [];
  for (let index = 0; index < list.length; index += 1) {
    const ahead = list
      .slice(index, index + 5)
      .map((token) => token.code ?? "\u0000")
      .join("");
    if (/^AM\/PM/i.test(ahead)) {
      marked.push({ half: "AM/PM" });
      index += 4;
    } else if (/^A\/P/i.test(ahead)) {
      marked.push({ half: ahead.slice(0, 3) });
      index += 2;
    } else marked.push(list[index]);
  }
  const twelve = marked.some((token) => token.half);
  // Group the codes into runs of one letter (`yyyy`, `mm`, `dddd`).
  const runs = [];
  for (const token of marked) {
    const last = runs.at(-1);
    const letter = token.code?.toLowerCase();
    if (letter && /[ymdhs]/.test(letter) && last?.letter === letter)
      last.size += 1;
    else if (letter && /[ymdhs]/.test(letter)) runs.push({ letter, size: 1 });
    else runs.push(token);
  }
  let out = "";
  for (let index = 0; index < runs.length; index += 1) {
    const run = runs[index];
    if (run.text !== undefined) {
      out += run.text;
      continue;
    }
    if (run.half !== undefined) {
      if (run.half === "AM/PM") out += hours < 12 ? "AM" : "PM";
      else out += hours < 12 ? run.half[0] : run.half[2];
      continue;
    }
    if (run.code !== undefined) {
      out += run.code;
      continue;
    }
    const size = run.size;
    const pad = (number) => String(number).padStart(Math.min(size, 2), "0");
    switch (run.letter) {
      case "y":
        out += size <= 2 ? String(year % 100).padStart(2, "0") : String(year);
        break;
      case "m": {
        const before = runs.slice(0, index).findLast((item) => item.letter);
        const after = runs.slice(index + 1).find((item) => item.letter);
        if (size <= 2 && (before?.letter === "h" || after?.letter === "s"))
          out += pad(minutes);
        else if (size >= 5) out += MONTHS[month - 1][0];
        else if (size === 4) out += MONTHS[month - 1];
        else if (size === 3) out += MONTHS[month - 1].slice(0, 3);
        else out += pad(month);
        break;
      }
      case "d":
        out +=
          size >= 4
            ? DAYS[weekday]
            : size === 3
              ? DAYS[weekday].slice(0, 3)
              : pad(day);
        break;
      case "h":
        out += pad(twelve ? hours % 12 || 12 : hours);
        break;
      default:
        out += pad(secs);
    }
  }
  return out;
}

/** A number rounded to `digits` decimals, half away from zero, as decimal text. */
function fixed(number, digits) {
  const shifted = Math.round(Number(`${number}e${digits}`));
  return Number(`${shifted}e-${digits}`).toFixed(digits);
}

/** A number in a number format (`#,##0.00`, `0.0%`, `000`, `0.0,,`, `0.00E+00`). */
function formatNumber(number, list, signed) {
  const isDigit = (token) =>
    token.code !== undefined && /[0#?]/.test(token.code);
  const first = list.findIndex(isDigit);
  if (first === -1) {
    const text = list.map((token) => token.text ?? token.code).join("");
    return signed && number < 0 ? `-${text}` : text;
  }
  let last = list.findLastIndex(isDigit);
  let percent = 0;
  for (const token of list) if (token.code === "%") percent += 1;
  // Commas straight after the last digit scale by a thousand each.
  let scale = 0;
  while (list[last + 1 + scale]?.code === ",") scale += 1;
  const body = list.slice(first, last + 1).map((token) => token.code ?? "");
  const exponentAt = list.findIndex(
    (token, index) => index > first && /^[eE]$/.test(token.code ?? ""),
  );
  let value = (Math.abs(number) * 100 ** percent) / 1000 ** scale;
  const prefix = list
    .slice(0, first)
    .map((token) => token.text ?? token.code)
    .join("");
  let suffix = list
    .slice(last + 1 + scale)
    .map((token) => token.text ?? token.code)
    .join("");
  let exponentText = "";
  let digits = body;
  if (exponentAt !== -1 && exponentAt <= last) {
    const at = exponentAt - first;
    digits = body.slice(0, at);
    const sign = body[at + 1];
    const width = body.slice(at + 2).filter((code) => code === "0").length;
    const decimalsWanted = digits
      .slice(digits.indexOf(".") + 1)
      .filter((code) => /[0#?]/.test(code)).length;
    let power = value === 0 ? 0 : Math.floor(Math.log10(value));
    let mantissa = value / 10 ** power;
    if (
      Number(fixed(mantissa, digits.includes(".") ? decimalsWanted : 0)) >= 10
    ) {
      power += 1;
      mantissa /= 10;
    }
    value = mantissa;
    exponentText = `E${power < 0 ? "-" : sign === "+" ? "+" : ""}${String(Math.abs(power)).padStart(width, "0")}`;
  }
  const point = digits.indexOf(".");
  const integerPart = point === -1 ? digits : digits.slice(0, point);
  const decimalPart = point === -1 ? [] : digits.slice(point + 1);
  const decimals = decimalPart.filter((code) => /[0#?]/.test(code));
  const minimumDecimals = decimals.lastIndexOf("0") + 1;
  const grouped = integerPart.includes(",");
  const minimumInteger = integerPart.filter((code) => code === "0").length;
  let [whole, fraction = ""] = fixed(value, decimals.length).split(".");
  while (fraction.length > minimumDecimals && fraction.endsWith("0"))
    fraction = fraction.slice(0, -1);
  if (whole === "0" && minimumInteger === 0) whole = "";
  whole = whole.padStart(minimumInteger, "0");
  if (grouped) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const literal = integerPart.filter((code) => !/[0#?,]/.test(code)).join("");
  const negative = signed && number < 0 && /[1-9]/.test(whole + fraction);
  suffix = exponentText + suffix;
  return `${negative ? "-" : ""}${prefix}${literal}${whole}${point === -1 ? "" : "."}${fraction}${suffix}`;
}

/** TEXT(value, format) with Excel's format codes. */
function text(args) {
  const [value, format] = args;
  const formatText = toText(format);
  if (isError(formatText)) return formatText;
  let input = Array.isArray(value) && value.length === 1 ? value[0] : value;
  if (Array.isArray(input)) return LIST;
  if (isError(input)) return input;
  const parts = sections(formatText);
  if (typeof input === "string") {
    const number = textToNumber(input);
    if (number === null)
      return parts.length >= 4
        ? tokens(parts[3])
            .map((token) =>
              token.code === "@" ? input : (token.text ?? token.code),
            )
            .join("")
        : input;
    input = number;
  }
  if (typeof input === "boolean") return input ? "TRUE" : "FALSE";
  const number = input === null || input === undefined ? 0 : input;
  let section = parts[0];
  let signed = true;
  if (number < 0 && parts.length >= 2) {
    section = parts[1];
    signed = false;
  } else if (number === 0 && parts.length >= 3) section = parts[2];
  if (/^general$/i.test(section.trim()) || section === "")
    return numberToText(signed ? number : Math.abs(number));
  const list = tokens(section);
  return isDateSection(list)
    ? formatDate(number, list)
    : formatNumber(number, list, signed);
}

// ── Text functions ──────────────────────────────────────────────────────────

/** The arguments as text and numbers by position, or the first error. */
function read(name, args, kinds) {
  const out = [];
  for (let index = 0; index < kinds.length; index += 1) {
    const value = args[index];
    if (value === undefined) {
      out.push(undefined);
      continue;
    }
    const read =
      kinds[index] === "text" ? toText(value) : toNumber(name, value);
    if (isError(read)) return read;
    out.push(read);
  }
  return out;
}

function proper(args) {
  const values = read("PROPER", args, ["text"]);
  if (isError(values)) return values;
  return values[0]
    .toLowerCase()
    .replace(
      /(^|[^\p{L}])(\p{L})/gu,
      (_, before, letter) => before + letter.toUpperCase(),
    );
}

function search(args) {
  const values = read("SEARCH", args, ["text", "text", "number"]);
  if (isError(values)) return values;
  const [find, within, start = 1] = values;
  const from = Math.trunc(start);
  if (from < 1 || from > within.length + 1)
    return fail("#VALUE!", "SEARCH starts outside the text");
  if (find === "") return from;
  const found = within
    .slice(from - 1)
    .search(new RegExp(wildcardSource(find), "isu"));
  return found === -1
    ? fail("#VALUE!", `SEARCH did not find "${find}"`)
    : found + from;
}

function side(name, fromEnd) {
  return (args) => {
    const values = read(name, args, ["text", "number"]);
    if (isError(values)) return values;
    const [whole, count = 1] = values;
    const size = Math.trunc(count);
    if (size < 0) return notAllowed(name);
    const chars = Array.from(whole);
    return fromEnd
      ? chars.slice(Math.max(0, chars.length - size)).join("")
      : chars.slice(0, size).join("");
  };
}

function replace(args) {
  const values = read("REPLACE", args, ["text", "number", "number", "text"]);
  if (isError(values)) return values;
  const [whole, start, count, insert] = values;
  const from = Math.trunc(start);
  const size = Math.trunc(count);
  if (from < 1 || size < 0) return notAllowed("REPLACE");
  const chars = Array.from(whole);
  return (
    chars.slice(0, from - 1).join("") +
    insert +
    chars.slice(from - 1 + size).join("")
  );
}

function rept(args) {
  const values = read("REPT", args, ["text", "number"]);
  if (isError(values)) return values;
  const [whole, count] = values;
  const times = Math.trunc(count);
  if (times < 0 || whole.length * times > 32767) return notAllowed("REPT");
  return whole.repeat(times);
}

function value(args) {
  const input =
    Array.isArray(args[0]) && args[0].length === 1 ? args[0][0] : args[0];
  if (Array.isArray(input)) return LIST;
  if (isError(input)) return input;
  if (input === null || input === undefined) return 0;
  if (typeof input === "number") return input;
  if (typeof input === "boolean") return notANumber("VALUE");
  const number = textToNumber(input);
  return number === null
    ? fail("#VALUE!", `"${input}" is not a number`)
    : number;
}

// ── Numbers and dates ───────────────────────────────────────────────────────

function mod(args) {
  const values = read("MOD", args, ["number", "number"]);
  if (isError(values)) return values;
  const [number, divisor] = values;
  if (divisor === 0) return DIVIDED_BY_ZERO;
  return number - divisor * Math.floor(number / divisor);
}

/** The day of the week of a serial, 0 for Sunday. */
const dayOfWeek = (serial) => (((Math.floor(serial) - 1) % 7) + 7) % 7;

function weekday(args) {
  const values = read("WEEKDAY", args, ["number", "number"]);
  if (isError(values)) return values;
  const [serial, kind = 1] = values;
  if (serial < 0) return noResult("WEEKDAY");
  const day = dayOfWeek(serial);
  const type = Math.trunc(kind);
  if (type === 1) return day + 1;
  if (type === 2) return ((day + 6) % 7) + 1;
  if (type === 3) return (day + 6) % 7;
  if (type >= 11 && type <= 17) return ((day - ((type - 10) % 7) + 7) % 7) + 1;
  return fail("#NUM!", "WEEKDAY has no week that starts like this");
}

function networkdays(args) {
  const values = read("NETWORKDAYS", args, ["number", "number"]);
  if (isError(values)) return values;
  const [start, end] = values.map(Math.floor);
  const holidays = new Set();
  if (args[2] !== undefined)
    for (const item of cells(args[2])) {
      if (item === null || item === undefined || item === "") continue;
      const day = toNumber("NETWORKDAYS", item);
      if (isError(day)) return day;
      holidays.add(Math.floor(day));
    }
  const low = Math.min(start, end);
  const high = Math.max(start, end);
  const isWorkday = (serial) => {
    const day = dayOfWeek(serial);
    return day !== 0 && day !== 6;
  };
  const span = high - low + 1;
  let count = Math.floor(span / 7) * 5;
  for (let serial = low + Math.floor(span / 7) * 7; serial <= high; serial += 1)
    if (isWorkday(serial)) count += 1;
  for (const day of holidays)
    if (day >= low && day <= high && isWorkday(day)) count -= 1;
  return start <= end ? count : -count;
}

function datedif(args, library) {
  const values = read("DATEDIF", args, ["number", "number", "text"]);
  if (isError(values)) return values;
  const [start, end] = values;
  if (Math.floor(start) > Math.floor(end))
    return fail("#NUM!", "DATEDIF needs the start before the end");
  return library("DATEDIF", args);
}

/**
 * Atlas's versions of library functions, by name. Each takes the arguments (and, when it hands on
 * to the library afterwards, the library caller) and answers a formula value.
 * @type {Record<string, (args: any[], library: (name: string, args: any[]) => any) => any>}
 */
export const EXCEL_RULES = {
  SUM: aggregate("SUM", (list) =>
    list.reduce((sum, number) => sum + number, 0),
  ),
  AVERAGE: aggregate("AVERAGE", (list) =>
    list.length === 0
      ? DIVIDED_BY_ZERO
      : list.reduce((sum, number) => sum + number, 0) / list.length,
  ),
  MIN: aggregate("MIN", (list) =>
    list.length === 0
      ? 0
      : list.reduce((low, number) => (number < low ? number : low)),
  ),
  MAX: aggregate("MAX", (list) =>
    list.length === 0
      ? 0
      : list.reduce((high, number) => (number > high ? number : high)),
  ),
  MEDIAN: aggregate("MEDIAN", median),
  PRODUCT: aggregate("PRODUCT", (list) =>
    list.length === 0
      ? 0
      : list.reduce((product, number) => product * number, 1),
  ),
  COUNT: (args) => {
    let count = 0;
    for (const arg of args) {
      if (Array.isArray(arg)) {
        for (const item of arg.flat(Infinity))
          if (typeof item === "number") count += 1;
      } else if (countsAsNumber(arg)) count += 1;
    }
    return count;
  },
  COUNTA: (args) => {
    let count = 0;
    for (const arg of args)
      for (const item of cells(arg))
        if (item !== null && item !== undefined) count += 1;
    return count;
  },
  COUNTIF: ([range, criterion]) => {
    const test = criterionTest(criterion);
    if (isError(test)) return test;
    return cells(range).filter((item) => test(item)).length;
  },
  SUMIF: ([range, criterion, sumRange]) => {
    const list = matching(range, criterion, sumRange);
    return isError(list) ? list : list.reduce((sum, number) => sum + number, 0);
  },
  AVERAGEIF: ([range, criterion, sumRange]) => {
    const list = matching(range, criterion, sumRange);
    if (isError(list)) return list;
    return list.length === 0
      ? fail("#DIV/0!", "AVERAGEIF found no matching numbers")
      : list.reduce((sum, number) => sum + number, 0) / list.length;
  },
  TEXT: text,
  PROPER: proper,
  SEARCH: search,
  LEFT: side("LEFT", false),
  RIGHT: side("RIGHT", true),
  REPLACE: replace,
  REPT: rept,
  VALUE: value,
  MOD: mod,
  WEEKDAY: weekday,
  NETWORKDAYS: networkdays,
  DATEDIF: datedif,
};
