/**
 * DG-592: one column of a found table. Cells are fed in as they are read and only counts and a
 * few samples are kept, so a column of a million rows costs what a column of ten does. Then its
 * type, unit, choices and formula, and how one cell becomes a table value. Pure.
 */
import { plainNumber } from "../xlsx/formats.mjs";
import { compileFormula, renderFormula } from "../xlsx/formula-text.mjs";
import { cellName, columnLetters } from "../xlsx/ranges.mjs";
import { TABLE_LIMITS } from "../table-schema.mjs";

export const COLUMN_THRESHOLDS = Object.freeze({
  /** The share of filled cells one type needs; below it a mixed column is text. */
  fit: 0.8,
  /** The share of a column's rows a drop-down list must cover to make it a choice. */
  listCover: 0.5,
  /** The share of filled cells that hold a formula for a formula column. */
  formulaShare: 0.5,
  /** Cells listed as not fitting, and as differing from the column's formula. */
  samples: 50,
  /** Saved values of formula cells kept per column, and in one workbook. */
  savedPerColumn: 1000,
  savedInWorkbook: 20_000,
  /** Drop-down lists looked at over one column. */
  listsPerColumn: 20,
});
const T = COLUMN_THRESHOLDS;

/** Control characters out, white space as one space, at most `max` characters. */
export function plainText(value, max = TABLE_LIMITS.label) {
  const clean = String(value ?? "")
    .slice(0, max * 4)
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** `name`, or `name 2`, `name 3`: the first that `taken` (lower case) does not hold. */
export function unique(name, taken, counts, max = TABLE_LIMITS.label) {
  const base = name.toLowerCase();
  let next = name;
  let n = counts.get(base) ?? 1;
  while (taken.has(next.toLowerCase())) {
    n += 1;
    next = `${name.slice(0, max - String(n).length - 1)} ${n}`;
  }
  counts.set(base, n);
  taken.add(next.toLowerCase());
  return next;
}

/** A column key of the table format made from a label; never a name every object has. */
export function columnKey(label, taken, counts) {
  let base = label
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join("_")
    .slice(0, 48);
  if (!/^[a-z]/.test(base)) base = base ? `c_${base}` : "column";
  if (base in {} || base === "prototype") base = `${base}_column`;
  let next = base;
  let n = counts.get(base) ?? 1;
  while (taken.has(next)) next = `${base}_${(n += 1)}`;
  counts.set(base, n);
  taken.add(next);
  return next;
}

export const isBlank = (cell) =>
  cell.type === "empty" || (cell.type === "text" && !/\S/.test(cell.value));

/** A number written with leading zeros (`000000`, `000-00-0000`) is an identifier. */
const padded = (format) =>
  /^0[0\- ]*0$/.test(String(format.code ?? "").replaceAll("\\", ""));

/** The part of a day a saved date carries, in whole seconds. */
const secondsInDay = (serial) => Math.round(serial * 86_400) % 86_400;

const two = (n) => String(n).padStart(2, "0");

/** Days as `h:mm:ss`, the hours counting on past a day, thousandths when there are any. */
function clockText(days) {
  const ms = Math.round(Math.abs(days) * 86_400_000);
  const seconds = Math.floor(ms / 1000);
  const rest = ms % 1000;
  return `${days < 0 ? "-" : ""}${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}${rest ? `.${String(rest).padStart(3, "0")}` : ""}`;
}

/** What a filled cell holds, in the table's words: number, date, check, text or error. */
export function cellKind(cell) {
  if (cell.type === "number")
    return padded(cell.format) || cell.format.kind === "duration"
      ? "text"
      : "number";
  if (cell.type === "date")
    // A time of day, or a day with a time, would lose it in a date column.
    return /^\d{4}-\d{2}-\d{2}(T00:00(:00(\.0+)?)?)?$/.test(cell.value) &&
      !secondsInDay(cell.serial)
      ? "date"
      : "text";
  if (cell.type === "boolean") return "check";
  return cell.type === "error" ? "error" : "text";
}

/**
 * A cell as words, whole: what a text column takes. The saved value, never what the format
 * rounds or hides; only an identifier is taken as it is shown.
 */
export function cellText(cell) {
  if (cell.type === "empty") return "";
  if (cell.type === "text") return String(cell.value);
  if (cell.type === "date") {
    // A time-of-day format over a day or more still holds the days. From day 367 (1901 on)
    // it is a date and keeps it; below that it is a length of time and keeps its hours.
    const days =
      cell.format.kind === "time"
        ? Math.floor(Math.round(cell.serial * 86_400) / 86_400)
        : 0;
    if (days >= 367) return `${cell.day} ${cell.value}`;
    if (days >= 1) return clockText(cell.serial);
    const time = cell.value.length === 10 && secondsInDay(cell.serial);
    return time
      ? `${cell.value} ${clockText(time / 86_400)}`
      : cell.value.replace("T", " ");
  }
  if (cell.type !== "number" || padded(cell.format)) return String(cell.shown);
  if (cell.format.kind === "duration") return clockText(cell.value);
  const unit = unitOf(cell.format);
  if (unit === "%")
    return `${plainNumber(Number((cell.value * 100).toPrecision(15)))}%`;
  return unit ? `${plainNumber(cell.value)} ${unit}` : plainNumber(cell.value);
}

/** A comma after the last digit divides what is shown by a thousand. */
const SCALED = /[0#?],+(?![0#?,])/;

/** The unit a number's format writes; "%" also means the saved value is a hundredth. */
function unitOf(format) {
  if (format.kind === "percent") return "%";
  const bare = String(format.code ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
  // "k" beside a divided number is not the unit of the saved one.
  const unit = SCALED.test(bare) ? null : format.unit;
  return plainText(
    [format.currency, unit].filter(Boolean).join(" "),
    TABLE_LIMITS.unit,
  );
}

const sample = (cell) => ({
  ref: cellName(cell.row, cell.column),
  value: plainText(cellText(cell), 200),
});

/** `lists`: the drop-down lists over this column, `{ top, bottom, values: Set }`. */
export function newColumn(column, lists = []) {
  return {
    column,
    lists,
    filled: 0,
    kinds: new Map(),
    units: new Map(),
    zeroUnits: new Set(),
    /** For each list, the cells it does not offer. */
    misses: lists.map(() => ({ count: 0, cells: [] })),
    firstFilled: null,
    lastFilled: null,
    long: 0,
    sum: 0,
    numbers: 0,
    formula: null,
    typed: { count: 0, cells: [] },
  };
}

const keep = (into, item) => {
  into.count += 1;
  if (into.cells.length < T.samples) into.cells.push(item);
};

/** Feeds one cell; `budget.saved` counts the saved formula values of the workbook. */
export function addCell(column, cell, budget) {
  const blank = isBlank(cell);
  if (cell.formula) addFormula(column, cell, budget);
  else if (!blank) keep(column.typed, { ...sample(cell), formula: null });
  if (blank) return;
  column.filled += 1;
  column.firstFilled = Math.min(column.firstFilled ?? cell.row, cell.row);
  column.lastFilled = Math.max(column.lastFilled ?? cell.row, cell.row);
  const kind = cellKind(cell);
  let found = column.kinds.get(kind);
  if (!found) column.kinds.set(kind, (found = { count: 0, cells: [] }));
  keep(found, sample(cell));
  if (kind === "number") {
    column.sum += cell.value;
    column.numbers += 1;
    const unit = unitOf(cell.format);
    // A zero means the same in every unit. A handful is enough to know the units differ.
    if (cell.value === 0) {
      if (column.zeroUnits.size < 2) column.zeroUnits.add(unit);
    } else if (column.units.size < 8 || column.units.has(unit))
      column.units.set(unit, (column.units.get(unit) ?? 0) + 1);
  }
  if (cell.type === "text" && cell.value.length > TABLE_LIMITS.cellCharacters)
    column.long += 1;
  if (!column.lists.length) return;
  const text = cellText(cell).trim();
  // Counted over every row: a value the column's choices lack does not fit anywhere.
  column.lists.forEach((list, at) => {
    if (!list.values.has(text)) keep(column.misses[at], sample(cell));
  });
}

/** A function that adds up, counts or averages the rows of another place. */
const CONDITIONAL_SUM = /(^|[^A-Za-z0-9_.])(SUMIFS?|COUNTIFS?|AVERAGEIFS?)\(/i;

function addFormula(column, cell, budget) {
  const { text, externals } = cell.formula;
  let own = column.formula;
  if (!own) {
    own = column.formula = {
      text,
      row: cell.row,
      at: cellName(cell.row, cell.column),
      parts: compileFormula(text),
      cells: 0,
      other: { count: 0, cells: [] },
      externals: false,
      otherSheets: false,
      addsUp: false,
      saved: [],
      savedComplete: true,
    };
  }
  own.cells += 1;
  if (externals) own.externals = true;
  if (text.includes("!")) {
    own.otherSheets = true;
    if (!own.addsUp && CONDITIONAL_SUM.test(text)) own.addsUp = true;
  }
  if (
    cell.row !== own.row &&
    renderFormula(own.parts, cell.row - own.row, 0) !== text
  )
    keep(own.other, { ...sample(cell), formula: text });
  if (own.saved.length < T.savedPerColumn && budget.saved < T.savedInWorkbook) {
    budget.saved += 1;
    own.saved.push({
      ref: cellName(cell.row, cell.column),
      type: cell.type,
      value:
        typeof cell.value === "string"
          ? cell.value.slice(0, TABLE_LIMITS.cellCharacters)
          : (cell.value ?? null),
    });
  } else own.savedComplete = false;
}

export const isFormulaColumn = (column) =>
  column.formula !== null &&
  column.formula.cells >= column.filled * T.formulaShare;

const DOMINANT = ["number", "date", "check"];
const countOf = (column, kind) => column.kinds.get(kind)?.count ?? 0;

/** Row numbers of an A1 reference, for putting samples in reading order. */
const rowOf = (item) => Number(/\d+$/.exec(item.ref)[0]);
const inOrder = (cells) =>
  cells.sort((a, b) => rowOf(a) - rowOf(b)).slice(0, T.samples);

/** The filled cells that are not of `type`. */
function others(column, type) {
  let count = 0;
  const cells = [];
  for (const [kind, found] of column.kinds) {
    if (kind === type) continue;
    count += found.count;
    cells.push(...found.cells);
  }
  return { count, cells: inOrder(cells) };
}

const sameValues = (a, b) =>
  a === b || (a.size === b.size && [...a].every((value) => b.has(value)));

/** The lists over some of the rows `first`..`last`. */
const listsOver = (column, first, last) =>
  first === null
    ? []
    : column.lists.filter((item) => item.bottom >= first && item.top <= last);

/** The list that makes the column a choice: its ranges cover enough of those rows. */
function listFor(column, over, first, last) {
  const covered = new Map();
  for (const item of over) {
    const rows = Math.min(item.bottom, last) - Math.max(item.top, first) + 1;
    covered.set(item.values, (covered.get(item.values) ?? 0) + rows);
  }
  const wanted = (last - first + 1) * T.listCover;
  const found = over.find((item) => covered.get(item.values) >= wanted);
  return found && column.lists.indexOf(found);
}

/**
 * The column as the result says it. `rows`: the first and last data row; `notes` receives
 * `{ code, count? }` for what could not be carried.
 */
export function finishColumn(column, rows, notes) {
  const found = {
    column: column.column,
    letter: columnLetters(column.column),
    type: "text",
    unit: null,
    scale: 1,
    options: null,
    fallback: null,
    unfit: { count: 0, cells: [] },
    filled: column.filled,
    formula: null,
  };
  let dominant = "text";
  let most = 0;
  for (const kind of DOMINANT)
    if (countOf(column, kind) > most) {
      dominant = kind;
      most = countOf(column, kind);
    }
  const over = listsOver(column, rows.first, rows.last);
  const at = listFor(column, over, rows.first, rows.last);
  if (over.length && column.filled) {
    if (at === undefined) notes.push({ code: "list-cover" });
    else if (
      over.some((item) => !sameValues(item.values, column.lists[at].values))
    )
      notes.push({ code: "several-lists" });
  }
  if (at !== undefined) {
    found.type = "choice";
    found.options = [...column.lists[at].values];
    found.unfit = column.misses[at];
  } else if (most && most >= column.filled * T.fit) {
    found.type = dominant;
    found.unfit = others(column, dominant);
  } else if (most) {
    // Mixed: everything is kept as text, and the cells beside the commonest kind are named.
    found.fallback = dominant;
    found.unfit = others(
      column,
      most >= countOf(column, "text") ? dominant : "text",
    );
  } else if (column.kinds.has("error")) found.unfit = others(column, "text");
  if (found.type === "number") {
    // Zeros decide only where the column holds nothing else.
    const units = column.units.size
      ? [...column.units.keys()]
      : [...column.zeroUnits];
    if (units.length === 1) {
      found.unit = units[0] || null;
      if (units[0] === "%") found.scale = 100;
    } else if (units.length > 1)
      notes.push({
        code: units.includes("%") ? "mixed-percent" : "mixed-units",
      });
  }
  if (column.long) notes.push({ code: "long-text", count: column.long });
  if (isFormulaColumn(column)) {
    const own = column.formula;
    found.formula = {
      text: own.text,
      at: own.at,
      cells: own.cells,
      others: own.other.count,
      exceptions: {
        count: own.other.count + column.typed.count,
        cells: inOrder([...own.other.cells, ...column.typed.cells]),
      },
      externals: own.externals,
      otherSheets: own.otherSheets,
      saved: own.saved,
      savedComplete: own.savedComplete,
      translation: null,
    };
  }
  return found;
}

/**
 * One cell of an imported row for a column of the result: `{ value, fits }`. A value that does
 * not fit is kept as typed (`fits: false`); an empty cell is `null`.
 */
export function importValue(cell, column) {
  if (!cell || isBlank(cell)) return { value: null, fits: true };
  const kind = cellKind(cell);
  const asTyped = (fits) => ({ value: cellText(cell), fits });
  if (column.type === "text") return asTyped(true);
  if (column.type === "choice") {
    const text = cellText(cell).trim();
    return { value: text, fits: column.options.includes(text) };
  }
  if (kind !== column.type) return asTyped(false);
  if (kind === "number")
    return {
      value: Number((cell.value * column.scale).toPrecision(15)),
      fits: true,
    };
  if (kind === "date") return { value: cell.value.slice(0, 10), fits: true };
  return { value: cell.value, fits: true };
}
