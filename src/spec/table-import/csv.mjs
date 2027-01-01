/**
 * DG-592: a text file of separated values (.csv) read the way read-workbook.mjs reads a
 * workbook, so the analyser makes the same plan of it: one sheet, one table. Pure.
 *
 * The bytes are decoded in chunks and the records handed over in batches; no step holds the
 * text or all records at once. The file is read once to find its encoding, its separator and
 * what each column writes, then once more for every reading of its rows.
 *
 * How a number or a date is written is decided for a whole column, never for one cell:
 * - "1,234" alone does not say whether the comma groups digits or starts the decimals. Another
 *   value of its column may ("1,5"); else all other columns that say it, when they agree; else
 *   the column stays text and the reading says so (`unclear`).
 * - "03/04/2027" alone does not say which is the month. Another value of its column may
 *   ("13/04/2027"); else the column stays text. Points are day, month, year ("3.4.2027").
 *   "05/05/2027" is the same day either way: it decides nothing and asks for nothing.
 * - A code with leading zeros ("0042") keeps them: its column is text. So does a whole number
 *   with a plus sign ("+491701234567"), unless its column writes decimals as well.
 */
import { ReadError, TOO_LARGE } from "../xlsx/zip.mjs";
import { XLSX_LIMITS, budget } from "../xlsx/limits.mjs";
import { analyseWorkbook } from "./index.mjs";
import { COLUMN_THRESHOLDS, plainText } from "./columns.mjs";

const NO_TEXT = "The file is not a readable CSV file.";
const EMPTY = "The file is empty.";
const CHUNK = 256 * 1024;
/** Characters of one cell; an unclosed quotation mark would take the rest of the file. */
const CELL_MAX = 1_000_000;
const SAMPLE_BYTES = 256 * 1024;
const SAMPLE_RECORDS = 200;
/** Of the cells that say how numbers are written, the share that must say the same. */
const AGREE = 0.95;
const SEPARATORS = [",", ";", "\t", "|"];

// ---------------------------------------------------------------- bytes to text

const decoderOf = (encoding, fatal) =>
  new TextDecoder(encoding, { fatal, ignoreBOM: false });

/** The text in pieces; a character is never cut in two. */
function* pieces(bytes, encoding, fatal = false) {
  const decoder = decoderOf(encoding, fatal);
  for (let at = 0; at < bytes.length; at += CHUNK) {
    const text = decoder.decode(bytes.subarray(at, at + CHUNK), {
      stream: true,
    });
    if (text) yield text;
  }
  const last = decoder.decode();
  if (last) yield last;
}

/** `utf-8`, `utf-16le`, `utf-16be` (both by their mark) or `windows-1252`. */
export function encodingOf(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  // No text holds a zero byte in the other encodings: a workbook or a picture does.
  if (bytes.subarray(0, SAMPLE_BYTES).includes(0)) throw new ReadError(NO_TEXT);
  try {
    // Read for its refusal only.
    for (const _text of pieces(bytes, "utf-8", true));
    return "utf-8";
  } catch {
    return "windows-1252";
  }
}

// ---------------------------------------------------------------- text to records

const LF = 10;
const CR = 13;
const QUOTE = 34;
const START = 0;
const PLAIN = 1;
const QUOTED = 2;
const AFTER_QUOTE = 3;

/**
 * Takes text in pieces and gives back the records that are complete, as lists of texts. Lines
 * end with LF, CRLF or CR. A quotation mark counts at the start of a cell only; two inside a
 * quoted cell are one. An empty line is `[""]`.
 */
export function recordReader(separator) {
  const between = separator.charCodeAt(0);
  let state = START;
  let held = "";
  let record = [];
  let skipLf = false;
  let line = 1;
  let quotedAt = 1;
  const grow = (text) => {
    held = held ? held + text : text;
    if (held.length > CELL_MAX)
      throw new ReadError(
        state === QUOTED
          ? `The quotation mark opened in line ${quotedAt} is not closed.`
          : `A cell in line ${line} is too long to read.`,
      );
  };
  const push = (text) => {
    const done = [];
    const endCell = () => {
      record.push(held);
      held = "";
      state = START;
      if (record.length > 16_384) throw new ReadError(TOO_LARGE);
    };
    let at = 0;
    while (at < text.length) {
      const code = text.charCodeAt(at);
      if (skipLf) {
        skipLf = false;
        if (code === LF) {
          at += 1;
          continue;
        }
      }
      if (state === QUOTED) {
        let end = text.indexOf('"', at);
        if (end < 0) end = text.length;
        const part = text.slice(at, end);
        for (let n = part.indexOf("\n"); n >= 0; n = part.indexOf("\n", n + 1))
          line += 1;
        grow(part);
        at = end;
        if (at < text.length) {
          state = AFTER_QUOTE;
          at += 1;
        }
        continue;
      }
      if (state === AFTER_QUOTE && code === QUOTE) {
        grow('"');
        state = QUOTED;
        at += 1;
        continue;
      }
      if (state === START && code === QUOTE) {
        state = QUOTED;
        quotedAt = line;
        at += 1;
        continue;
      }
      let end = at;
      for (; end < text.length; end += 1) {
        const next = text.charCodeAt(end);
        if (next === between || next === LF || next === CR) break;
      }
      if (end > at) {
        state = PLAIN;
        grow(text.slice(at, end));
      }
      at = end;
      if (at >= text.length) break;
      const stop = text.charCodeAt(at);
      at += 1;
      endCell();
      if (stop === between) {
        // The cell after a separator is there even when nothing follows.
        state = START;
        continue;
      }
      skipLf = stop === CR;
      line += 1;
      done.push(record);
      record = [];
    }
    return done;
  };
  const end = () => {
    if (state === QUOTED)
      throw new ReadError(
        `The quotation mark opened in line ${quotedAt} is not closed.`,
      );
    if (!held && !record.length && state === START) return [];
    record.push(held);
    const last = record;
    held = "";
    record = [];
    state = START;
    return [last];
  };
  return { push, end };
}

/** Lists of records, one after another, until the file ends. */
function* batches(bytes, { encoding, separator, named }) {
  const reader = recordReader(separator);
  let skip = named;
  const own = (records) => {
    if (!skip || !records.length) return records;
    skip = false;
    return records.slice(1);
  };
  for (const text of pieces(bytes, encoding)) yield own(reader.push(text));
  yield own(reader.end());
}

/**
 * The separator, and whether the first line only names it ("sep=;", which Excel reads). The
 * one that gives most lines the same number of cells, above one; else the file has one column.
 */
function separatorOf(bytes, encoding) {
  let text = "";
  for (const piece of pieces(bytes.subarray(0, SAMPLE_BYTES), encoding))
    text += piece;
  const named = /^sep=([,;\t|])\r?(\n|$)/i.exec(text);
  if (named) return { separator: named[1], named: true };
  const whole = bytes.length <= SAMPLE_BYTES;
  let best = { separator: ",", score: 0 };
  for (const separator of SEPARATORS) {
    const reader = recordReader(separator);
    let records;
    try {
      records = reader.push(text);
      if (whole) records = [...records, ...reader.end()];
    } catch {
      continue;
    }
    records = records
      .slice(0, SAMPLE_RECORDS)
      .filter((record) => record.length > 1 || record[0].trim());
    const widths = new Map();
    for (const record of records)
      widths.set(record.length, (widths.get(record.length) ?? 0) + 1);
    let score = 0;
    for (const [width, lines] of widths)
      if (width > 1)
        score = Math.max(score, lines / records.length + width / 1e6);
    if (score > best.score) best = { separator, score };
  }
  return { separator: best.separator, named: false };
}

// ---------------------------------------------------------------- what a cell writes

const UNIT = "%|€|\\$|£|¥|CHF|EUR|USD|GBP";
const AMOUNT = new RegExp(
  `^([-+]?)(?:(${UNIT})\\s?)?([-+]?)(\\d(?:[\\d.,'’\\u00a0\\u202f ]*\\d)?(?:[eE][-+]?\\d{1,3})?)(?:\\s?(${UNIT}))?$`,
);
const CODE = /^[-+]?0\d/;
const PLUS = /^\+\d+$/;
/** `comma`, `point`: how decimals start. */
const SHAPES = [
  [/^\d+$/, "whole"],
  [/^0[.,]\d+$/, "own"],
  [/^\d{1,3}[.,]\d{3}$/, "unclear"],
  [/^\d+[.,]\d+$/, "own"],
  [/^\d{1,3}(\.\d{3})+,\d+$/, "comma"],
  [/^\d{1,3}(,\d{3})+\.\d+$/, "point"],
  [/^\d{1,3}(\.\d{3}){2,}$/, "comma"],
  [/^\d{1,3}(,\d{3}){2,}$/, "point"],
  [/^\d{1,3}(['’\u00a0\u202f ]\d{3})+[.,]\d+$/, "own"],
  [/^\d{1,3}(['’\u00a0\u202f]\d{3})+$/, "whole"],
  [/^\d+[.,]\d+[eE][-+]?\d+$/, "own"],
];
/** More digits than a number holds: an account or an article number, kept as it is. */
const DIGITS_MAX = 15;

/** `{ digits, unit, minus, style }` of a cell that writes a number, else null. */
function amountOf(text) {
  const found = AMOUNT.exec(text);
  if (!found) return null;
  const [, outer, before, inner, digits, after] = found;
  if ((before && after) || (outer && inner) || before === "%") return null;
  const mantissa = digits.replace(/[eE].*$/, "");
  if (mantissa.replace(/\D/g, "").replace(/^0+/, "").length > DIGITS_MAX)
    return null;
  const shape = SHAPES.find(([form]) => form.test(digits));
  if (!shape) return null;
  const style =
    shape[1] === "own"
      ? /,\d+(?:[eE]|$)/.test(digits)
        ? "comma"
        : "point"
      : shape[1];
  return {
    digits,
    unit: before || after || null,
    minus: (outer || inner) === "-",
    style,
  };
}

const LENGTHS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function isDay(year, month, day) {
  if (year < 1900 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= (month === 2 && !leap ? 28 : LENGTHS[month - 1]);
}

const YEAR_FIRST =
  /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?:[T ]00:00(?::00(?:\.0+)?)?)?$/;
const YEAR_LAST =
  /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})(?: 0?0:00(?::00(?:\.0+)?)?)?$/;

/** `{ year, a, b, order }`; `order` is `year-first`, `day-first`, `month-first`, `either` or `unclear`. */
function dayOf(text) {
  let found = YEAR_FIRST.exec(text);
  if (found) {
    const [year, a, b] = [found[1], found[3], found[4]].map(Number);
    return isDay(year, a, b) ? { year, a, b, order: "year-first" } : null;
  }
  found = YEAR_LAST.exec(text);
  if (!found) return null;
  const [a, b, year] = [found[1], found[3], found[4]].map(Number);
  const dayFirst = isDay(year, b, a);
  const monthFirst = isDay(year, a, b);
  if (!dayFirst && !monthFirst) return null;
  let order = "unclear";
  if (!monthFirst || (found[2] === "." && dayFirst)) order = "day-first";
  else if (!dayFirst) order = "month-first";
  // The same day either way says nothing and needs nothing.
  else if (a === b) order = "either";
  return { year, a, b, order };
}

const YEAR = /^(19|20)\d\d$/;
const YES_NO = /^(true|false)$/i;

// ---------------------------------------------------------------- a column

const newFacts = () => ({
  filled: 0,
  years: 0,
  text: 0,
  checks: 0,
  codes: 0,
  /** Of the whole numbers, those with a plus sign. */
  plus: 0,
  numbers: { whole: 0, comma: 0, point: 0, unclear: 0 },
  days: {
    "year-first": 0,
    "day-first": 0,
    "month-first": 0,
    either: 0,
    unclear: 0,
  },
  example: { number: null, day: null },
});

function look(facts, raw) {
  const text = raw.trim();
  if (!text) return;
  facts.filled += 1;
  if (YEAR.test(text)) facts.years += 1;
  if (CODE.test(text) && /^[-+]?\d+$/.test(text)) {
    facts.codes += 1;
    return;
  }
  const first = text.charCodeAt(0);
  // Words are most cells of most files, and need none of the patterns.
  if (first > 64 && first < 123 && !/\d/.test(text)) {
    if (YES_NO.test(text)) facts.checks += 1;
    else facts.text += 1;
    return;
  }
  const day = dayOf(text);
  if (day) {
    facts.days[day.order] += 1;
    if (day.order === "unclear") facts.example.day ??= plainText(text, 40);
    return;
  }
  const amount = amountOf(text);
  if (!amount) {
    facts.text += 1;
    return;
  }
  facts.numbers[amount.style] += 1;
  if (PLUS.test(text)) facts.plus += 1;
  if (amount.style === "unclear") facts.example.number ??= plainText(text, 40);
}

const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

/** `comma` or `point` when the cells that say it agree, `mixed`, or null when none says it. */
function pointOf({ comma, point }) {
  if (!comma && !point) return null;
  if (Math.max(comma, point) < (comma + point) * AGREE) return "mixed";
  return comma > point ? "comma" : "point";
}

const HOW = {
  comma: "with a comma before the decimals",
  point: "with a point before the decimals",
};

const READ_AS = {
  "day-first": "Its dates are read as day, month, year.",
  "month-first": "Its dates are read as month, day, year.",
};
const ORDER_NOT_ASKED =
  "The order of day and month was given for a column that does not ask for it.";

/**
 * How each column is read: `{ type, decimal, order, says }`. `orders`: what a person said about
 * the dates of a column that do not say it themselves, `Map<column, order>`; for any other column
 * the file is the one that knows, and an order is refused.
 */
function decide(columns, orders = new Map()) {
  const unasked = new Set(orders.keys());
  const enough = (facts, count) =>
    count > 0 && count >= facts.filled * COLUMN_THRESHOLDS.fit;
  const own = columns.map((facts) =>
    enough(facts, total(facts.numbers)) ? pointOf(facts.numbers) : null,
  );
  const said = new Set(own.filter((how) => how && how !== "mixed"));
  const others = said.size === 1 ? [...said][0] : null;
  const read = columns.map((facts, at) => {
    const as = (type, more = {}) => ({
      type,
      decimal: null,
      order: null,
      unclear: null,
      words: null,
      ...more,
    });
    if (enough(facts, facts.checks)) return as("check");
    if (enough(facts, total(facts.days))) {
      const { days } = facts;
      const dayFirst = days["day-first"];
      const monthFirst = days["month-first"];
      if (dayFirst && monthFirst)
        return as("text", {
          unclear: "dates-mixed",
          words:
            "Some of its dates write the day first and some the month, so it stays text.",
        });
      if (days.unclear && !dayFirst && !monthFirst) {
        const order = orders.get(at);
        unasked.delete(at);
        if (order) return as("date", { order, words: READ_AS[order] });
        return as("text", {
          unclear: "dates",
          words: `“${facts.example.day}” does not say which number is the day and which the month, and no other date of the column does, so it stays text.`,
        });
      }
      if (!dayFirst && !monthFirst)
        return as("date", { order: days["year-first"] ? "year-first" : null });
      return as("date", {
        order: dayFirst ? "day-first" : "month-first",
        words: READ_AS[dayFirst ? "day-first" : "month-first"],
      });
    }
    const numbers = total(facts.numbers);
    const written = facts.numbers.comma + facts.numbers.point;
    // One code among whole numbers makes them all codes; among amounts it is a stray.
    if (
      (facts.plus || (facts.codes && !facts.numbers.unclear)) &&
      !written &&
      enough(facts, numbers + facts.codes)
    )
      return as("text", {
        unclear: null,
        words: `Some of its numbers start with a ${facts.codes ? "zero" : "plus sign"}, so it stays text.`,
      });
    if (!enough(facts, numbers)) return as("text");
    let decimal = own[at];
    if (decimal === "mixed")
      return as("text", {
        unclear: "numbers-mixed",
        words:
          "Some of its numbers have a comma before the decimals and some a point, so it stays text.",
      });
    if (decimal)
      return as("number", {
        decimal,
        words: `Its numbers are read ${HOW[decimal]}.`,
      });
    if (!facts.numbers.unclear) return as("number");
    decimal = others;
    if (!decimal)
      return as("text", {
        unclear: "numbers",
        words: `“${facts.example.number}” can be a whole number in thousands or one with three decimals, and nothing else in the file says which, so it stays text.`,
      });
    return as("number", {
      decimal,
      unclear: "numbers",
      words: `“${facts.example.number}” can be a whole number in thousands or one with three decimals. It is read ${HOW[decimal]}, as the other columns are written.`,
    });
  });
  if (unasked.size) throw new ReadError(ORDER_NOT_ASKED);
  return read;
}

// ---------------------------------------------------------------- cells

const format = (code, kind, more = {}) =>
  Object.freeze({ code, kind, decimals: 0, grouping: false, ...more });
const GENERAL = format("General", "general");
const DAY = format("yyyy-mm-dd", "date");
const PERCENT = format("0.###############%", "percent");
const currencies = new Map(
  ["€", "$", "£", "¥", "CHF", "EUR", "USD", "GBP"].map((currency) => [
    currency,
    format(`#,##0.00 "${currency}"`, "currency", { currency, decimals: 2 }),
  ]),
);
const DAY_MS = 86_400_000;
const ZERO = Date.UTC(1899, 11, 30);
const two = (n) => String(n).padStart(2, "0");

/** The cell `raw` is in a column read as `how`; null for an empty one. */
function cellOf(raw, row, column, how) {
  if (!raw || !/\S/.test(raw)) return null;
  const words = {
    row,
    column,
    type: "text",
    value: raw,
    shown: raw,
    format: GENERAL,
  };
  if (how.type === "text") return words;
  const text = raw.trim();
  if (how.type === "check")
    return YES_NO.test(text)
      ? { ...words, type: "boolean", value: /^t/i.test(text), shown: text }
      : words;
  if (how.type === "date") {
    const day = dayOf(text);
    if (!day) return words;
    let [month, date] = [day.a, day.b];
    if (day.order !== "year-first" && day.order !== "either") {
      if (how.order === "year-first" || how.order === null) return words;
      // The order of the column, not the one this cell alone would allow.
      if (how.order === "day-first") [month, date] = [day.b, day.a];
      if (!isDay(day.year, month, date)) return words;
    }
    const value = `${String(day.year).padStart(4, "0")}-${two(month)}-${two(date)}`;
    const serial = Math.round(
      (Date.UTC(day.year, month - 1, date) - ZERO) / DAY_MS,
    );
    return { ...words, type: "date", value, day: value, serial, format: DAY };
  }
  if (CODE.test(text) && /^[-+]?\d+$/.test(text)) return words;
  const amount = amountOf(text);
  if (
    !amount ||
    ((amount.style === "comma" || amount.style === "point") &&
      amount.style !== how.decimal)
  )
    return words;
  const plain =
    how.decimal === "comma"
      ? amount.digits.replace(/[^\d,eE+-]/g, "").replace(",", ".")
      : amount.digits.replace(/[^\d.eE+-]/g, "");
  const size = Number(plain);
  if (!Number.isFinite(size)) return words;
  const value = amount.minus && size ? -size : size;
  if (amount.unit === "%")
    return {
      ...words,
      type: "number",
      value: Number((value / 100).toPrecision(15)),
      format: PERCENT,
    };
  return {
    ...words,
    type: "number",
    value,
    format: amount.unit ? currencies.get(amount.unit) : GENERAL,
  };
}

// ---------------------------------------------------------------- the file

/**
 * The first line names the columns unless it writes a number, a date or a yes or no itself. A
 * year is a name too, over a column that does not hold years.
 */
function hasHeader(first, columns, records) {
  if (records < 2 || !first.some((text) => text.trim())) return false;
  return first.every((text, at) => {
    const facts = newFacts();
    look(facts, text);
    if (facts.years) return columns[at].years * 2 < columns[at].filled;
    return facts.filled === 0 || facts.text === 1;
  });
}

const NO_PARTS = {
  date1904: false,
  names: [],
  externalLinks: [],
  macros: [],
  connections: false,
  embedded: [],
};
const failed = (error) => ({
  error,
  ...NO_PARTS,
  sheets: [],
  reading: null,
  readSheet: async () => ({ error, sheet: null }),
});
const sentence = (failure) => {
  if (failure instanceof ReadError) return failure.message;
  throw failure;
};

/** One full reading: the widths, the lines and what every column writes. */
function survey(bytes, how, limits) {
  const take = budget(limits);
  const columns = [];
  let first = null;
  let records = 0;
  for (const batch of batches(bytes, how))
    for (const record of batch) {
      if (!first) {
        first = record;
        records = 1;
        while (columns.length < record.length) columns.push(newFacts());
        continue;
      }
      records += 1;
      while (columns.length < record.length) columns.push(newFacts());
      let filled = 0;
      for (let at = 0; at < record.length; at += 1) {
        if (!record[at]) continue;
        filled += 1;
        look(columns[at], record[at]);
      }
      if (filled) take("maxCells", filled);
    }
  return { first, records, columns };
}

/**
 * The file as a workbook of one sheet with one Excel table over all of it; the same shape as
 * `openWorkbook` gives, and `reading`: `{ encoding, separator, header, columns }`.
 */
export async function openCsv(bytes, options = {}) {
  const limits = { ...XLSX_LIMITS, ...options };
  const name = options.sheetName || "Table";
  try {
    if (bytes.length > limits.maxTotalBytes) throw new ReadError(TOO_LARGE);
    const encoding = encodingOf(bytes);
    const how = { encoding, ...separatorOf(bytes, encoding) };
    const { first, records, columns } = survey(bytes, how, limits);
    if (!first || (records === 1 && !first.some((text) => text.trim())))
      throw new ReadError(EMPTY);
    const header = hasHeader(first, columns, records);
    if (!header)
      first.forEach((text, at) => {
        look(columns[at], text);
      });
    const read = decide(
      columns,
      new Map(
        (options.dateOrders ?? []).map(({ column, order }) => {
          if (!Object.hasOwn(READ_AS, order))
            throw new ReadError(ORDER_NOT_ASKED);
          return [column, order];
        }),
      ),
    );
    const facts = {
      name,
      index: 0,
      kind: "worksheet",
      state: "visible",
      hidden: false,
      used: { rows: records, columns: columns.length },
      frozen: null,
      hiddenRows: [],
      hiddenColumns: [],
      merged: [],
      tables: [
        {
          name: "csv",
          displayName: name,
          top: 0,
          left: 0,
          bottom: records - 1,
          right: columns.length - 1,
          headerRows: header ? 1 : 0,
          totalsRows: 0,
          autoFilter: null,
          columns: columns.map((_, at) => ({
            name: header ? (first[at] ?? "").trim() : "",
            totalsFunction: null,
          })),
        },
      ],
      autoFilter: null,
      validations: [],
      conditionalFormats: [],
      comments: [],
      hyperlinks: [],
      charts: [],
      pivotTables: [],
      images: [],
      shapes: [],
      printSetup: false,
    };
    return {
      error: null,
      ...NO_PARTS,
      sheets: [
        { name, index: 0, kind: "worksheet", state: "visible", hidden: false },
      ],
      reading: {
        encoding,
        separator: how.separator,
        header,
        columns: read.map(({ type: _type, ...rest }, column) => ({
          column,
          ...rest,
        })),
      },
      async readSheet(index, { batchRows = 1000, onRows } = {}) {
        if (index !== 0)
          return { error: "There is no such sheet.", sheet: null };
        if (!onRows) return { error: null, sheet: facts };
        let rows = [];
        let row = -1;
        for (const batch of batches(bytes, how))
          for (const record of batch) {
            row += 1;
            const cells = [];
            const heading = header && row === 0;
            for (let column = 0; column < record.length; column += 1) {
              const cell = cellOf(
                record[column],
                row,
                column,
                heading ? { type: "text" } : read[column],
              );
              if (cell) cells.push(cell);
            }
            if (!cells.length) continue;
            rows.push({ row, hidden: false, cells });
            if (rows.length < batchRows) continue;
            const full = rows;
            rows = [];
            if ((await onRows(full)) === false)
              return { error: null, sheet: facts };
          }
        if (rows.length) await onRows(rows);
        return { error: null, sheet: facts };
      },
    };
  } catch (failure) {
    return failed(sentence(failure));
  }
}

/** "budget-2027.csv" is "Budget 2027": the sheet, and so the table, is named after the file. */
function titleOf(fileName) {
  const words = plainText(
    String(fileName ?? "")
      .replace(/\.[A-Za-z0-9]{1,5}$/, "")
      .replace(/[-_]+/g, " "),
  );
  return words ? words[0].toUpperCase() + words.slice(1) : "Table";
}

/**
 * `{ plan, reading }`: the plan `analyseWorkbook` makes, and how the file was read (null when it
 * was not). `watch` may put its own reader around the file's, to count the rows that go by.
 */
export async function analyseCsv(bytes, options = {}) {
  let reading = null;
  const plan = await analyseWorkbook(bytes, {
    ...options,
    open: async (given, limits) => {
      const book = await openCsv(given, {
        ...limits,
        sheetName: titleOf(options.fileName),
        dateOrders: options.dateOrders,
      });
      reading = book.reading;
      return options.watch ? options.watch(book) : book;
    },
  });
  // The one table spans the file; nobody declared it.
  for (const table of plan.tables) table.declared = null;
  return { plan, reading };
}
