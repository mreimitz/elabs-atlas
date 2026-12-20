/**
 * DG-611: "New design system" with a place to live (RS-50 prototype "scope-new"). It asks for the
 * name, Where the system lives (a folder, or the workspace: the person's own area) and what to
 * start from. Only "Empty, from Base" is built: the draft body has no field that bases a system
 * on an official one (following its updates) or copies another into a folder, and Import
 * belongs to DG-609. "Use it for this folder" names the new system for the folder it lives in;
 * the server refuses a system that is not yet published, and its message is shown. Its one lime
 * button is "Create and edit".
 */
import { useMemo, useState } from "react";
import { Checkbox, Label, Text, toast } from "@elabs-ai/components-ui";
import { ManagedApiError } from "../managed/client";
import { useKnownFolders, managedClient } from "../managed/store";
import { useExplorer } from "../explorer/explorer-store";
import { folderPath } from "../managed/folder-design-model";
import { StartChoice } from "./design-start-fields";
import {
  NewDesignBody,
  NewDesignDialog,
  type NewDesignDialogProps,
} from "./new-design-dialog";

export const NEW_SYSTEM_LABELS = {
  title: "New design system",
  description:
    "A design system holds the colours, type, logos, artwork and designs that stories, documents and diagrams are drawn with.",
  name: "Name",
  placeholder: "For example, Customer brand",
  id: "System id",
  idHelp: "Its designs take this id too. It cannot change later.",
  start: "Create and edit",
  starting: "Creating…",
  cancel: "Cancel",
  close: "Close",
  refused: "You can no longer start a design system here. Nothing was created.",
  started: "Design system created.",
  where: "Where",
  workspace: "Workspace (your own area)",
  startFrom: "Start from",
  empty: "Empty, from Base",
  emptyHint: "Changes only what you set.",
  useForFolder: "Use it for this folder",
} as const;

type From = "empty";

export function NewSystemDialog({
  open,
  onClose,
  ...rest
}: NewDesignDialogProps) {
  return (
    <NewDesignDialog open={open} onClose={onClose}>
      <NewSystemBody onClose={onClose} {...rest} />
    </NewDesignDialog>
  );
}

function NewSystemBody(props: Omit<NewDesignDialogProps, "open">) {
  const folders = useKnownFolders();
  const current = useExplorer((s) => s.folderId);
  const choices = useMemo(
    () =>
      folders
        .filter((folder) => !folder.slot)
        .map((folder) => ({ id: folder.id, path: folderPath(folders, folder.id) }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    [folders],
  );
  const [where, setWhere] = useState<string>(() =>
    choices.some((choice) => choice.id === current) ? (current ?? "") : "",
  );
  const [use, setUse] = useState(false);
  return (
    <NewDesignBody
      {...props}
      slot="new-system"
      labels={NEW_SYSTEM_LABELS}
      noun="design system"
      create={(design) =>
        managedClient().createDesignDraft({
          newPackage: design,
          ...(where ? { folderId: where } : {}),
        })
      }
      onCreated={async (draft) => {
        if (!where || !use) return;
        try {
          await managedClient().setFolderDesignSystem(where, draft.id);
        } catch (error) {
          toast.error(
            error instanceof ManagedApiError
              ? error.message
              : "The folder's design system was not set.",
          );
        }
      }}
      before={
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="new-system-where">{NEW_SYSTEM_LABELS.where}</Label>
          <select
            id="new-system-where"
            value={where}
            onChange={(event) => {
              setWhere(event.target.value);
              if (!event.target.value) setUse(false);
            }}
            className="focus-ring h-9 rounded-md border border-border bg-background px-2 text-body"
            data-slot="new-system-where"
          >
            <option value="">{NEW_SYSTEM_LABELS.workspace}</option>
            {choices.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.path}
              </option>
            ))}
          </select>
        </div>
      }
      after={
        <>
          <StartChoice<From>
            slot="new-system-from"
            label={NEW_SYSTEM_LABELS.startFrom}
            value="empty"
            onValue={() => undefined}
            options={[
              {
                value: "empty",
                label: NEW_SYSTEM_LABELS.empty,
                hint: NEW_SYSTEM_LABELS.emptyHint,
              },
            ]}
          />
          {where ? (
            <div className="flex items-center gap-2">
              <Checkbox
                id="new-system-use"
                checked={use}
                onCheckedChange={(next) => setUse(next === true)}
              />
              <Label htmlFor="new-system-use" className="font-normal">
                {NEW_SYSTEM_LABELS.useForFolder}
              </Label>
            </div>
          ) : null}
          {where && use ? (
            <Text variant="caption" tone="muted">
              The folder uses it once the system is published.
            </Text>
          ) : null}
        </>
      }
    />
  );
}
