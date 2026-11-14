/**
 * "New folder…" for the sidebar's folder menu and the Home folder tiles (DG-56): one dialog.
 *
 * Inside the person's own Personal tree the server makes them the only owner and the new folder
 * is theirs alone. Elsewhere the new folder can be marked restricted: it does not inherit the
 * parent's access and becomes a new access boundary, so only the people and groups granted on it
 * reach it (`CreateFolder.accessMode`). Inside Public every folder keeps the area's access
 * (the server refuses a restricted one, DG-126), so the choice is not offered there. The server
 * decides; a refusal stays in the dialog.
 */
import { useState } from "react";
import { Checkbox, Label, Text } from "@elabs-ai/components-ui";
import { NameDialog } from "./name-dialog";
import { sharedFolderLabel, sharedFolderText } from "./areas";
import { createFolderErrorMessage, createOwnedFolder } from "./folder-commands";
import type { ManagedFolder } from "./guards";
import { useManagedSession } from "./session";
import { managedClient, managedNavActions } from "./store";

export const NEW_FOLDER_LABELS = {
  title: "New folder",
  label: "Name",
  create: "Create",
  inPersonal: (folder: string) =>
    `The folder is created inside “${folder}” and stays private until you share it.`,
  inShared: (folder: string) =>
    `The folder is created inside “${folder}” with the same access as “${folder}”. You become its owner.`,
  restrict: "Restricted folder",
  restrictHint:
    "Does not inherit access from this folder’s parents. Only people and groups you grant on the new folder can open it; you can change this later under Share.",
} as const;

export interface NewFolderTarget {
  folder: ManagedFolder;
  /** In the caller's own Personal tree: no owners to name, no restriction to choose. */
  personal: boolean;
  /** The label for the Personal area when the parent is its root. */
  parentLabel?: string;
  /** Inside the Public area: every folder there is inherited, so no restriction to choose. */
  public?: boolean;
}

export function NewFolderDialog({
  target,
  onOpenChange,
  onCreated,
}: {
  target: NewFolderTarget | null;
  onOpenChange: (open: boolean) => void;
  /** The server created the folder (just before the dialog closes). */
  onCreated?: () => void;
}) {
  const session = useManagedSession();
  const [restricted, setRestricted] = useState(false);
  return (
    <NameDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) setRestricted(false);
        onOpenChange(open);
      }}
      title={NEW_FOLDER_LABELS.title}
      description={
        !target
          ? ""
          : target.personal
            ? NEW_FOLDER_LABELS.inPersonal(
                target.parentLabel ?? target.folder.name,
              )
            : NEW_FOLDER_LABELS.inShared(
                sharedFolderText(sharedFolderLabel(target.folder)),
              )
      }
      label={NEW_FOLDER_LABELS.label}
      submitLabel={NEW_FOLDER_LABELS.create}
      maxLength={4096}
      errorMessage={createFolderErrorMessage}
      onSubmit={async (name) => {
        if (!target) return;
        if (target.personal) {
          await managedNavActions.createPersonalFolder(target.folder.id, name);
          onCreated?.();
          return;
        }
        if (!session) return;
        const created = await createOwnedFolder(
          managedClient(),
          session.subject,
          target.folder.id,
          name,
          restricted && !target.public ? "restricted" : "inherited",
        );
        managedNavActions.addFolder(created);
        managedNavActions.toggle(target.folder.id, true);
        onCreated?.();
      }}
    >
      {target && !target.personal && !target.public ? (
        <div className="flex flex-col gap-1" data-slot="new-folder-restricted">
          <span className="flex items-start gap-2">
            <Checkbox
              id="new-folder-restricted"
              checked={restricted}
              onCheckedChange={(value) => setRestricted(value === true)}
            />
            <Label htmlFor="new-folder-restricted" className="font-medium">
              {NEW_FOLDER_LABELS.restrict}
            </Label>
          </span>
          <Text variant="meta" tone="muted">
            {NEW_FOLDER_LABELS.restrictHint}
          </Text>
        </div>
      ) : null}
    </NameDialog>
  );
}
