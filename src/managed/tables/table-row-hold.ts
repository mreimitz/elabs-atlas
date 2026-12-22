/**
 * DG-585 (L27): a row being worked in stays in place until the person leaves it. React free.
 *
 * A row whose cells change on this page (a typed or picked value, a paste, fill, a set for the
 * ticked rows, undo) is held: until it is let go it is placed, grouped and matched against Find by
 * the cells it had before the first change, while it shows its new values. Letting go arranges it
 * by its new values: it moves to its group (and, sorted without a group, to its place among the
 * loaded rows), and it leaves the list when it no longer matches the view's conditions or Find.
 *
 * Whether a row still matches the view's conditions is judged here, in the browser, the way the
 * rows API judges it (server/managed/table-rows.mjs `filterSql`, `typedCell`): a cell that does
 * not hold its column's kind of value matches no comparison, an empty cell (null) matches "is
 * not". A condition on any other column (a formula, a link) counts as still matching: such a row
 * stays until the next read.
 */
import type { ApiCondition, TableColumn } from "./table-client";
import {
  arrangeRows,
  compareWithin,
  FILTER_ME,
  rowMatchesFind,
  type ViewState,
} from "./table-view-state";

export type RowCells = Readonly<Record<string, unknown>>;

/** The held rows: row id to the cells that place it while it is held. */
export type HeldCells = ReadonlyMap<string, RowCells>;

export const NO_HELD: HeldCells = new Map();

interface HoldRow {
  readonly id: string;
  readonly cells: RowCells;
}

/**
 * The held rows after the rows changed from `before` to `after`: a row of both whose cells are no
 * longer the same object is held by its cells in `before`, unless it is already held. A row that
 * is new (added, or read on a later page) is not held; a held row that is gone is let go. Cells
 * `notMine` names (DG-589: laid in from someone else's change) hold nothing.
 */
export function noteChanges(
  held: HeldCells,
  before: readonly HoldRow[],
  after: readonly HoldRow[],
  notMine: (cells: RowCells) => boolean = () => false,
): HeldCells {
  const was = new Map(before.map((r) => [r.id, r.cells] as const));
  let next: Map<string, RowCells> | null = null;
  for (const row of after) {
    const old = was.get(row.id);
    if (old === undefined || old === row.cells || held.has(row.id)) continue;
    if (notMine(row.cells)) continue;
    next ??= new Map(held);
    next.set(row.id, old);
  }
  if (held.size > 0) {
    const ids = new Set(after.map((r) => r.id));
    for (const id of held.keys())
      if (!ids.has(id)) {
        next ??= new Map(held);
        next.delete(id);
      }
  }
  return next ?? held;
}

/** The cells a row is placed by: its held cells while it is held. */
export const placeCells = (row: HoldRow, held: HeldCells): RowCells =>
  held.get(row.id) ?? row.cells;

const fits = (column: TableColumn, value: unknown): boolean => {
  switch (column.type) {
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "date":
      return (
        typeof value === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) &&
        new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
      );
    case "check":
      return typeof value === "boolean";
    default:
      return typeof value === "string";
  }
};

const JUDGED = new Set(["text", "choice", "person", "check", "number", "date"]);

/** Whether one condition holds for a cell, as the rows API answers it. */
export function conditionHolds(
  column: TableColumn | undefined,
  condition: ApiCondition,
  cell: unknown,
): boolean {
  // A condition the browser cannot judge (a formula, a link, a gone column) counts as holding.
  if (!column || !JUDGED.has(column.type)) return true;
  const empty = cell === null || cell === undefined;
  if (condition.op === "empty") return empty;
  if (condition.op === "not-empty") return !empty;
  if (empty) return condition.op === "is-not";
  if (!fits(column, cell)) return false;
  const value = condition.value;
  switch (condition.op) {
    case "is":
      return cell === value;
    case "is-not":
      return cell !== value;
    case "contains":
      return String(cell)
        .toLowerCase()
        .includes(String(value ?? "").toLowerCase());
    case "lt":
    case "lte":
    case "gt":
    case "gte": {
      if (typeof value !== typeof cell) return false;
      const a = cell as number | string;
      const b = value as number | string;
      if (condition.op === "lt") return a < b;
      if (condition.op === "lte") return a <= b;
      if (condition.op === "gt") return a > b;
      return a >= b;
    }
    default:
      return true;
  }
}

/**
 * The view's conditions as the browser judges them. "@me" in a person condition (is, is-not)
 * stands for the person reading, as the rows API resolves it (server/managed/table-rows.mjs
 * `resolveFilterMe`): it becomes the signed-in person's id. With nobody signed in the API answers
 * no rows, so this answers `null`: no row matches. "@me" anywhere else is plain text.
 */
export function judgedConditions(
  conditions: readonly ApiCondition[],
  columns: readonly TableColumn[],
  me: string | null,
): readonly ApiCondition[] | null {
  const known = new Map(columns.map((c) => [c.key, c] as const));
  const isMe = (c: ApiCondition) =>
    c.value === FILTER_ME &&
    (c.op === "is" || c.op === "is-not") &&
    known.get(c.key)?.type === "person";
  if (!conditions.some(isMe)) return conditions;
  if (me === null) return null;
  return conditions.map((c) =>
    isMe(c) ? { ...c, value: me.toLowerCase() } : c,
  );
}

/**
 * Whether the row's cells hold every condition (all must hold, as the rows API asks them). `null`
 * conditions (an "@me" with nobody signed in, `judgedConditions`) hold for no row.
 */
export function rowMatchesConditions(
  cells: RowCells,
  conditions: readonly ApiCondition[] | null,
  columns: readonly TableColumn[],
): boolean {
  if (conditions === null) return false;
  const known = new Map(columns.map((c) => [c.key, c] as const));
  return conditions.every((c) =>
    conditionHolds(known.get(c.key), c, cells[c.key]),
  );
}

/** Where a let-go row went: out of the view's conditions, out of Find, or nowhere. */
export interface Release {
  /** The rows that no longer match the view's conditions: they leave the list. */
  readonly outOfView: readonly string[];
  /** Whether a row no longer holds the Find text (it leaves the list through Find itself). */
  readonly outOfSearch: boolean;
}

/** What letting go of the held rows does, judged by their cells as they are now. */
export function releaseOf<R extends HoldRow>(
  rows: readonly R[],
  held: HeldCells,
  conditions: readonly ApiCondition[] | null,
  columns: readonly TableColumn[],
  find: string,
  textOf: (value: unknown) => string,
): Release {
  const outOfView: string[] = [];
  let outOfSearch = false;
  for (const row of rows) {
    if (!held.has(row.id)) continue;
    if (!rowMatchesConditions(row.cells, conditions, columns))
      outOfView.push(row.id);
    else if (
      find.trim() !== "" &&
      !rowMatchesFind(row.cells, columns, find, textOf)
    )
      outOfSearch = true;
  }
  return { outOfView, outOfSearch };
}

/**
 * Sorted without a group (the server's order stands), the let-go rows move to their place among
 * the loaded rows: before the first other row the sort puts after them, else last. Grouped, the
 * arrangement already sorts inside each group; unsorted, nothing moves.
 */
export function placeLetGo<R extends HoldRow>(
  rows: readonly R[],
  ids: ReadonlySet<string>,
  state: ViewState,
  columns: readonly TableColumn[],
): readonly R[] {
  if (state.group !== null || state.sort === null || ids.size === 0)
    return rows;
  const compare = compareWithin(state, columns);
  let out = rows.filter((r) => !ids.has(r.id));
  for (const row of rows) {
    if (!ids.has(row.id)) continue;
    const at = out.findIndex((other) => compare(row, other) < 0);
    out = at < 0 ? [...out, row] : [...out.slice(0, at), row, ...out.slice(at)];
  }
  return out.length === rows.length && out.every((r, i) => r === rows[i])
    ? rows
    : out;
}

/**
 * The rows in the order they are shown, a held row placed (grouped, sorted) by its held cells:
 * `arrangeRows` over the rows as they were placed.
 */
export function arrangeWithHeld<R extends HoldRow>(
  rows: readonly R[],
  state: ViewState,
  columns: readonly TableColumn[],
  held: HeldCells,
): readonly R[] {
  if (held.size === 0) return arrangeRows(rows, state, columns);
  const placed = rows.map((row) => ({ row, cells: placeCells(row, held) }));
  return arrangeRows(placed, state, columns).map((p) => p.row);
}

/** Where focus or a press does not let a held row go: a picker, a menu, a dialog, a toast. */
export const KEEPS_HOLD =
  "[data-radix-popper-content-wrapper],[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[data-sonner-toaster]";
