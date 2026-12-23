/**
 * DG-585 (grips, resize and widths): the person's own column order and column widths, React free.
 *
 * Both are part of the person's look (`table-view-state.ts`), kept in this browser per table and
 * view like the row height. "Save for everyone" (design A, decided) writes them to the table's
 * columns for everyone: the order as `moveColumn` steps and each width as the column's `width`
 * (`arrangementOperations`), the same `defineTable` operations MCP's `table define` takes. A
 * column's authored `width` is where it starts; a width the person sets is kept only while it
 * differs from that start, and an order only while it differs from the authored one, so a look put
 * back by hand, or saved, is the saved view again.
 */
import type { DefineOperation } from "../../spec/table-define.mjs";
import { TABLE_LIMITS } from "../../spec/table-schema.mjs";
import type { TableColumn } from "./table-client";
import { drawnColumn } from "./table-links";
import { fixedAt } from "./table-worked-out";

/** The tick-box column the grid adds for an editor: always first, never sized or kept. */
export const SELECT_COLUMN = "select";

export const WIDTH_MIN = TABLE_LIMITS.widthMin;
export const WIDTH_MAX = TABLE_LIMITS.widthMax;

/** A person's widths by column key. */
export type ColumnWidths = Readonly<Record<string, number>>;

export const NO_WIDTHS: ColumnWidths = Object.freeze({});
export const NO_ORDER: readonly string[] = Object.freeze([]);

/** A whole number of pixels from 40 to 1200 (the format's limits for `width`). */
export const clampWidth = (width: number): number =>
  Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, Math.round(width)));

/**
 * Where a column starts: its authored `width`, else a width by what it holds. The first column
 * (the row's name, with the open icon) is the widest; every other one fits its name and the values
 * its type draws, so a table of usual columns fits the window.
 */
export function defaultWidth(column: TableColumn, first: boolean): number {
  if (typeof column.width === "number") return clampWidth(column.width);
  if (first) return 288;
  // The name: its letters, the type's icon with its gap, the eye of "Only for us", the padding, and
  // the menu button that shows at the end of the header pointed at, clear of the name.
  const name =
    textWidth(column.label) +
    72 +
    (column.internal ? 18 : 0) +
    (column.leftOut ? 18 : 0) +
    (fixedAt(column) ? 44 : 0);
  const drawn = drawnColumn(column);
  switch (column.type === "lookup" ? drawn.type : column.type) {
    case "check":
    case "number":
      return Math.max(80, name);
    case "date":
      // The longest day with its year ("30 Sept 2026") on one line.
      return Math.max(116, name);
    case "person":
      return Math.max(144, name);
    case "choice": {
      const longest = Math.max(
        0,
        ...(drawn.options ?? []).map((option) => textWidth(option)),
      );
      // A pill with its padding; a very long choice is cut, never the sheet pushed off the page.
      return Math.max(name, Math.min(220, Math.max(96, longest + 38)));
    }
    case "formula":
    case "rollup":
      return Math.max(112, name);
    default:
      return Math.max(176, name);
  }
}

/** About how wide a text is at 13 px: enough for a start, which a person can drag. */
const textWidth = (text: string): number =>
  Math.min(220, Math.ceil(String(text ?? "").length * 7.2));

/** What the grid's column gets: its start and the limits a drag cannot pass. */
export function columnSizeProps(column: TableColumn, first: boolean) {
  return {
    size: defaultWidth(column, first),
    minSize: WIDTH_MIN,
    maxSize: WIDTH_MAX,
  };
}

/** The sizing of the grid's column `id` (none for the tick boxes or a column not in the table). */
export function columnSizeFor(
  id: string | undefined,
  columns: readonly TableColumn[],
): ReturnType<typeof columnSizeProps> | Record<string, never> {
  const at = columns.findIndex((c) => c.key === id);
  return at < 0 ? {} : columnSizeProps(columns[at]!, at === 0);
}

/**
 * The grid's props for the person's order and widths. Columns start at their own width and keep
 * it (no fitting to the page, whose changes the grid would report as the person's); a drag of a
 * header moves a column and a drag of its edge sizes it, for readers too, since nothing is written.
 */
export function arrangeProps(
  columns: readonly TableColumn[],
  order: readonly string[],
  widths: ColumnWidths,
  withSelect: boolean,
  onOrder: ((order: readonly string[]) => void) | undefined,
  onWidths: ((widths: ColumnWidths) => void) | undefined,
) {
  const columnOrder = gridOrder(columns, order, withSelect);
  return {
    autoSizeStrategy: "none" as const,
    enableColumnResizing: onWidths !== undefined,
    columnSizing: { ...widths },
    onColumnSizingChange: (update: unknown) =>
      onWidths?.(nextWidths(update, widths, columns)),
    enableColumnReorder: onOrder !== undefined,
    columnOrder,
    onColumnOrderChange: (next: readonly string[]) => onOrder?.([...next]),
  };
}

/**
 * The widths to keep from what the grid asks for: known columns only (never the tick boxes),
 * clamped and whole, and none equal to the column's start.
 */
export function widthOverrides(
  next: Readonly<Record<string, unknown>>,
  columns: readonly TableColumn[],
): ColumnWidths {
  const out: Record<string, number> = {};
  columns.forEach((column, at) => {
    const value = next[column.key];
    if (typeof value !== "number" || !Number.isFinite(value)) return;
    const width = clampWidth(value);
    if (width !== defaultWidth(column, at === 0)) out[column.key] = width;
  });
  return Object.keys(out).length === 0 ? NO_WIDTHS : out;
}

/** The grid's own updater (a value or a function of the widths now) resolved to widths to keep. */
export function nextWidths(
  update: unknown,
  current: ColumnWidths,
  columns: readonly TableColumn[],
): ColumnWidths {
  const next =
    typeof update === "function"
      ? (update as (old: Record<string, number>) => unknown)({ ...current })
      : update;
  return next !== null && typeof next === "object"
    ? widthOverrides(next as Record<string, unknown>, columns)
    : current;
}

/** A kept look's widths, checked against the columns now (as `widthOverrides`). */
export const sanitizeWidths = (
  input: unknown,
  columns: readonly TableColumn[],
): ColumnWidths =>
  input !== null && typeof input === "object" && !Array.isArray(input)
    ? widthOverrides(input as Record<string, unknown>, columns)
    : NO_WIDTHS;

const authoredOrder = (columns: readonly TableColumn[]) =>
  columns.map((c) => c.key);

/**
 * Every column key in the person's order: the kept order, with each column it does not list (one
 * added since, by "Add column after") right after the column authored before it, as that column
 * stands in the person's order; a column with none before it goes first. With no kept order this
 * is the authored order.
 */
export function arrangedKeys(
  columns: readonly TableColumn[],
  order: readonly string[],
): string[] {
  const authored = authoredOrder(columns);
  const known = new Set(authored);
  const keys = order.filter(
    (k, i, all) => known.has(k) && all.indexOf(k) === i,
  );
  const placed = new Set(keys);
  // In authored order, so the column before each one is already placed.
  authored.forEach((key, at) => {
    if (placed.has(key)) return;
    keys.splice(at === 0 ? 0 : keys.indexOf(authored[at - 1]!) + 1, 0, key);
    placed.add(key);
  });
  return keys;
}

/**
 * The columns the grid draws, in the person's order (`arrangedKeys`), without the hidden ones; the
 * first authored column is always drawn (`shownColumns`). A paste runs over these, in this order,
 * so its count of values with no column and the rows it makes follow what the person sees.
 */
export function shownInOrder(
  columns: readonly TableColumn[],
  order: readonly string[],
  hidden: readonly string[],
): TableColumn[] {
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const first = columns[0]?.key;
  return arrangedKeys(columns, order)
    .filter((k) => k === first || !hidden.includes(k))
    .map((k) => byKey.get(k) as TableColumn);
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((k, i) => k === b[i]);

/**
 * A kept look's order, checked against the columns now; none when it is the authored order, or
 * when it is the order "Save for everyone" gives the table (`savedOrder`) and that is the authored
 * one: a look whose hidden column stands first was saved with the first shown column first, and
 * keeps nothing of its own after the save.
 */
export function sanitizeOrder(
  input: unknown,
  columns: readonly TableColumn[],
  hidden: readonly string[] = [],
): readonly string[] {
  if (!Array.isArray(input)) return NO_ORDER;
  const keys = arrangedKeys(
    columns,
    input.filter((k): k is string => typeof k === "string"),
  );
  return sameList(savedOrder(columns, keys, hidden), authoredOrder(columns))
    ? NO_ORDER
    : keys;
}

/**
 * The column order "Save for everyone" gives the table: the person's (`arrangedKeys`), except that
 * a hidden column never becomes the table's first column (the first column names the rows and is
 * always shown), so the first shown column goes first.
 */
export function savedOrder(
  columns: readonly TableColumn[],
  order: readonly string[],
  hidden: readonly string[] = [],
): string[] {
  const target = arrangedKeys(columns, order);
  if (hidden.includes(target[0] as string)) {
    const shown = target.findIndex((k) => !hidden.includes(k));
    if (shown > 0) target.unshift(...target.splice(shown, 1));
  }
  return target;
}

/**
 * The columns of `target` that keep their place: the longest run of them, in `target`'s order,
 * whose places in `authored` rise too. Every other column moves once, so the moves are the fewest
 * that give `target`.
 */
function keptInPlace(
  target: readonly string[],
  authored: readonly string[],
): Set<string> {
  const place = target.map((k) => authored.indexOf(k));
  const run = place.map(() => 1);
  const before = place.map(() => -1);
  place.forEach((p, i) => {
    for (let j = 0; j < i; j++) {
      const longer = (run[j] as number) + 1;
      if ((place[j] as number) < p && longer > (run[i] as number)) {
        run[i] = longer;
        before[i] = j;
      }
    }
  });
  const kept = new Set<string>();
  let i = run.indexOf(Math.max(0, ...run));
  while (i >= 0) {
    kept.add(target[i] as string);
    i = before[i] as number;
  }
  return kept;
}

/**
 * "Save for everyone" (design A): the `defineTable` steps that give the table the look's column
 * order and widths. The order goes as the fewest `moveColumn` steps from the authored order to
 * `savedOrder` (a hidden column never becomes the table's first column): the columns that keep
 * their place stay (`keptInPlace`), and each other one goes, in `savedOrder`'s order, right after
 * the column before it there. Each kept width becomes the column's `width`. None when the look has
 * neither.
 */
export function arrangementOperations(
  columns: readonly TableColumn[],
  order: readonly string[],
  widths: ColumnWidths,
  hidden: readonly string[] = [],
): DefineOperation[] {
  const operations: DefineOperation[] = [];
  if (order.length > 0) {
    const target = savedOrder(columns, order, hidden);
    const kept = keptInPlace(target, authoredOrder(columns));
    target.forEach((key, at) => {
      if (kept.has(key)) return;
      operations.push({
        op: "moveColumn",
        key,
        after: at === 0 ? null : (target[at - 1] as string),
      });
    });
  }
  for (const column of columns) {
    const width = widths[column.key];
    if (typeof width === "number")
      operations.push({
        op: "setColumn",
        key: column.key,
        set: { width: clampWidth(width) },
      });
  }
  return operations;
}

/** The order the grid draws: the tick boxes first (for an editor), then the person's order. */
export function gridOrder(
  columns: readonly TableColumn[],
  order: readonly string[],
  withSelect: boolean,
): string[] {
  const keys = arrangedKeys(columns, order);
  return withSelect ? [SELECT_COLUMN, ...keys] : keys;
}

/**
 * The order to keep after the grid moved a column. The grid knows only the columns it draws, so a
 * hidden column keeps its place: the drawn columns take the drawn columns' places in the new
 * sequence. None when the result is the authored order.
 */
export function personOrder(
  next: readonly string[],
  columns: readonly TableColumn[],
  previous: readonly string[],
): readonly string[] {
  const known = new Set(columns.map((c) => c.key));
  const drawn = next.filter(
    (k, i, all) => k !== SELECT_COLUMN && known.has(k) && all.indexOf(k) === i,
  );
  const moved = new Set(drawn);
  const queue = [...drawn];
  const keys = arrangedKeys(columns, previous).map((k) =>
    moved.has(k) ? (queue.shift() as string) : k,
  );
  return sameList(keys, authoredOrder(columns)) ? NO_ORDER : keys;
}

/**
 * The resize grip fits inside the header's end padding (12 px; less in compact rows), so on a
 * narrow column it never lies over the header's text, its sort mark or its menu button. The
 * library's grip is up to 24 px wide; the drawn seam stays its own (8 px on hover).
 */
export const RESIZE_GRIP_CLASS =
  "[&_[data-slot=data-table-resize-handle]]:w-[8px]!";

/** How long a run of width changes waits before the look is kept in this browser (N1). */
export const WIDTH_STORE_DELAY = 250;

interface Timers {
  readonly set: (fn: () => void, ms: number) => unknown;
  readonly clear: (handle: unknown) => void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Review N1: a drag of a column's edge changes its width at every pointer step. The width is live
 * in the look the whole time, but writing the look to this browser's storage at every step is
 * wasted work, and the grid library says nothing when a resize ends. So a width change is kept
 * `later`: after a quiet `delay`, or at once on `flush` (the pointer let go, the page left). Any
 * other change of the look is kept `now`, after whatever still waits, so the order of writes holds.
 */
export function createDeferredStore(
  timers: Timers = realTimers,
  delay: number = WIDTH_STORE_DELAY,
) {
  let waiting: (() => void) | null = null;
  let handle: unknown = null;
  const flush = () => {
    if (handle !== null) timers.clear(handle);
    handle = null;
    const write = waiting;
    waiting = null;
    write?.();
  };
  return {
    now(write: () => void) {
      flush();
      write();
    },
    later(write: () => void) {
      waiting = write;
      if (handle !== null) timers.clear(handle);
      handle = timers.set(flush, delay);
    },
    flush,
  };
}
