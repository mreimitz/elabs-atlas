/**
 * DG-611 (RS-50 §5): moving a design system to the Trash redraws every asset that follows it or
 * chose it, so its trash dialog counts them first and its toast offers Undo, which restores it.
 * The counts come from the system's one-system read; the dialog waits for them, and says so when
 * they did not load (DG-625). A copy's
 * "Copy made" notice counts its copies and its Undo moves them to the Trash (`copyUndoAction`).
 * Toast calls are injected so a unit test can read what was said.
 */
import type { ManagedClient } from "./client";
import {
  FOLDER_DESIGN_LABELS,
  trashDesignCounts,
  type TrashDesignRead,
} from "./folder-design-model";

/**
 * The counts for the trash dialog of `systemId`, a published design system: null when nothing uses
 * it, `failed` when that is not known. A 404 is `failed` too: the person may not read it.
 */
export async function readTrashDesignCounts(
  client: () => ManagedClient,
  systemId: string,
  signal?: AbortSignal,
): Promise<TrashDesignRead> {
  try {
    return trashDesignCounts(await client().getDesignSystem(systemId, signal));
  } catch {
    return "failed";
  }
}

/**
 * The Undo of a design system's Move to Trash: restores it with the tombstone's own ETag, read
 * just before (as the Trash page's Restore does), then says so. A refused restore shows the
 * server's words; the design system stays in the Trash, where Restore still reaches it.
 */
export function trashUndoAction({
  client,
  documentId,
  restored,
  show,
  showError,
  errorMessage,
  failed = TRASH_UNDO_LABELS.failed,
}: {
  client: () => ManagedClient;
  documentId: string;
  /** What a refused restore says; a design system's words when left out. */
  failed?: string;
  /** After the restore: refresh the folder it came back to. */
  restored: (folderId: string) => void;
  show: (message: string) => unknown;
  showError: (message: string, description: string) => unknown;
  errorMessage: (error: unknown) => string;
}): { label: string; onClick: () => void } {
  return {
    label: FOLDER_DESIGN_LABELS.trash.undo,
    onClick: () => {
      void (async () => {
        try {
          const { etag } = await client().getDeleted(documentId);
          const document = await client().restoreDeleted(documentId, etag);
          restored(document.folderId);
          show(TRASH_UNDO_LABELS.restored(document.title));
        } catch (error) {
          showError(failed, errorMessage(error));
        }
      })();
    },
  };
}

export const TRASH_UNDO_LABELS = {
  restored: (title: string) => `“${title}” restored`,
  failed: "The design system was not restored.",
} as const;

/**
 * DG-611 (orchestrator call 2026-12-20): the "Copy made" notice counts its copies and offers
 * Undo, which moves every new copy to the Trash through the same delete a Move to Trash sends
 * (`DELETE` with the copy's current ETag), so one Undo removes them all and says how many. Only
 * the copies are touched; their sources are never sent. A refused delete leaves that copy where
 * it is and shows the server's words with how many did move.
 */
export function copyUndoAction({
  client,
  documentIds,
  trashed,
  show,
  showError,
  errorMessage,
}: {
  client: () => ManagedClient;
  /** The new copies, never their sources. */
  documentIds: readonly string[];
  /** After the deletes: forget the copies that moved and refresh their folders. */
  trashed: (moved: readonly { id: string; folderId: string }[]) => void;
  show: (message: string) => unknown;
  showError: (message: string, description: string) => unknown;
  errorMessage: (error: unknown) => string;
}): { label: string; onClick: () => void } {
  return {
    label: FOLDER_DESIGN_LABELS.trash.undo,
    onClick: () => {
      void (async () => {
        const moved: { id: string; folderId: string }[] = [];
        let refused: unknown = null;
        for (const id of documentIds) {
          try {
            const read = await client().getDocument(id);
            await client().deleteDocument(id, read.etag);
            moved.push({ id, folderId: read.value.folderId });
          } catch (error) {
            refused ??= error;
          }
        }
        if (moved.length > 0) trashed(moved);
        if (refused === null) show(COPY_UNDO_LABELS.trashed(moved.length));
        else
          showError(
            COPY_UNDO_LABELS.failed(moved.length, documentIds.length),
            errorMessage(refused),
          );
      })();
    },
  };
}

export const COPY_UNDO_LABELS = {
  /** The notice's title: one copy keeps its name, more are counted. */
  made: (titles: readonly string[]) =>
    titles.length === 1
      ? `Copy made: ${titles[0]}`
      : `${titles.length} copies made`,
  trashed: (count: number) =>
    count === 1
      ? "The copy is in the Trash."
      : `${count} copies are in the Trash.`,
  failed: (moved: number, of: number) =>
    `${moved} of ${of} ${of === 1 ? "copy" : "copies"} moved to the Trash.`,
} as const;
