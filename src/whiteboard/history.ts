/**
 * DG-534: the whiteboard editor's undo history (product call P9). One entry per command holds the
 * whole source text before and after it, so undo and redo restore exact coordinates, bindings and
 * comments byte for byte. The history keeps at most `depth` entries (200 by default) and drops the
 * oldest; a new command clears redo. It lives in the editor only, never in the source. When to
 * record or clear is the caller's call: a failed save never touches it, "Use theirs" clears it,
 * "Keep mine" keeps it.
 */

export interface HistoryEntry {
  /** What the command did, for menus and announcements ("Move 3 objects"). */
  readonly label: string;
  /** The whole source text before the command. */
  readonly before: string;
  /** The whole source text after the command. */
  readonly after: string;
}

export interface History {
  /** Adds one command; false (and nothing changes) when it left the text as it was. */
  record(entry: HistoryEntry): boolean;
  /** The entry to undo (apply its `before`), or null when there is none. */
  undo(): HistoryEntry | null;
  /** The entry to redo (apply its `after`), or null when there is none. */
  redo(): HistoryEntry | null;
  /** Forgets every entry. */
  clear(): void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Entries held, undoable and redoable together; never above the depth. */
  readonly size: number;
}

export const HISTORY_DEPTH = 200;

export function createHistory({
  depth = HISTORY_DEPTH,
}: { depth?: number } = {}): History {
  if (!Number.isInteger(depth) || depth < 1)
    throw new RangeError(`History depth must be a whole number above zero.`);
  const past: HistoryEntry[] = [];
  const future: HistoryEntry[] = [];
  return {
    record({ label, before, after }) {
      if (before === after) return false;
      past.push(Object.freeze({ label, before, after }));
      future.length = 0;
      if (past.length > depth) past.splice(0, past.length - depth);
      return true;
    },
    undo() {
      const entry = past.pop();
      if (!entry) return null;
      future.push(entry);
      return entry;
    },
    redo() {
      const entry = future.pop();
      if (!entry) return null;
      past.push(entry);
      return entry;
    },
    clear() {
      past.length = 0;
      future.length = 0;
    },
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    get size() {
      return past.length + future.length;
    },
  };
}
