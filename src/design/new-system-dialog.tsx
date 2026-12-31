/**
 * DG-611: "New design system" with a place to live (RS-50 prototype "scope-new"). It asks for the
 * name, Where the system lives (a folder, or the workspace: the person's own area) and what to
 * start from: Empty (from Base), an official system "with your changes" (sends `basedOn`, so it
 * follows that system's updates; needs a folder) or a copy of another readable system (the
 * draft's copy request, into the chosen folder) or (DG-609) a file: a DESIGN.md, a PowerPoint or a
 * PDF, whose report shows once in the toast that follows. "Use it for this
 * folder" names the new system for the folder it lives in. It is offered only for a folder the
 * person manages; if the server refuses all the same, the person is told that the system was
 * created and the folder was not changed. Its one lime button is "Create and edit".
 *
 * DG-608 (C2): a system's own page opens the same dialog with `copyFrom`, so Start from begins at
 * a copy of that system; it is the one "New design system" action wherever it is offered.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { ManagedApiError } from "../managed/client";
import type { DesignImportReport } from "../managed/guards";
import { useKnownFolders, managedClient } from "../managed/store";
import { useExplorer } from "../explorer/explorer-store";
import { folderPath } from "../managed/folder-design-model";
import { managesFolder, useManagedSession } from "../managed/session";
import type {
  DesignSystemSummary,
  FolderDesignSystem,
} from "../managed/guards";
import {
  basableSystems,
  copyableSystems,
  followLine,
  newSystemRequest,
  type StartFrom,
} from "./design-system-model";
import {
  IMPORT_ACCEPT,
  IMPORT_FILE_WORDS,
  importFileProblem,
  importFormatOf,
  importReportWords,
  importRequest,
} from "./design-import-model";
import { StartChoice } from "./design-start-fields";
import {
  NewDesignBody,
  NewDesignDialog,
  type NewDesignDialogProps,
} from "./new-design-dialog";

/** The Where choice for no folder (a Select item cannot be an empty string). */
const WORKSPACE = "workspace";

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
  officialWith: (name: string) => `${name}, with your changes`,
  officialHint: "Follows the official system's updates. Needs a folder.",
  copy: "Copy of another design system",
  copyHint: "A separate system you can change freely.",
  import: "Import a file",
  importHint:
    "A DESIGN.md, a design tokens file, a PowerPoint or a PDF, up to 5 MB. Values from a PowerPoint or PDF are marked for you to check.",
  importFile: "File",
  copyOf: "Copy of",
  basedOn: "Based on",
  useForFolder: "Use it for this folder",
  useGone:
    "“Use it for this folder” is no longer offered. It needs a folder you manage.",
  folderUnchanged:
    "The design system was created, but the folder was not changed.",
} as const;

export function NewSystemDialog({
  open,
  onClose,
  ...rest
}: NewDesignDialogProps & { copyFrom?: string | null }) {
  return (
    <NewDesignDialog open={open} onClose={onClose}>
      <NewSystemBody onClose={onClose} {...rest} />
    </NewDesignDialog>
  );
}

function NewSystemBody({
  copyFrom,
  ...props
}: Omit<NewDesignDialogProps, "open"> & { copyFrom?: string | null }) {
  const folders = useKnownFolders();
  const current = useExplorer((s) => s.folderId);
  const choices = useMemo(
    () =>
      folders
        .filter((folder) => !folder.slot)
        .map((folder) => ({
          id: folder.id,
          path: folderPath(folders, folder.id),
        }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    [folders],
  );
  const [where, setWhere] = useState<string>(() =>
    choices.some((choice) => choice.id === current) ? (current ?? "") : "",
  );
  const [ticked, setUse] = useState(false);
  // Setting a folder's design system needs the folder's management: the tick is offered only
  // then, and a tick for another folder never counts. The server still decides.
  const session = useManagedSession();
  const mayUse = (folderId: string) => {
    const folder = folders.find((item) => item.id === folderId);
    return Boolean(folder && managesFolder(session, folder, folders));
  };
  const offered = mayUse(where);
  const use = ticked && offered;
  // Said once the option goes away after it was shown; nothing on the first render.
  const [said, setSaid] = useState("");
  const wasOffered = useRef(offered);
  useEffect(() => {
    if (wasOffered.current === offered) return;
    wasOffered.current = offered;
    setSaid(offered ? "" : NEW_SYSTEM_LABELS.useGone);
  }, [offered]);
  const [chosen, setFrom] = useState<StartFrom>(copyFrom ? "copy" : "empty");
  const [systems, setSystems] = useState<readonly DesignSystemSummary[]>([]);
  const [basedOn, setBasedOn] = useState<string | null>(null);
  const [copyOf, setCopyOf] = useState<string | null>(copyFrom ?? null);
  const [counts, setCounts] = useState<FolderDesignSystem["counts"] | null>(
    null,
  );
  // DG-609: the chosen file, why it cannot be sent, and the report of the import it made.
  const [file, setFile] = useState<File | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const report = useRef<DesignImportReport | null>(null);
  const fileId = useId();
  // One list read for the Start from choices; no per-system reads.
  useEffect(() => {
    const controller = new AbortController();
    managedClient()
      .getDesignSystems(controller.signal)
      .then(
        (list) => {
          if (!controller.signal.aborted) setSystems(list.systems);
        },
        () => undefined,
      );
    return () => controller.abort();
  }, []);
  const official = useMemo(() => basableSystems(systems), [systems]);
  const copyable = useMemo(() => copyableSystems(systems), [systems]);
  const basedId = basedOn ?? official[0]?.id ?? null;
  // A copy is offered only of a readable published system; a page's system that is not one
  // starts empty instead.
  const copyKnown =
    copyOf !== null && copyable.some((system) => system.id === copyOf);
  const copyId = copyKnown ? copyOf : (copyable[0]?.id ?? null);
  const from: StartFrom =
    chosen === "copy" &&
    (copyable.length === 0 || (copyOf !== null && !copyKnown))
      ? "empty"
      : chosen;
  const chooseFrom = (next: StartFrom) => {
    if (next === "copy" && !copyKnown) setCopyOf(null);
    setFrom(next);
  };
  // The folder's own read with counts: how many assets would follow the new system.
  useEffect(() => {
    setCounts(null);
    if (!where || !use) return;
    const controller = new AbortController();
    managedClient()
      .getFolderDesignSystem(where, controller.signal, true)
      .then(
        (state) => {
          if (!controller.signal.aborted) setCounts(state.counts ?? null);
        },
        () => undefined,
      );
    return () => controller.abort();
  }, [where, use]);
  return (
    <NewDesignBody
      {...props}
      slot="new-system"
      labels={NEW_SYSTEM_LABELS}
      noun="design system"
      blocked={from === "import" && (file === null || fileProblem !== null)}
      started={() => {
        const read = report.current;
        report.current = null;
        return read && from === "import"
          ? importReportWords(read)
          : { title: NEW_SYSTEM_LABELS.started };
      }}
      create={async (design) => {
        if (from !== "import")
          return managedClient().createDesignDraft(
            newSystemRequest({
              from,
              design,
              folderId: where,
              basedOn: basedId,
              copyOf: copyId,
            }),
          );
        const format = file ? importFormatOf(file.name) : null;
        if (!file || !format)
          throw new ManagedApiError(
            422,
            "validation-failed",
            IMPORT_FILE_WORDS.unknown,
          );
        let bytes: Uint8Array;
        try {
          bytes = new Uint8Array(await file.arrayBuffer());
        } catch {
          throw new ManagedApiError(
            422,
            "validation-failed",
            IMPORT_FILE_WORDS.unreadable,
          );
        }
        const made = await managedClient().importDesignSystem(
          importRequest({ format, bytes, design, folderId: where }),
        );
        report.current = made.report;
        return made.system;
      }}
      onCreated={async (draft) => {
        if (!where || !use) return;
        try {
          await managedClient().setFolderDesignSystem(where, draft.id);
        } catch (error) {
          toast.error(NEW_SYSTEM_LABELS.folderUnchanged, {
            description:
              error instanceof ManagedApiError ? error.message : undefined,
          });
        }
      }}
      before={
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="new-system-where">{NEW_SYSTEM_LABELS.where}</Label>
          <Select
            value={where || WORKSPACE}
            onValueChange={(next) => {
              const value = next === WORKSPACE ? "" : next;
              setWhere(value);
              if (!mayUse(value)) setUse(false);
              if (!value && from === "official") setFrom("empty");
            }}
          >
            <SelectTrigger id="new-system-where" data-slot="new-system-where">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={WORKSPACE}>
                {NEW_SYSTEM_LABELS.workspace}
              </SelectItem>
              {choices.map((choice) => (
                <SelectItem key={choice.id} value={choice.id}>
                  {choice.path}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      }
      after={
        <>
          <StartChoice<StartFrom>
            slot="new-system-from"
            label={NEW_SYSTEM_LABELS.startFrom}
            value={from}
            onValue={chooseFrom}
            options={[
              ...(where && official.length > 0
                ? [
                    {
                      value: "official" as const,
                      label: NEW_SYSTEM_LABELS.officialWith(
                        (official.find((s) => s.id === basedId) ?? official[0])
                          ?.label ?? "",
                      ),
                      hint: NEW_SYSTEM_LABELS.officialHint,
                    },
                  ]
                : []),
              {
                value: "import" as const,
                label: NEW_SYSTEM_LABELS.import,
                hint: NEW_SYSTEM_LABELS.importHint,
              },
              ...(copyable.length > 0
                ? [
                    {
                      value: "copy" as const,
                      label: NEW_SYSTEM_LABELS.copy,
                      hint: NEW_SYSTEM_LABELS.copyHint,
                    },
                  ]
                : []),
              {
                value: "empty" as const,
                label: NEW_SYSTEM_LABELS.empty,
                hint: NEW_SYSTEM_LABELS.emptyHint,
              },
            ]}
          />
          {from === "official" && official.length > 1 ? (
            <SystemSelect
              slot="new-system-based-on"
              label={NEW_SYSTEM_LABELS.basedOn}
              value={basedId}
              items={official}
              onValue={setBasedOn}
            />
          ) : null}
          {from === "import" ? (
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={fileId}>{NEW_SYSTEM_LABELS.importFile}</Label>
              <Input
                id={fileId}
                type="file"
                accept={IMPORT_ACCEPT}
                data-slot="new-system-import-file"
                aria-invalid={fileProblem ? true : undefined}
                aria-describedby={fileProblem ? `${fileId}-problem` : undefined}
                onChange={(event) => {
                  const chosen = event.target.files?.[0] ?? null;
                  setFile(chosen);
                  setFileProblem(chosen ? importFileProblem(chosen) : null);
                }}
              />
              {fileProblem ? (
                <p
                  id={`${fileId}-problem`}
                  role="alert"
                  className="text-meta text-destructive-text"
                  data-slot="new-system-import-problem"
                >
                  {fileProblem}
                </p>
              ) : null}
            </div>
          ) : null}
          {from === "copy" ? (
            <SystemSelect
              slot="new-system-copy-of"
              label={NEW_SYSTEM_LABELS.copyOf}
              value={copyId}
              items={copyable}
              onValue={setCopyOf}
            />
          ) : null}
          <p
            role="status"
            aria-live="polite"
            className="sr-only"
            data-slot="new-system-said"
          >
            {said}
          </p>
          {offered ? (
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
          {use ? (
            <Text variant="caption" tone="muted">
              {[
                followLine(counts),
                "The folder uses it once the system is published.",
              ]
                .filter(Boolean)
                .join(". ")}
            </Text>
          ) : null}
        </>
      }
    />
  );
}

function SystemSelect({
  slot,
  label,
  value,
  items,
  onValue,
}: {
  slot: string;
  label: string;
  value: string | null;
  items: readonly { id: string; label: string }[];
  onValue: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      <Select value={value ?? undefined} onValueChange={onValue}>
        <SelectTrigger aria-label={label} data-slot={slot}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.id} value={item.id}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
