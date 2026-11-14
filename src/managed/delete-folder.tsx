/**
 * "Delete folder…" (owner requirement of 2026-10-04; GitHub #16, owner decision 2026-11-06):
 * confirm, then move the folder and everything inside it to Trash under its current ETag
 * (`deleteManagedFolder`). Success removes it from the sidebar and Home with a toast; a refusal
 * stays in the dialog and says what to do: the server's sentence naming what inside blocks the
 * move, a folder that changed or is gone (reload), or a server that cannot delete folders yet
 * (a calm note, not an error). The dialog cannot be dismissed while the request is out.
 */
import { useState } from "react";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  toast,
} from "@elabs-ai/components-ui";
import { DIALOG_SHELL_LABELS, DialogShell } from "../shell/dialog-shell";
import { focusSoon } from "../shell/focus";
import {
  deleteFolderErrorMessage,
  deleteFolderRefusal,
  deleteManagedFolder,
  type DeleteFolderRefusal,
} from "./folder-commands";
import { managedClient, managedNavActions } from "./store";

/** The command keeps its name (copy table, DG-199); the folder goes to Trash (GitHub #16). */
export const DELETE_FOLDER_LABELS = {
  title: (name: string) => `Delete folder “${name}”?`,
  description:
    "Atlas moves the folder and everything in it to Trash. You can restore it from there.",
  confirm: "Delete folder",
  done: (name: string) => `Folder “${name}” moved to Trash`,
  reload: "Reload folders",
} as const;

export interface DeleteFolderTarget {
  id: string;
  name: string;
  parentId: string | null;
}

/** After a delete: the parent folder's row, else the first row or control of the sidebar. */
function focusAfterDelete(parentId: string | null) {
  focusSoon(
    () =>
      (parentId
        ? document.querySelector<HTMLElement>(
            `[data-managed-folder="${CSS.escape(parentId)}"]`,
          )
        : null) ??
      document.querySelector<HTMLElement>(
        '[data-slot="managed-nav"] [data-managed-folder], [data-slot="managed-nav"] button',
      ),
  );
}

export function DeleteFolderDialog({
  target,
  onOpenChange,
  onDeleted,
}: {
  target: DeleteFolderTarget | null;
  onOpenChange: (open: boolean) => void;
  /** The server deleted the folder (just before the dialog closes). */
  onDeleted?: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<{
    kind: DeleteFolderRefusal;
    message: string;
  } | null>(null);
  // A new target starts without the previous one's refusal (adjusted while rendering).
  const [shownId, setShownId] = useState<string | null>(null);
  const targetId = target?.id ?? null;
  if (targetId !== shownId) {
    setShownId(targetId);
    setRefusal(null);
  }

  const confirm = () => {
    if (!target || pending) return;
    setPending(true);
    setRefusal(null);
    deleteManagedFolder(managedClient(), target.id).then(
      () => {
        setPending(false);
        managedNavActions.forgetFolder(target.id);
        toast.success(DELETE_FOLDER_LABELS.done(target.name));
        onDeleted?.();
        onOpenChange(false);
        focusAfterDelete(target.parentId);
      },
      (error: unknown) => {
        setPending(false);
        setRefusal({
          kind: deleteFolderRefusal(error),
          message: deleteFolderErrorMessage(error),
        });
      },
    );
  };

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
        title={target ? DELETE_FOLDER_LABELS.title(target.name) : ""}
        description={DELETE_FOLDER_LABELS.description}
        secondary={{ label: DIALOG_SHELL_LABELS.cancel }}
        primary={{
          label: DELETE_FOLDER_LABELS.confirm,
          busy: pending,
          onClick: confirm,
        }}
      >
        {refusal?.kind === "unavailable" ? (
          <Alert variant="info" role="status" data-slot="delete-folder-refusal">
            <AlertDescription>{refusal.message}</AlertDescription>
          </Alert>
        ) : refusal ? (
          <Alert
            variant="destructive"
            role="alert"
            data-slot="delete-folder-refusal"
          >
            <AlertDescription className="flex flex-col items-start gap-2">
              <span>{refusal.message}</span>
              {refusal.kind === "stale" ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void managedNavActions.refreshAll();
                    onOpenChange(false);
                  }}
                >
                  {DELETE_FOLDER_LABELS.reload}
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}
