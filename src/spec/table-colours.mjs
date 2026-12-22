/**
 * DG-586: the colour rules of a table (`colours`), read the same way everywhere a table shows
 * (the sheet, an opened row, later a document's table and a download). Pure.
 *
 * The first rule that holds for a row decides its colour, so the order of the rules counts. A rule
 * colours the row or its own cell; the tone is a meaning, never a colour: the theme draws it.
 * Conditions hold as the rows API's filters do (server/managed/table-rows.mjs), on the values as
 * the API answers them: an empty cell holds "is empty" and "is not"; a cell with several values
 * holds a condition when one of them does ("is not": when none does); a value that does not fit
 * its column, could not be worked out, or comes from a table the reader cannot open holds none.
 */

/** The days a date condition may name instead of a date, with how far they are from today. */
export const COLOUR_DAYS = Object.freeze({ today: 0, week: 7 });

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n, width = 2) => String(n).padStart(width, "0");

/** The calendar day of `now` where the reader is, as the cells hold days. */
export const localDay = (now) =>
  `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

/** The ISO day `days` after the ISO day `day`. */
function dayAfter(day, days) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** What a rule's date value stands for: a named day, or the date as written. */
const dayOf = (value, today) =>
  Object.hasOwn(COLOUR_DAYS, value)
    ? dayAfter(today, COLOUR_DAYS[value])
    : value;

const numberOf = (value) =>
  value.trim() === "" ? Number.NaN : Number(value.trim());

/** Whether one plain value holds the condition (never "empty", never "is not"). */
function valueHolds(cell, op, value, today) {
  if (typeof cell === "number") {
    const other = numberOf(value);
    if (Number.isNaN(other)) return false;
    if (op === "above") return cell > other;
    if (op === "below") return cell < other;
    return op === "is" && cell === other;
  }
  if (typeof cell === "boolean") return op === "is" && String(cell) === value;
  if (typeof cell !== "string") return false;
  if (op === "has")
    return value !== "" && cell.toLowerCase().includes(value.toLowerCase());
  if (ISO_DAY.test(cell)) {
    const day = dayOf(value, today);
    if (op === "is") return cell === day;
    if (!ISO_DAY.test(day)) return false;
    if (op === "before") return cell < day;
    if (op === "after") return cell > day;
    return false;
  }
  return op === "is" && cell === value;
}

const isEmpty = (cell) =>
  cell === undefined ||
  cell === null ||
  cell === "" ||
  (Array.isArray(cell) && cell.length === 0);

/** One entry of a cell as a plain value: a linked row by its name; undefined when it has none. */
const plainOf = (entry) =>
  entry !== null && typeof entry === "object" ? entry.text : entry;

/** Whether the condition `{key, op, value}` holds for its cell. `me`: the reader, for "@me". */
export function colourHolds(rule, cell, { today, me = null }) {
  const empty = isEmpty(cell);
  if (rule.op === "empty") return empty;
  if (empty) return rule.op === "isNot";
  // A value that does not fit, or an error: nothing is said about it.
  if (!Array.isArray(cell) && typeof cell === "object") return false;
  let value = String(rule.value ?? "");
  if (value === "@me") {
    if (me === null) return false;
    value = me.toLowerCase();
  }
  const values = (Array.isArray(cell) ? cell : [cell]).map(plainOf);
  const op = rule.op === "isNot" ? "is" : rule.op;
  const any = values.some((one) => valueHolds(one, op, value, today));
  return rule.op === "isNot" ? !any : any;
}

/** The first of `rules` that holds for a row's `cells`, or null. */
export function colourRuleFor(rules, cells, where) {
  for (const rule of rules)
    if (colourHolds(rule, cells[rule.key], where)) return rule;
  return null;
}
