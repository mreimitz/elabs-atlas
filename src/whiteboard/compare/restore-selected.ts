/**
 * DG-541: "Restore selected" and its Undo. Objects of an earlier version come back onto the board
 * as it is now, with their own IDs, as one ordinary new version: everything made since stays. Undo
 * takes the same objects away again, also as a new version, so later work stays there too.
 *
 * Each reads the board first. Where someone saves in between, it reads the board again and tries
 * once more (both are small edits of whatever the board is), then says so. React-free.
 */
import { removeObjects } from "../../spec/whiteboard-edit.mjs";
import { restoreObjects } from "../../spec/whiteboard-restore.mjs";
import { loadWhiteboard } from "../../spec/whiteboard-source.mjs";

export interface BoardHead {
  readonly revisionId: string;
  readonly text: string;
  readonly schemaVersion: string;
  readonly etag: string;
}

export interface BoardSave {
  readonly expectedRevisionId: string;
  readonly yaml: string;
  readonly schemaVersion: string;
  readonly summary: string;
  readonly returnedFromRevisionIds?: string[];
}

export interface RestoreHost {
  /** Saves what this page still holds for the board; false when some of it is not saved. */
  settle(): Promise<boolean>;
  head(): Promise<BoardHead>;
  save(input: BoardSave, etag: string): Promise<void>;
  /** Whether a save was refused because the board has moved on. */
  moved(error: unknown): boolean;
}

export const RESTORE_SELECTED = Object.freeze({
  summary: (count: number) =>
    `Restored ${count} ${count === 1 ? "item" : "items"} from an earlier version`,
  undoSummary: (count: number) =>
    `Removed ${count} restored ${count === 1 ? "item" : "items"} again`,
  unsaved: "Your latest changes are not saved yet. Save them first.",
  gone: "They are no longer on the board.",
});

export type RestoreOutcome =
  | {
      readonly ok: true;
      /** The IDs on the board now. */
      readonly ids: readonly string[];
      /** What came back differently from the earlier version, a sentence each. */
      readonly notes: readonly string[];
    }
  | { readonly ok: false; readonly detail: string };

type Edit =
  | {
      ok: true;
      text: string;
      ids: string[];
      notes: string[];
      from: string[];
      summary: string;
    }
  | { ok: false; detail: string };

async function write(
  host: RestoreHost,
  edit: (text: string) => Edit,
): Promise<RestoreOutcome> {
  if (!(await host.settle()))
    return { ok: false, detail: RESTORE_SELECTED.unsaved };
  for (let attempt = 0; ; attempt += 1) {
    const head = await host.head();
    const result = edit(head.text);
    if (!result.ok) return result;
    try {
      await host.save(
        {
          expectedRevisionId: head.revisionId,
          yaml: result.text,
          schemaVersion: head.schemaVersion,
          summary: result.summary,
          ...(result.from.length > 0
            ? { returnedFromRevisionIds: result.from }
            : {}),
        },
        head.etag,
      );
      return { ok: true, ids: result.ids, notes: result.notes };
    } catch (error) {
      if (attempt > 0 || !host.moved(error)) throw error;
    }
  }
}

/** Brings the objects `ids` of the version `from` back onto the board. */
export function restoreSelected(
  host: RestoreHost,
  from: { readonly revisionId: string; readonly text: string },
  ids: readonly string[],
): Promise<RestoreOutcome> {
  return write(host, (text) => {
    const result = restoreObjects(text, from.text, ids);
    if (!result.ok) return { ok: false, detail: result.detail };
    const back = Object.values(result.restored);
    return {
      ok: true,
      text: result.text,
      ids: back,
      notes: result.notes.map((note) => note.message),
      from: [from.revisionId],
      summary: RESTORE_SELECTED.summary(back.length),
    };
  });
}

/** Takes restored objects away again, whatever was done since; one already gone is left out. */
export function undoRestore(
  host: RestoreHost,
  ids: readonly string[],
): Promise<RestoreOutcome> {
  return write(host, (text) => {
    const present = new Set(
      loadWhiteboard(text).board?.objects.map((object) => object.id),
    );
    const left = ids.filter((id) => present.has(id));
    if (left.length === 0) return { ok: false, detail: RESTORE_SELECTED.gone };
    const result = removeObjects(text, left);
    if (!result.ok) return { ok: false, detail: result.detail };
    return {
      ok: true,
      text: result.text,
      ids: left,
      notes: [],
      from: [],
      summary: RESTORE_SELECTED.undoSummary(left.length),
    };
  });
}
