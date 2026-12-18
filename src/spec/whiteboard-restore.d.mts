import type { EditOptions, EditResult } from "./whiteboard-edit.mjs";

export type RestoreNoteCode =
  "still-there" | "id-in-use" | "rebound" | "unbound" | "left-out";

/** One thing that differs from the earlier revision. `newId` is the ID on the board now. */
export interface RestoreNote {
  code: RestoreNoteCode;
  id: string;
  newId?: string;
  /** The connector end that became free (`unbound`). */
  end?: "from" | "to";
  message: string;
}

export declare const RESTORE_NOTE_CODES: readonly RestoreNoteCode[];

/** Restores the objects `ids` of the board `fromText` onto the board `text`. */
export declare function restoreObjects(
  text: string,
  fromText: string,
  ids: readonly string[],
  options?: EditOptions,
): EditResult<{
  /** Earlier ID to the ID on the board now, for every object that came back. */
  restored: Record<string, string>;
  notes: RestoreNote[];
}>;

/** The objects of `fromText` that `text` no longer has, in the earlier order. */
export declare function removedObjects(
  text: string,
  fromText: string,
): string[];
