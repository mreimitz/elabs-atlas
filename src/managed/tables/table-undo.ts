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

export type UndoEntry =
  | { readonly kind: "cells"; readonly cells: readonly UndoCell[] }
  /**
   * Rows made by typing in the new-row line, a paste, Shift+Enter or Duplicate; undoing deletes
   * them. A row made below another keeps that place (`position`, beside `after`) when redone.
   */
  | {
      readonly kind: "rows";
      readonly rows: readonly {
        readonly rowId: string;
        readonly cells: Readonly<Record<string, unknown>>;
        readonly position?: string;
        readonly after?: string;
      }[];
    }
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
  readonly size: { readonly undo: number; readonly redo: number };
}

export function createUndoStack(): UndoStack {
  const past: UndoEntry[] = [];
  const future: UndoEntry[] = [];
  const cap = (list: UndoEntry[]) => {
    while (list.length > UNDO_LIMIT) list.shift();
  };
  return {
    record(entry) {
      past.push(entry);
      cap(past);
      future.length = 0;
    },
    takeUndo: () => past.pop() ?? null,
    takeRedo: () => future.pop() ?? null,
    keepForRedo(entry) {
      future.push(entry);
      cap(future);
    },
    keepForUndo(entry) {
      past.push(entry);
      cap(past);
    },
    get size() {
      return { undo: past.length, redo: future.length };
    },
  };
}
