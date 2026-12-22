/**
 * DG-587: the undo of tables that belong together (one workbook, document, story or whiteboard).
 * Going from one tab to the next puts another table on the page; what the person did in the one
 * before stays undoable, newest first across all of them, and the message says where it happened.
 * Kept in this page only, and only for the tables of one parent at a time: opening a table that
 * belongs elsewhere drops the rest.
 */
import type { TableColumn } from "./table-client";
import { createUndoStack, type UndoStack } from "./table-undo";

export interface UndoHome {
  readonly tableId: string;
  readonly stack: UndoStack;
  /** The version each row had right after this page last wrote it. */
  readonly written: Map<string, number>;
  /** The table's columns as last shown, to write its cells while another table is open. */
  columns: readonly TableColumn[];
}

/** A table beside the open one, as the strip names it. */
export interface TableBeside {
  readonly id: string;
  readonly title: string;
}

const homes = new Map<string, UndoHome>();

export const createUndoHome = (tableId: string): UndoHome => ({
  tableId,
  stack: createUndoStack(),
  written: new Map(),
  columns: [],
});

/** The home of `tableId`, kept from before when it has one; homes outside `family` are dropped. */
export function openUndoHome(
  tableId: string,
  family: readonly TableBeside[],
): UndoHome {
  const beside = new Set(family.map(({ id }) => id));
  for (const id of [...homes.keys()])
    if (id !== tableId && !beside.has(id)) homes.delete(id);
  const home = homes.get(tableId) ?? createUndoHome(tableId);
  homes.set(tableId, home);
  return home;
}

/**
 * Where the next undo (or redo) takes place: the home among `own` and the tables beside it whose
 * step is the newest, or null when there is none. A change made anywhere among them after an undo
 * ends what could be redone, as it does within one table.
 */
export function nextHome(
  own: UndoHome,
  family: readonly TableBeside[],
  direction: "undo" | "redo",
): UndoHome | null {
  const all = [
    own,
    ...family.flatMap(({ id }) => {
      const home = id === own.tableId ? undefined : homes.get(id);
      return home ? [home] : [];
    }),
  ];
  const since =
    direction === "undo"
      ? 0
      : Math.max(...all.map(({ stack }) => stack.newest.record));
  let best: UndoHome | null = null;
  let at = since;
  for (const home of all)
    if (home.stack.newest[direction] > at) {
      best = home;
      at = home.stack.newest[direction];
    }
  return best;
}
