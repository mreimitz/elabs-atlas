/**
 * DG-585: the grid's row actions the library does not offer, as plain values (React free): where
 * a row made below another goes (Shift+Enter, Duplicate), the cells a copy takes, and the
 * condition "Show only" adds from a cell. The words are the prototype's (RS-45, `editor.jsx`).
 */
import { isEditableColumn } from "./table-cell-editors";
import type { TableColumn, TableRow } from "./table-client";
import { isMarkedCell } from "./table-paste";
import { MAX_VALUE_LENGTH, type ViewFilter } from "./table-view-state";

/** The rows API refuses a position longer than this (`routes/table-rows.mjs`). */
export const MAX_POSITION_LENGTH = 64;
const DECIMAL = /^-?\d{1,64}(?:\.\d{1,64})?$/;

function parseDecimal(text: string): { value: bigint; scale: number } | null {
  if (!DECIMAL.test(text)) return null;
  const negative = text.startsWith("-");
  const [whole = "", fraction = ""] = text.replace("-", "").split(".");
  const value = BigInt(whole + fraction) * (negative ? -1n : 1n);
  return { value, scale: fraction.length };
}

function formatDecimal(value: bigint, scale: number): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value)
    .toString()
    .padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale).replace(/0+$/, "");
  const text = fraction ? `${whole}.${fraction}` : whole;
  return negative && text !== "0" ? `-${text}` : text;
}

/**
 * A position strictly between `before` and `after` (either null for an end), exact, as the
 * server's `positionBetween` computes it. Null when there is none the server would take (an
 * unreadable neighbour, neighbours out of order, or a result longer than the API allows): the
 * row then goes without a position, after the last row.
 */
export function positionBetween(
  before: string | null,
  after: string | null,
): string | null {
  if (before === null && after === null) return "1";
  const a = before === null ? null : parseDecimal(before);
  const b = after === null ? null : parseDecimal(after);
  if ((before !== null && !a) || (after !== null && !b)) return null;
  let text: string;
  if (!a && b) text = formatDecimal(b.value - 10n ** BigInt(b.scale), b.scale);
  else if (a && !b)
    text = formatDecimal(a.value + 10n ** BigInt(a.scale), a.scale);
  else if (a && b) {
    const scale = Math.max(a.scale, b.scale);
    const low = a.value * 10n ** BigInt(scale - a.scale);
    const high = b.value * 10n ** BigInt(scale - b.scale);
    if (low >= high) return null;
    const sum = low + high;
    text =
      sum % 2n === 0n
        ? formatDecimal(sum / 2n, scale)
        : formatDecimal(sum * 5n, scale + 1);
  } else return null;
  return text.length <= MAX_POSITION_LENGTH ? text : null;
}

/**
 * The position for a row made right below `source`: between it and the loaded row whose position
 * comes next. With no loaded row after it, halfway to the next whole step, so a row on a page not
 * loaded yet (most often at the next whole number) still comes after it. Null when the source has
 * no position or none fits.
 */
export function positionBelow(
  source: TableRow,
  rows: readonly TableRow[],
): string | null {
  if (source.position === undefined) return null;
  const at = parseDecimal(source.position);
  if (!at) return null;
  let next: string | null = null;
  let nextValue: { value: bigint; scale: number } | null = null;
  for (const row of rows) {
    if (row.position === undefined || row.id === source.id) continue;
    const p = parseDecimal(row.position);
    if (!p) continue;
    const scale = Math.max(p.scale, at.scale);
    const lift = (d: { value: bigint; scale: number }, to: number) =>
      d.value * 10n ** BigInt(to - d.scale);
    if (lift(p, scale) <= lift(at, scale)) continue;
    if (nextValue) {
      const s = Math.max(p.scale, nextValue.scale);
      if (lift(p, s) >= lift(nextValue, s)) continue;
    }
    next = row.position;
    nextValue = p;
  }
  return positionBetween(
    source.position,
    next ?? positionBetween(source.position, null),
  );
}

/**
 * The cells a copy of `row` takes: every editable column that holds a value (a formula is worked
 * out again for the copy). A value marked as not fitting goes as it was typed, and is marked again.
 */
export function copiedCells(
  row: TableRow,
  columns: readonly TableColumn[],
): Record<string, unknown> {
  return Object.fromEntries(
    columns.filter(isEditableColumn).flatMap((c) => {
      const held = row.cells[c.key];
      const value = isMarkedCell(held) ? held.v : held;
      return value === undefined || value === null || value === ""
        ? []
        : [[c.key, value] as const];
    }),
  );
}

/**
 * The condition "Show only" adds from a cell: the cell's value with "is". Offered, as in the
 * prototype, on a text or choice cell that holds a value; null for any other cell, and for a value
 * longer than a condition may hold (200 characters), which the condition would cut and so match
 * other rows than this one.
 */
export function filterToValue(
  column: TableColumn,
  value: unknown,
): ViewFilter | null {
  if (column.type !== "text" && column.type !== "choice") return null;
  if (typeof value !== "string" || value.trim() === "") return null;
  if (value.length > MAX_VALUE_LENGTH) return null;
  return { key: column.key, op: "is", value };
}
