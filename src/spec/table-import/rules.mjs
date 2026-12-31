/**
 * DG-592: a workbook's drop-down lists and conditional formats as the table format knows them:
 * choices and colour rules. A rule that cannot be carried gets a reason in plain words. All text
 * of the file is read as data: references are matched by fixed patterns, never run. Pure.
 */
import { TABLE_LIMITS } from "../table-schema.mjs";
import { cellName, columnLetters, rangeOf } from "../xlsx/ranges.mjs";

export const RULE_THRESHOLDS = Object.freeze({
  /** Drop-down and conditional rules looked at on one sheet, and ranges of one rule. */
  rulesPerSheet: 1000,
  rangesPerRule: 20,
  /** Different places drop-down lists are read from. */
  listSources: 100,
  /** A colour with less saturation is grey. */
  grey: 0.15,
});
const T = RULE_THRESHOLDS;

/** `Sheet!A1` or `'My sheet'!A1` as `{ sheet, ref }`; `sheet` null without one. */
export function sheetReference(text) {
  if (text.startsWith("'")) {
    let at = text.indexOf("'", 1);
    while (at > 0 && text[at + 1] === "'") at = text.indexOf("'", at + 2);
    if (at < 0 || text[at + 1] !== "!") return null;
    return {
      sheet: text.slice(1, at).replaceAll("''", "'"),
      ref: text.slice(at + 2),
    };
  }
  const at = text.lastIndexOf("!");
  return at < 0
    ? { sheet: null, ref: text }
    : { sheet: text.slice(0, at), ref: text.slice(at + 1) };
}

/** A sheet's name as a reference writes it. */
export const sheetPrefix = (name) =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
    ? name
    : `'${name.replaceAll("'", "''")}'`;

const nameKey = (sheet, name) =>
  JSON.stringify([sheet, String(name).toLowerCase()]);

/** The workbook's defined names by lower-case name, local ones under their sheet. */
export const namesByKey = (names) =>
  new Map(names.map((item) => [nameKey(item.sheet, item.name), item.formula]));

/**
 * Where a list's source points: `{ sheet, top, bottom, left, right, ref }` with `sheet` an
 * index, or `{ reason }`. Names are followed at most five deep, so none can loop.
 */
export function listSource(source, sheetIndex, sheets, names) {
  let text = String(source).replace(/^=/, "").trim();
  const own = sheets[sheetIndex];
  const seen = new Set();
  for (let depth = 0; depth < 5; depth += 1) {
    const local = nameKey(own.name, text);
    const key = names.has(local) ? local : nameKey(null, text);
    if (!names.has(key) || seen.has(key)) break;
    seen.add(key);
    text = String(names.get(key)).replace(/^=/, "").trim();
  }
  const found = sheetReference(text);
  const range = found && rangeOf(found.ref);
  if (!range)
    return { reason: "Its choices come from something Atlas cannot follow." };
  const wanted = found.sheet?.toLowerCase();
  const sheet =
    wanted === undefined
      ? sheetIndex
      : sheets.findIndex((item) => item.name.toLowerCase() === wanted);
  if (sheet < 0)
    return { reason: "Its choices are on a sheet that is not there." };
  const area = {
    sheet,
    top: Math.min(range.top, range.bottom),
    bottom: Math.max(range.top, range.bottom),
    left: Math.min(range.left, range.right),
    right: Math.max(range.left, range.right),
  };
  area.ref = `${sheetPrefix(sheets[sheet].name)}!${cellName(area.top, area.left)}:${cellName(area.bottom, area.right)}`;
  return area;
}

/** The values as choices, `{ values: Set }`, or `{ reason }` when the format cannot hold them. */
export function asChoices(values) {
  const found = new Set();
  const folded = new Set();
  for (const value of values) {
    const text = String(value).trim();
    // Choices differ in more than case.
    if (!text || folded.has(text.toLowerCase())) continue;
    if (text.length > TABLE_LIMITS.label)
      return { reason: "A choice is longer than 200 characters." };
    found.add(text);
    folded.add(text.toLowerCase());
    if (found.size > TABLE_LIMITS.options)
      return { reason: "It has more than 200 choices." };
  }
  return found.size
    ? { values: found }
    : { reason: "Its list of choices is empty." };
}

// ---------------------------------------------------------------- colour rules

const MEANINGS = [
  ["attention", 0],
  ["watch", 45],
  ["good", 130],
  ["note", 215],
];
const WORDS = new Map([
  ["attention", "Needs attention"],
  ["watch", "To watch"],
  ["good", "Good"],
  ["note", "Note"],
]);

function hueOf(rgb) {
  if (!/^#[0-9A-Fa-f]{6}$/.test(rgb ?? "")) return null;
  const [r, g, b] = [1, 3, 5].map(
    (at) => parseInt(rgb.slice(at, at + 2), 16) / 255,
  );
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const spread = max - min;
  const light = (max + min) / 2;
  if (!spread || spread / (1 - Math.abs(2 * light - 1)) < T.grey) return null;
  const sector =
    max === r
      ? ((g - b) / spread + 6) % 6
      : max === g
        ? (b - r) / spread + 2
        : (r - g) / spread + 4;
  return sector * 60;
}

const apart = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

/**
 * The tone nearest to a look's fill, or its text colour without one: one of the four meanings,
 * or `chart-1` to `chart-8` when `palette` (the theme's chart colours, as `#RRGGBB`) holds a
 * nearer hue. Null for black, white and grey.
 */
export function toneOf(style, palette = []) {
  const hue = hueOf(style?.fill?.rgb) ?? hueOf(style?.color?.rgb);
  if (hue === null) return null;
  let best = null;
  let distance = Infinity;
  const tones = [
    ...MEANINGS,
    ...palette.slice(0, 8).map((rgb, at) => [`chart-${at + 1}`, hueOf(rgb)]),
  ];
  for (const [tone, other] of tones)
    if (other !== null && apart(hue, other) < distance) {
      best = tone;
      distance = apart(hue, other);
    }
  return best;
}

const COLOUR_NAMES = [
  [20, "Red"],
  [45, "Orange"],
  [70, "Yellow"],
  [170, "Green"],
  [260, "Blue"],
  [330, "Purple"],
  [361, "Red"],
];
/** "Red fill", "Green text": how the file showed it. */
function lookWords(style) {
  const fill = hueOf(style?.fill?.rgb);
  const hue = fill ?? hueOf(style?.color?.rgb);
  const name = COLOUR_NAMES.find(([until]) => hue < until)[1];
  return `${name} ${fill === null ? "text" : "fill"}`;
}

const LITERAL = String.raw`(TODAY\(\)(?:\+7)?|"(?:[^"]|"")*"|-?\d{1,15}(?:\.\d{1,15})?)`;
const WHOLE_LITERAL = new RegExp(`^${LITERAL}$`, "i");
const COMPARISON = new RegExp(
  `^(\\$?)([A-Z]{1,3})(\\$?)(\\d{1,7}) ?(<>|<=|>=|=|<|>) ?${LITERAL}$`,
  "i",
);
const BLANK_TEST = /^ISBLANK\((\$?)([A-Z]{1,3})(\$?)(\d{1,7})\)$/i;

const OPERATORS = new Map([
  ["lessThan", "<"],
  ["greaterThan", ">"],
  ["equal", "="],
  ["notEqual", "<>"],
  ["lessThanOrEqual", "<="],
  ["greaterThanOrEqual", ">="],
]);

const NOT_CARRIED = new Map([
  ["colorScale", "Atlas has no colour scales."],
  ["dataBar", "Atlas has no bars inside cells."],
  ["iconSet", "Atlas has no icons in cells."],
  ["top10", "Atlas cannot colour the highest or lowest values."],
  ["aboveAverage", "Atlas cannot colour values against the average."],
  ["duplicateValues", "Atlas cannot colour repeated values."],
  ["uniqueValues", "Atlas cannot colour values that occur once."],
  ["timePeriod", "Atlas has no condition for a period of time."],
  ["notContainsText", "Atlas has no “does not contain” condition."],
  ["beginsWith", "Atlas has no “begins with” condition."],
  ["endsWith", "Atlas has no “ends with” condition."],
  ["notContainsBlanks", "Atlas has no “is not empty” condition."],
  ["containsErrors", "Atlas cannot colour errors."],
  ["notContainsErrors", "Atlas cannot colour errors."],
]);
const NO_OR_EQUAL = "Atlas has no “or equal” or “between” condition.";
const TOO_HARD = "Its condition is a formula Atlas cannot follow.";

const serialDay = (serial, date1904) =>
  new Date(
    (date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)) +
      serial * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);

/** An operator and a literal as `{ op, value }` for a column, or `{ reason }`. */
function condition(operator, literal, column, date1904) {
  if (operator === "<=" || operator === ">=") return { reason: NO_OR_EQUAL };
  const found = WHOLE_LITERAL.exec(literal ?? "")?.[1];
  if (found === undefined) return { reason: TOO_HARD };
  const { type } = column;
  const quoted = found.startsWith('"');
  let value = quoted ? found.slice(1, -1).replaceAll('""', '"') : found;
  if (/^TODAY/i.test(found)) {
    if (type !== "date") return { reason: TOO_HARD };
    value = found.includes("+") ? "week" : "today";
  } else if (type === "date" && !quoted) {
    // A date column holds whole days: a time of day would never compare.
    if (!/^\d{1,6}(\.0+)?$/.test(found))
      return { reason: "It compares a date with something that is not a day." };
    value = serialDay(Number(found), date1904);
  } else if (type === "date" && /^\d{1,6}$/.test(value))
    value = serialDay(Number(value), date1904);
  else if (!quoted && column.scale === 100)
    // Percentages are kept a hundred times larger than the file saves them.
    value = String(Number((Number(found) * 100).toPrecision(15)));
  if (value === "")
    return operator === "="
      ? { op: "empty", value: null }
      : { reason: "Atlas has no “is not empty” condition." };
  if (value.length > TABLE_LIMITS.label) return { reason: TOO_HARD };
  if (operator === "=") return { op: "is", value };
  if (operator === "<>") return { op: "isNot", value };
  if (type === "date")
    return { op: operator === "<" ? "before" : "after", value };
  if (type !== "number" || quoted)
    return { reason: "Atlas compares only numbers and dates by size." };
  return { op: operator === "<" ? "below" : "above", value };
}

const OP_WORDS = new Map([
  ["is", "is"],
  ["isNot", "is not"],
  ["has", "contains"],
  ["above", "is above"],
  ["below", "is below"],
  ["before", "is before"],
  ["after", "is after"],
  ["empty", "is empty"],
]);

/** The columns a format's ranges touch over the rows `first`..`last`. */
function reach(format, { first, last, columns }) {
  const touched = new Set();
  let top = null;
  let whole = true;
  for (const range of format.ranges.slice(0, T.rangesPerRule)) {
    const from = Math.min(range.top, range.bottom);
    const to = Math.max(range.top, range.bottom);
    const left = Math.min(range.left, range.right);
    const right = Math.max(range.left, range.right);
    if (to < first || from > last) continue;
    const own = columns.filter((c) => c.column >= left && c.column <= right);
    if (!own.length) continue;
    for (const column of own) touched.add(column);
    top ??= from;
    if (from > first || to < last) whole = false;
  }
  return { covered: columns.filter((c) => touched.has(c)), top, whole };
}

/**
 * What a format tests: `{ operator, literal, subject }`, `subject` the column it looks at or
 * null when each cell is tested by itself. Or `{ reason }`.
 */
function testOf(format, { columns }, top, covered) {
  if (format.type === "containsText") return { operator: "has" };
  if (format.type === "cellIs") {
    const operator = OPERATORS.get(format.operator);
    return operator
      ? { operator, literal: format.formulas[0], subject: null }
      : { reason: NO_OR_EQUAL };
  }
  if (format.type !== "expression" && format.type !== "containsBlanks")
    return { reason: TOO_HARD };
  if (format.type === "containsBlanks")
    return { operator: "blank", subject: null };
  const text = format.formulas[0] ?? "";
  const compared = COMPARISON.exec(text);
  const match = compared ?? BLANK_TEST.exec(text);
  if (!match) return { reason: TOO_HARD };
  const [, sameColumn, letters, fixedRow, row] = match;
  // The row must move with the row it colours.
  if (fixedRow || Number(row) - 1 !== top) return { reason: TOO_HARD };
  const subject = columns.find(
    (c) => columnLetters(c.column) === letters.toUpperCase(),
  );
  if (!subject) return { reason: "It depends on a cell outside the table." };
  if (!sameColumn && covered.length > 1) return { reason: TOO_HARD };
  return {
    operator: compared ? compared[5] : "blank",
    literal: compared?.[6],
    subject,
  };
}

/** One rule of the table format for `column`, with its words, or `{ reason }`. */
function ruleFor(format, test, column, tone, scope, date1904) {
  let next;
  if (test.operator === "has") {
    const value = String(format.text ?? "");
    next =
      value && value.length <= TABLE_LIMITS.label
        ? { op: "has", value }
        : { reason: TOO_HARD };
  } else if (test.operator === "blank") next = { op: "empty", value: null };
  else next = condition(test.operator, test.literal, column, date1904);
  if (next.reason) return next;
  const rule = { key: column.key, op: next.op, tone, scope };
  if (next.value !== null) rule.value = next.value;
  const holds = `${OP_WORDS.get(next.op)}${next.value === null ? "" : ` ${next.value}`}`;
  const meaning = WORDS.get(tone) ?? `Chart colour ${tone.slice(6)}`;
  return {
    rule,
    words: `Colour rule: ${column.label} ${holds}, ${meaning}, the ${scope}`,
    source: `${lookWords(format.style)} when ${scope === "cell" ? "the cell" : column.label} ${holds}`,
  };
}

/**
 * The colour rules of one conditional format over a table. `table`: `{ columns, first, last }`
 * with each column's `column`, `key`, `label`, `type` and `scale`. Gives `null` when the format
 * does not touch the table, `{ ref, reason }`, or `{ ref, rules }`.
 */
export function colourRules(format, table, { palette, date1904 } = {}) {
  const { first, last, columns } = table;
  const { covered, top, whole } = reach(format, table);
  if (!covered.length) return null;
  const ref = `${columnLetters(covered[0].column)}${first + 1}:${columnLetters(covered.at(-1).column)}${last + 1}`;
  const fail = (reason) => ({ ref, reason });
  if (NOT_CARRIED.has(format.type)) return fail(NOT_CARRIED.get(format.type));
  if (format.extension)
    return fail("Excel keeps its look in a newer form Atlas does not read.");
  if (format.ranges.length > T.rangesPerRule)
    return fail("It names more than 20 ranges.");
  if (!whole) return fail("It colours only part of the rows.");
  const tone = toneOf(format.style, palette);
  if (!tone) return fail("It uses no colour Atlas can match to a meaning.");
  const test = testOf(format, table, top, covered);
  if (test.reason) return fail(test.reason);

  const { subject } = test;
  const make = (column, scope) =>
    ruleFor(format, test, column, tone, scope, date1904);
  let rules;
  if (!subject)
    rules = covered
      .slice(0, TABLE_LIMITS.colours + 1)
      .map((column) => make(column, "cell"));
  else if (covered.length === 1 && covered[0] === subject)
    rules = [make(subject, "cell")];
  else if (covered.length === columns.length) rules = [make(subject, "row")];
  else return fail("It colours some columns by the value of another.");
  const bad = rules.find((item) => item.reason);
  return bad ? fail(bad.reason) : { ref, rules };
}
