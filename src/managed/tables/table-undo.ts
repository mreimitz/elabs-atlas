/**
 * DG-585: undo and redo of the person's own changes in this table, in this page.
 *
 * An entry is one gesture (a typed value, a paste, a fill, a clear, a change across ticked rows),
 * so one Ctrl+Z reverses all of it. Undoing writes the old values back under the version this page
 * last wrote for each row (never a later read's), so a cell someone else changed since is refused
 * by the server (409 `cell-changed`), stays theirs, and drops out of the entry: the stack never
 * reaches into what other people wrote. Rows the gesture made are deleted under that version too,
 * so a row someone changed since stays. Only what really landed is kept for redo.
 */
import type { CellEdit } from "./table-writes";

/** One cell of an entry: what it held before the gesture and what the gesture wrote. */
export interface UndoCell {
  readonly rowId: string;
  readonly key: string;
  readonly before: unknown;
  readonly after: unknown;
}

/**
 * One row of a rows or deleted entry: its id now, its values, and its place (`position`, shown
 * right after `after`, or at the top of the list when `first`).
 */
export interface UndoRow {
  readonly rowId: string;
  readonly cells: Readonly<Record<string, unknown>>;
  readonly position?: string;
  readonly after?: string;
  readonly first?: boolean;
}

export type UndoEntry =
  | { readonly kind: "cells"; readonly cells: readonly UndoCell[] }
  /**
   * Rows made by typing in the new-row line, a paste, Shift+Enter or Duplicate; undoing deletes
   * them. A row made below another keeps that place (`position`, beside `after`) when redone.
   */
  | { readonly kind: "rows"; readonly rows: readonly UndoRow[] }
  /**
   * Rows the person deleted (DG-585): the mirror of `rows`. Undoing brings the same rows back by id
   * in one step (`POST …/rows/undelete`); only when the server refuses that for a reason other than
   * rights are they made again from their values under new ids. Redoing deletes them again under
   * the version this page wrote.
   */
  | { readonly kind: "deleted"; readonly rows: readonly UndoRow[] }
  /**
   * DG-585 (row move): a row moved in the table's order. `from` is the row it was right after
   * before the move and `to` the row it was put after (null: first). Undo puts it back after `from`
   * and redo after `to`, each under the version this page last wrote for the row, so a row someone
   * changed since is refused (409) and stays where they left it.
   */
  | {
      readonly kind: "move";
      readonly rowId: string;
      readonly from: string | null;
      readonly to: string | null;
    }
  /** One gesture that did both: parts in the order they happened (cells, then the rows made). */
  | { readonly kind: "group"; readonly parts: readonly UndoEntry[] };

export const UNDO_LIMIT = 200;

/** The entry of a gesture whose writes landed: only `applied` edits, never a refused one. */
export function entryOf(applied: readonly CellEdit[]): UndoEntry | null {
  if (applied.length === 0) return null;
  return {
    kind: "cells",
    cells: applied.map((e) => ({
      rowId: e.rowId,
      key: e.key,
      before: e.previous,
      after: e.value,
    })),
  };
}

/** One entry for the parts that landed: none, the one part itself, or a group of several. */
export function groupOf(
  parts: readonly (UndoEntry | null)[],
): UndoEntry | null {
  const kept = parts.filter((p): p is UndoEntry => p !== null);
  if (kept.length === 0) return null;
  if (kept.length === 1) return kept[0] as UndoEntry;
  return { kind: "group", parts: kept };
}

/** The writes that reverse a cells entry: the old value, expecting the value the entry wrote. */
export function reverseEdits(entry: UndoEntry): CellEdit[] {
  if (entry.kind !== "cells") return [];
  return entry.cells.map((c) => ({
    rowId: c.rowId,
    key: c.key,
    value: c.before ?? null,
    previous: c.after ?? null,
  }));
}

/**
 * DG-585 (review A2): an entry with row ids renamed (`ids`: old id to new id). Rows made again (the
 * redo of made rows, and the undo of a delete when the server refused to bring the same rows
 * back) come back under new ids; every entry that still names the old id, in either stack, names
 * the new one, so a later undo or redo finds the row. Cells, rows and deleted rows (their id and
 * the row they follow), a move (its row, and the rows it was and is put after) and the parts of a
 * group; the entry itself when nothing changes.
 */
export function remapEntry(
  entry: UndoEntry,
  ids: ReadonlyMap<string, string>,
): UndoEntry {
  if (ids.size === 0) return entry;
  const id = (rowId: string) => ids.get(rowId) ?? rowId;
  switch (entry.kind) {
    case "cells":
      return entry.cells.some((c) => ids.has(c.rowId))
        ? {
            kind: "cells",
            cells: entry.cells.map((c) => ({ ...c, rowId: id(c.rowId) })),
          }
        : entry;
    case "rows":
    case "deleted":
      return entry.rows.some(
        (r) => ids.has(r.rowId) || (r.after !== undefined && ids.has(r.after)),
      )
        ? {
            kind: entry.kind,
            rows: entry.rows.map((r) => ({
              ...r,
              rowId: id(r.rowId),
              ...(r.after !== undefined ? { after: id(r.after) } : {}),
            })),
          }
        : entry;
    case "move": {
      const rowId = id(entry.rowId);
      const from = entry.from === null ? null : id(entry.from);
      const to = entry.to === null ? null : id(entry.to);
      return rowId === entry.rowId && from === entry.from && to === entry.to
        ? entry
        : { kind: "move", rowId, from, to };
    }
    case "group": {
      const parts = entry.parts.map((p) => remapEntry(p, ids));
      return parts.some((p, i) => p !== entry.parts[i])
        ? { kind: "group", parts }
        : entry;
    }
  }
}

export interface UndoStack {
  record(entry: UndoEntry): void;
  /** Takes the newest entry to undo, or null. */
  takeUndo(): UndoEntry | null;
  /** Takes the newest undone entry to redo, or null. */
  takeRedo(): UndoEntry | null;
  /** Keeps what an undo reversed, for redo. */
  keepForRedo(entry: UndoEntry): void;
  /** Keeps what a redo wrote, for undo, without clearing redo. */
  keepForUndo(entry: UndoEntry): void;
  /** Renames row ids in every entry of both stacks (`remapEntry`). */
  remap(ids: ReadonlyMap<string, string>): void;
  readonly size: { readonly undo: number; readonly redo: number };
  /**
   * When the next undo and redo step came in and when the last change was recorded, counted over
   * every stack of the page (0: none), so steps of several tables have one order (DG-587).
   */
  readonly newest: {
    readonly undo: number;
    readonly redo: number;
    readonly record: number;
  };
}

interface Step {
  readonly entry: UndoEntry;
  readonly at: number;
}
let clock = 0;

export function createUndoStack(): UndoStack {
  const past: Step[] = [];
  const future: Step[] = [];
  let recorded = 0;
  const keep = (list: Step[], entry: UndoEntry) => {
    list.push({ entry, at: ++clock });
    while (list.length > UNDO_LIMIT) list.shift();
  };
  return {
    record(entry) {
      keep(past, entry);
      recorded = clock;
      future.length = 0;
    },
    takeUndo: () => past.pop()?.entry ?? null,
    takeRedo: () => future.pop()?.entry ?? null,
    keepForRedo: (entry) => keep(future, entry),
    keepForUndo: (entry) => keep(past, entry),
    remap(ids) {
      if (ids.size === 0) return;
      for (const list of [past, future])
        list.forEach(({ entry, at }, i) => {
          list[i] = { entry: remapEntry(entry, ids), at };
        });
    },
    get size() {
      return { undo: past.length, redo: future.length };
    },
    get newest() {
      return {
        undo: past.at(-1)?.at ?? 0,
        redo: future.at(-1)?.at ?? 0,
        record: recorded,
      };
    },
  };
}
