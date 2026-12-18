/**
 * DG-541: the "Restore selected" of a board comparison, on the signed-in person's own board: what
 * `restore-selected.ts` decides, written with the API client and said in a toast with "Undo". The
 * board's YAML code is loaded at the click, not with the comparison's dialog.
 */
import { toast } from "@elabs-ai/components-ui";
import { ManagedApiError, managedErrorMessage } from "../../managed/client";
import { managedEditing } from "../../managed/editing/use-managed-editing";
import { managedClient } from "../../managed/store";
import { BOARD_COMPARE_LABELS as LABELS } from "./compare-labels";
import type { RestoreHost, RestoreOutcome } from "./restore-selected";

function hostOf(documentId: string): RestoreHost {
  return {
    async settle() {
      const editing = managedEditing();
      // Only the open editor of this very board can hold something for it.
      if (editing.headId(documentId) === null) return true;
      return (await editing.settle()) === null;
    },
    async head() {
      const client = managedClient();
      const { value, etag } = await client.getDocument(documentId);
      const head = await client.getRevision(documentId, value.headRevisionId);
      return {
        revisionId: head.id,
        text: head.yaml,
        schemaVersion: head.schemaVersion,
        etag,
      };
    },
    async save(input, etag) {
      await managedClient().saveRevision(documentId, input, etag);
    },
    moved: (error) =>
      error instanceof ManagedApiError &&
      (error.status === 409 || error.status === 412),
  };
}

/** One write and its failure as a toast; null when nothing was written. */
async function attempt(
  failed: string,
  work: () => Promise<RestoreOutcome>,
): Promise<Extract<RestoreOutcome, { ok: true }> | null> {
  try {
    const outcome = await work();
    if (outcome.ok) return outcome;
    toast.error(failed, { description: outcome.detail });
  } catch (error) {
    toast.error(failed, { description: managedErrorMessage(error) });
  }
  return null;
}

/**
 * Brings the objects `ids` of `from` back; true when they are on the board. `onChanged` runs after
 * the restore and after its Undo: the page reads the board again.
 */
export async function restoreBoardObjects({
  documentId,
  from,
  ids,
  onChanged,
}: {
  documentId: string;
  from: { revisionId: string; text: string };
  ids: readonly string[];
  onChanged: () => void;
}): Promise<boolean> {
  const host = hostOf(documentId);
  const restored = await attempt(LABELS.notRestored, async () =>
    (await import("./restore-selected")).restoreSelected(host, from, ids),
  );
  if (!restored) return false;
  const undo = async () => {
    const undone = await attempt(LABELS.notUndone, async () =>
      (await import("./restore-selected")).undoRestore(host, restored.ids),
    );
    if (!undone) return;
    toast.success(LABELS.undone);
    onChanged();
  };
  toast.success(LABELS.restored(restored.ids.length), {
    description:
      restored.notes.length > 0 ? restored.notes.join(" ") : undefined,
    action: { label: LABELS.undo, onClick: () => void undo() },
  });
  onChanged();
  return true;
}
