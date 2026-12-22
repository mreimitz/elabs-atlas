/**
 * DG-585: the grid's row actions the library does not offer, as plain values (React free): where
 * a row made below another goes (Shift+Enter, Duplicate), the cells a copy takes, the
 * condition "Show only" adds from a cell, and what one pick writes over a selected range. The words
 * are the prototype's (RS-45, `editor.jsx`).
 */
import { isEditableColumn } from "./table-cell-editors";
import type { TableColumn, TableRow } from "./table-client";
import { linkEntries } from "./table-links";
import { isMarkedCell } from "./table-paste";
import {
  MAX_VALUE_LENGTH,
  groupRowId,
  type ViewFilter,
} from "./table-view-state";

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

/** Which of two places comes first, exact: below 0 for `a`; 0 when equal or not readable. */
export function comparePositions(
  a: string | undefined,
  b: string | undefined,
): number {
  const x = a === undefined ? null : parseDecimal(a);
  const y = b === undefined ? null : parseDecimal(b);
  if (!x || !y) return 0;
  const scale = Math.max(x.scale, y.scale);
  const left = x.value * 10n ** BigInt(scale - x.scale);
  const right = y.value * 10n ** BigInt(scale - y.scale);
  return left < right ? -1 : left > right ? 1 : 0;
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
 * What a copy takes of a link cell: the linked rows, and a deleted row's name as text only, since
 * nothing new may link to a row that is gone.
 */
const copiedLinks = (held: unknown): unknown => {
  const links = linkEntries(held).map(({ id, text, deleted }) =>
    id === undefined || deleted ? { text } : { id, text },
  );
  return links.length > 0 ? links : null;
};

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
      const value =
        c.type === "link"
          ? copiedLinks(held)
          : isMarkedCell(held)
            ? held.v
            : held;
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

/** One range of the grid's cell selection, as the library hands it over (`GridCellRange`). */
export interface GridRange {
  readonly anchorRowId: string;
  readonly anchorColumnId: string;
  readonly focusRowId: string;
  readonly focusColumnId: string;
  readonly operation?: "include" | "exclude";
}

/** One cell of the grid: a row id and a column key (the tick-box column is "select"). */
export interface GridCell {
  readonly rowId: string;
  readonly key: string;
}

/** Whether a selection holds more than one cell (more than one range, or one wider than a cell). */
export function selectsMany(ranges: readonly GridRange[]): boolean {
  if (ranges.length > 1) return true;
  const only = ranges[0];
  return (
    only !== undefined &&
    (only.anchorRowId !== only.focusRowId ||
      only.anchorColumnId !== only.focusColumnId)
  );
}

interface Box {
  readonly minRow: number;
  readonly maxRow: number;
  readonly minCol: number;
  readonly maxCol: number;
}

/** `a` without `b`, as up to four boxes (the library's `subtract`). */
function without(a: Box, b: Box): Box[] {
  if (
    b.maxRow < a.minRow ||
    b.minRow > a.maxRow ||
    b.maxCol < a.minCol ||
    b.minCol > a.maxCol
  )
    return [a];
  const out: Box[] = [];
  if (a.minRow < b.minRow) out.push({ ...a, maxRow: b.minRow - 1 });
  if (a.maxRow > b.maxRow) out.push({ ...a, minRow: b.maxRow + 1 });
  const midMin = Math.max(a.minRow, b.minRow);
  const midMax = Math.min(a.maxRow, b.maxRow);
  if (a.minCol < b.minCol)
    out.push({
      minRow: midMin,
      maxRow: midMax,
      minCol: a.minCol,
      maxCol: b.minCol - 1,
    });
  if (a.maxCol > b.maxCol)
    out.push({
      minRow: midMin,
      maxRow: midMax,
      minCol: b.maxCol + 1,
      maxCol: a.maxCol,
    });
  return out;
}

/**
 * DG-585 (pick once for a range): the cells a selection covers, each once, as the library
 * resolves it: every range is a box between its anchor and its focus in the order the grid draws
 * (`rowOrder`, `columnOrder`); an "exclude" range takes its box out; a range naming a row or
 * column not drawn is left out.
 */
export function cellsOfSelection(
  ranges: readonly GridRange[],
  rowOrder: readonly string[],
  columnOrder: readonly string[],
): GridCell[] {
  const rowAt = new Map(rowOrder.map((id, i) => [id, i]));
  const colAt = new Map(columnOrder.map((key, i) => [key, i]));
  let boxes: Box[] = [];
  for (const range of ranges) {
    const r1 = rowAt.get(range.anchorRowId);
    const r2 = rowAt.get(range.focusRowId);
    const c1 = colAt.get(range.anchorColumnId);
    const c2 = colAt.get(range.focusColumnId);
    if (r1 === undefined || r2 === undefined) continue;
    if (c1 === undefined || c2 === undefined) continue;
    const box = {
      minRow: Math.min(r1, r2),
      maxRow: Math.max(r1, r2),
      minCol: Math.min(c1, c2),
      maxCol: Math.max(c1, c2),
    };
    boxes = boxes.flatMap((b) => without(b, box));
    if (range.operation !== "exclude") boxes.push(box);
  }
  const out: GridCell[] = [];
  for (const b of boxes)
    for (let r = b.minRow; r <= b.maxRow; r++)
      for (let c = b.minCol; c <= b.maxCol; c++)
        out.push({
          rowId: rowOrder[r] as string,
          key: columnOrder[c] as string,
        });
  return out;
}

/** How the grid groups its rows (`drawnRowIds`). */
export interface RowGrouping {
  readonly key: string;
  readonly valueOf: (row: TableRow) => string | null;
  readonly headingOf: (value: string | null) => string;
  readonly closed: ReadonlySet<string | null>;
}

/**
 * The row ids in the order the grid draws them. Ungrouped, the loaded rows as they are. Grouped,
 * as the library groups them: each group, in the order its first row comes, is its heading row
 * (`groupRowId`) and then its rows, unless the group is closed. `valueOf` is a row's stored group
 * value (as the grid groups it: a row being worked in under its old value), `headingOf` the text
 * the grid keys that group by, `closed` the stored values of closed groups.
 */
export function drawnRowIds(
  rows: readonly TableRow[],
  grouping: RowGrouping | null,
): string[] {
  if (grouping === null) return rows.map((r) => r.id);
  const groups = new Map<string, { value: string | null; ids: string[] }>();
  for (const row of rows) {
    const value = grouping.valueOf(row);
    const heading = grouping.headingOf(value);
    const found = groups.get(heading);
    if (found) found.ids.push(row.id);
    else groups.set(heading, { value, ids: [row.id] });
  }
  const out: string[] = [];
  for (const [heading, { value, ids }] of groups) {
    out.push(groupRowId(grouping.key, heading));
    if (!grouping.closed.has(value)) out.push(...ids);
  }
  return out;
}

/** What one pick writes over a range, and the range's cells it leaves alone. */
export interface RangePick {
  /** One change per cell of the picker's column in the range, in the library's batch shape. */
  readonly changes: readonly {
    readonly rowId: string;
    readonly columnId: string;
    readonly value: unknown;
    readonly previousValue: unknown;
  }[];
  /** Cells of the range in a column that is not a choice column. */
  readonly notChoice: number;
  /** Cells of the range in another choice column (the picked word is this column's). */
  readonly otherChoice: number;
}

/**
 * DG-585 (pick once for a range, owner call 2026-12-20): a word picked in a choice cell that lies
 * inside a selection of several cells goes into every cell of that column in the selection, as
 * one batch. Cells of the selection in other columns are left alone and counted; the tick-box
 * column, group headings and rows not loaded are not cells and are not counted. Null when the
 * pick is a plain one-cell pick: the selection holds one cell or fewer, the picked cell lies
 * outside it, or the picker's column is not a choice column (a person is picked one cell at a
 * time).
 */
export function rangePick(
  cells: readonly GridCell[],
  at: GridCell,
  value: unknown,
  columns: readonly TableColumn[],
  rows: readonly TableRow[],
): RangePick | null {
  if (cells.length < 2) return null;
  if (!cells.some((c) => c.rowId === at.rowId && c.key === at.key)) return null;
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const column = byKey.get(at.key);
  if (!column || column.type !== "choice") return null;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const changes: RangePick["changes"][number][] = [];
  let notChoice = 0;
  let otherChoice = 0;
  for (const cell of cells) {
    const row = byId.get(cell.rowId);
    const other = byKey.get(cell.key);
    if (!row || !other) continue;
    if (cell.key === at.key)
      changes.push({
        rowId: row.id,
        columnId: cell.key,
        value,
        previousValue: row.cells[cell.key] ?? null,
      });
    else if (other.type === "choice") otherChoice += 1;
    else notChoice += 1;
  }
  return { changes, notChoice, otherChoice };
}
