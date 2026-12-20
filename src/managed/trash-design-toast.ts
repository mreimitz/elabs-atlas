/**
 * DG-611 (RS-50 §5): moving a design system to the Trash redraws every asset that follows it or
 * chose it, so its trash dialog counts them first and its toast offers Undo, which restores it.
 * The counts come from the system's one-system read; a failed read only means no counts. Toast
 * calls are injected so a unit test can read what was said.
 */
import type { ManagedClient } from "./client";
import {
  FOLDER_DESIGN_LABELS,
  trashDesignCounts,
  type TrashDesignCounts,
} from "./folder-design-model";

/** The counts for the trash dialog of design system `systemId`, or null (none, or no read). */
export async function readTrashDesignCounts(
  client: () => ManagedClient,
  systemId: string,
  signal?: AbortSignal,
): Promise<TrashDesignCounts | null> {
  try {
    return trashDesignCounts(await client().getDesignSystem(systemId, signal));
  } catch {
    return null;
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
}: {
  client: () => ManagedClient;
  documentId: string;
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
          showError(TRASH_UNDO_LABELS.failed, errorMessage(error));
        }
      })();
    },
  };
}

export const TRASH_UNDO_LABELS = {
  restored: (title: string) => `“${title}” restored`,
  failed: "The design system was not restored.",
} as const;
