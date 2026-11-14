import { useState } from "react";
import { Dialog, toast } from "@elabs-ai/components-ui";
import { DIALOG_SHELL_LABELS, DialogShell } from "../shell/dialog-shell";
import { navigate } from "../routes/use-hash";
import { explainedConflict, managedErrorMessage } from "./client";
import { managedClient, managedNavActions } from "./store";
import { forgetManagedOpen } from "./recent";
import { TRASH_COPY } from "../shell/copy";

/** Move to Trash: restorable, so it never says Delete (copy table, DG-199). */
export const DELETE_DOCUMENT_LABELS = {
  title: TRASH_COPY.title,
  description: (name: string) =>
    `“${name}” moves to Trash. You can restore it from Trash as long as you still have access to its folder.`,
  confirm: TRASH_COPY.confirm,
  done: TRASH_COPY.done,
  openTrash: TRASH_COPY.openTrash,
  failed: TRASH_COPY.failed,
} as const;
const LABELS = DELETE_DOCUMENT_LABELS;

export interface DeleteTarget {
  id: string;
  title: string;
  folderId: string;
  /**
   * The ETag of the version the person is looking at (the document page). With it, a
   * colleague's change since then makes the delete 412 and nothing is deleted.
   */
  etag?: string;
}

/**
 * Soft delete (DG-65 step 2): DELETE with `If-Match`. The document page sends the ETag it
 * showed, so the delete applies only to that version. A sidebar row has no version on screen,
 * so it reads the current ETag first: that guards only against a change in the moment between
 * that read and the delete, not against one made before the menu was opened. A refused delete
 * changes nothing and says why.
 */
export async function deleteManagedDocument(
  target: DeleteTarget,
  { onRefused }: { onRefused?: () => void } = {},
): Promise<boolean> {
  try {
    const etag =
      target.etag ?? (await managedClient().getDocument(target.id)).etag;
    await managedClient().deleteDocument(target.id, etag);
  } catch (error) {
    const explained = explainedConflict(error);
    toast.error(LABELS.failed, {
      description: explained ?? managedErrorMessage(error),
    });
    // A refusal that explains itself holds whatever is tried again; anything else may pass on a retry.
    if (explained) onRefused?.();
    return false;
  }
  managedNavActions.forgetDocument(target.id);
  forgetManagedOpen(target.id);
  managedNavActions.refreshFolder(target.folderId);
  toast.success(LABELS.done(target.title), {
    action: {
      label: LABELS.openTrash,
      onClick: () => navigate({ kind: "managed", view: "trash" }),
    },
  });
  return true;
}

export function DeleteDocumentDialog({
  target,
  onOpenChange,
  onDeleted,
}: {
  target: DeleteTarget | null;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!pending) onOpenChange(open);
      }}
    >
      <DialogShell
        size="sm"
        variant="destructive"
        title={LABELS.title}
        description={target ? LABELS.description(target.title) : ""}
        secondary={{ label: DIALOG_SHELL_LABELS.cancel }}
        primary={{
          label: LABELS.confirm,
          busy: pending,
          onClick: () => {
            if (!target) return;
            setPending(true);
            // Failing keeps the dialog open beside its error toast, to try again; a refusal that
            // explains itself closes it (the toast stays), and so does success.
            void deleteManagedDocument(target, {
              onRefused: () => onOpenChange(false),
            }).then((deleted) => {
              setPending(false);
              if (!deleted) return;
              onOpenChange(false);
              onDeleted?.();
            });
          },
        }}
      />
    </Dialog>
  );
}
