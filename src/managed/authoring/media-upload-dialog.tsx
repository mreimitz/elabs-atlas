/**
 * DG-157: the picture upload dialog of a document's Media folder (RS-13 concept, section 5).
 * Choose or drop several files, file them into a Media folder (a new one on request), watch each
 * row (status, progress, Retry, Remove), and in "insert" mode tick the pictures to place at the
 * caret. Uploading only files pictures into Media; nothing starts ticked (owner decision 7). In
 * "file" mode (the explorer) there is no list and no Insert. The queue is
 * `media-upload-queue.ts`; this file draws it.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import {
  Button,
  Checkbox,
  Dialog,
  FileUpload,
  FileUploadDropzone,
  FileUploadList,
  Input,
  Label,
  Progress,
} from "@elabs-ai/components-ui";
import { FolderPicker } from "../../home/folder-picker";
import { DialogShell } from "../../shell/dialog-shell";
import type { FolderNode } from "../../home/starters";
import {
  buildMediaTree,
  mediaNameProblem,
  trimMediaName,
  type MediaFolder,
  type MediaItem,
  type MediaTreeNode,
} from "../document-media";
import { mediaActions, useDocumentMedia } from "../media-store";
import { managedClient } from "../store";
import { managedErrorMessage } from "../client";
import {
  MEDIA_TOP_LABEL,
  TOP_FOLDER_VALUE as TOP,
  announcementsBetween,
  createMediaUploadQueue,
  escapeStaysInFolderName,
  folderOptions,
  folderPath,
  listboxKey,
  listboxPictures,
  statusSentence,
  type MediaUploadEntry,
} from "./media-upload-queue";

export const MEDIA_DIALOG_LABELS = {
  insertTitle: "Add pictures",
  fileTitle: "Upload pictures",
  insertDescription:
    "Upload pictures into this document's Media folder, then tick the ones to insert.",
  fileDescription: "Upload pictures into this document's Media folder.",
  folder: "Folder",
  newFolder: "New folder",
  folderName: "Folder name",
  create: "Create",
  cancel: "Cancel",
  close: "Done",
  insert: "Insert",
  pictures: "Pictures in Media",
  noPictures: "No pictures in Media yet.",
  retry: "Retry",
  remove: "Remove",
  loadFailed: "The Media folder could not be read.",
} as const;

/** The Media folders as the folder picker's tree: the top level, its folders inside it. */
function mediaFolderTree(folders: readonly MediaFolder[]): FolderNode[] {
  const toNodes = (nodes: MediaTreeNode[]): FolderNode[] =>
    nodes.map((node) => ({
      path: node.folder.id,
      name: node.folder.name,
      children: toNodes(node.folders),
    }));
  return [
    {
      path: TOP,
      name: MEDIA_TOP_LABEL,
      children: toNodes(buildMediaTree({ folders, items: [] }).folders),
    },
  ];
}

/** A folder and the folders above it, outermost first; empty for the top level. */
function mediaFolderChain(
  folders: readonly MediaFolder[],
  folderId: string,
): MediaFolder[] {
  const chain: MediaFolder[] = [];
  const seen = new Set<string>();
  let at: string | null = folderId === TOP ? null : folderId;
  while (at !== null && !seen.has(at)) {
    seen.add(at);
    const folder = folders.find((f) => f.id === at);
    if (!folder) break;
    chain.unshift(folder);
    at = folder.parentId;
  }
  return chain;
}

// ── The dialog ──────────────────────────────────────────────────────────────────────────

export interface MediaUploadDialogProps {
  documentId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "insert" | "file";
  /** The folder the dialog starts in; `null` or absent is the Media top level. */
  initialFolderId?: string | null;
  /** The ticked pictures, in list order, when Insert is pressed (insert mode). */
  onInsert?: (items: MediaItem[]) => void;
  /** Called instead of the default focus return when the dialog has closed. */
  returnFocus?: () => void;
}

export function MediaUploadDialog(props: MediaUploadDialogProps) {
  const { open, onOpenChange } = props;
  // The body holds the upload queue and the ticks: it lives only while the dialog is open, so
  // closing cancels what is waiting and the next opening starts clean.
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? <UploadBody {...props} /> : null}
    </Dialog>
  );
}

function UploadBody({
  documentId,
  onOpenChange,
  mode,
  initialFolderId = null,
  onInsert,
  returnFocus,
}: MediaUploadDialogProps) {
  const id = useId();
  const media = useDocumentMedia(documentId);
  const listing = media.listing;
  const [folderId, setFolderId] = useState<string | null>(initialFolderId);
  const documentRef = useRef(documentId);
  useEffect(() => {
    documentRef.current = documentId;
  }, [documentId]);

  useEffect(() => {
    void mediaActions.load(documentId);
  }, [documentId]);

  const [queue] = useState(() =>
    createMediaUploadQueue<File>({
      upload: async (file, input, options) => {
        const id = documentRef.current;
        const tagged = await mediaActions.write(id, () =>
          managedClient().uploadMediaPicture(
            id,
            {
              file,
              name: input.name,
              contentType: file.type,
              folderId: input.folderId,
            },
            options,
          ),
        );
        return tagged.value;
      },
    }),
  );
  const entries = useSyncExternalStore(queue.subscribe, queue.get, queue.get);

  // Closing cancels what is waiting and aborts the running upload; added pictures stay.
  useEffect(() => () => queue.cancelAll(), [queue]);

  // One polite status region: each start, success and failure, then the final count.
  const [spoken, setSpoken] = useState<{ key: number; text: string }[]>([]);
  useEffect(() => {
    let before = queue.get();
    let key = 0;
    return queue.subscribe(() => {
      const after = queue.get();
      const lines = announcementsBetween(before, after);
      before = after;
      if (lines.length > 0)
        setSpoken((held) =>
          [...held, ...lines.map((text) => ({ key: ++key, text }))].slice(-40),
        );
    });
  }, [queue]);

  // Folders made in this dialog count as choices until the listing holds them.
  const [made, setMade] = useState<MediaFolder[]>([]);
  const folderChoices = useMemo(
    () => folderOptions(listing, made),
    [listing, made],
  );
  const allFolders = useMemo(() => {
    const known = new Set(listing?.folders.map((f) => f.id));
    return [
      ...(listing?.folders ?? []),
      ...made.filter((f) => !known.has(f.id)),
    ];
  }, [listing, made]);
  const folderTree = useMemo(() => mediaFolderTree(allFolders), [allFolders]);
  const effectiveFolder =
    folderId !== null && folderChoices.some((o) => o.value === folderId)
      ? folderId
      : null;

  const [naming, setNaming] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [folderError, setFolderError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const createFolder = async () => {
    const problem = mediaNameProblem(folderName);
    if (problem) {
      setFolderError(problem);
      return;
    }
    setCreating(true);
    setFolderError(null);
    try {
      const created = await mediaActions.write(documentId, () =>
        managedClient().createMediaFolder(documentId, {
          name: trimMediaName(folderName),
          parentId: effectiveFolder,
        }),
      );
      setMade((held) => [...held, created.value]);
      setFolderId(created.value.id);
      setNaming(false);
      setFolderName("");
    } catch (error) {
      setFolderError(managedErrorMessage(error));
    } finally {
      setCreating(false);
    }
  };

  const pictures = useMemo(
    () => listboxPictures(entries, listing),
    [entries, listing],
  );
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const chosen = pictures.filter((picture) => ticked.has(picture.id));
  const insert = () => {
    if (chosen.length === 0) return;
    onInsert?.(chosen);
    onOpenChange(false);
  };

  const uploadFiles = useMemo(
    () => entries.map((entry) => ({ id: entry.id, file: entry.file })),
    [entries],
  );

  const body = (
    <>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-folder`}>{MEDIA_DIALOG_LABELS.folder}</Label>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <FolderPicker
              id={`${id}-folder`}
              label={MEDIA_DIALOG_LABELS.folder}
              folders={folderTree}
              value={effectiveFolder ?? TOP}
              onChange={(value) => setFolderId(value === TOP ? null : value)}
              trail={(value) => [
                MEDIA_TOP_LABEL,
                ...mediaFolderChain(allFolders, value).map((f) => f.name),
              ]}
              ancestors={(value) =>
                value === TOP
                  ? []
                  : [
                      TOP,
                      ...mediaFolderChain(allFolders, value)
                        .slice(0, -1)
                        .map((f) => f.id),
                    ]
              }
            />
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => setNaming((was) => !was)}
            aria-expanded={naming}
          >
            {MEDIA_DIALOG_LABELS.newFolder}
          </Button>
        </div>
        {media.status === "error" ? (
          <p role="alert" className="text-meta text-destructive-text">
            {MEDIA_DIALOG_LABELS.loadFailed} {media.error}
          </p>
        ) : null}
        {naming ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-folder-name`}>
              {MEDIA_DIALOG_LABELS.folderName}
            </Label>
            <div className="flex items-center gap-2">
              <Input
                id={`${id}-folder-name`}
                data-media-folder-name=""
                value={folderName}
                autoFocus
                disabled={creating}
                aria-invalid={folderError ? true : undefined}
                aria-describedby={
                  folderError ? `${id}-folder-error` : undefined
                }
                onChange={(event) => {
                  setFolderName(event.target.value);
                  setFolderError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void createFolder();
                  } else if (event.key === "Escape") {
                    // The dialog's Escape handler leaves this one to the field.
                    event.preventDefault();
                    setNaming(false);
                  }
                }}
              />
              <Button
                type="button"
                disabled={creating}
                onClick={() => void createFolder()}
              >
                {MEDIA_DIALOG_LABELS.create}
              </Button>
            </div>
            {folderError ? (
              <p
                id={`${id}-folder-error`}
                role="alert"
                className="text-meta text-destructive-text"
              >
                {folderError}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      <FileUpload
        multiple
        files={uploadFiles}
        onFilesChange={(next) => {
          const known = new Set(entries.map((entry) => entry.id));
          const fresh = next
            .filter((item) => !known.has(item.id))
            .map((item) => item.file);
          if (fresh.length > 0) queue.add(fresh, effectiveFolder);
        }}
      >
        <FileUploadDropzone />
        <FileUploadList aria-live="off">
          {entries.map((entry) => (
            <UploadRow
              key={entry.id}
              entry={entry}
              onRetry={() => queue.retry(entry.id)}
              onRemove={() => queue.remove(entry.id)}
            />
          ))}
        </FileUploadList>
      </FileUpload>

      {mode === "insert" ? (
        <PictureListbox
          label={MEDIA_DIALOG_LABELS.pictures}
          pictures={pictures}
          folders={listing?.folders ?? []}
          ticked={ticked}
          onToggle={(pictureId) =>
            setTicked((held) => {
              const next = new Set(held);
              if (next.has(pictureId)) next.delete(pictureId);
              else next.add(pictureId);
              return next;
            })
          }
          onInsert={insert}
        />
      ) : null}

      <div role="status" aria-live="polite" className="sr-only">
        {spoken.map((line) => (
          <p key={line.key}>{line.text}</p>
        ))}
      </div>
    </>
  );
  const title =
    mode === "insert"
      ? MEDIA_DIALOG_LABELS.insertTitle
      : MEDIA_DIALOG_LABELS.fileTitle;
  const description =
    mode === "insert"
      ? MEDIA_DIALOG_LABELS.insertDescription
      : MEDIA_DIALOG_LABELS.fileDescription;
  const shared = {
    title,
    description,
    "data-media-upload": "",
    bodyClassName: "flex flex-col gap-4",
    onEscapeKeyDown: (event: {
      target: EventTarget | null;
      preventDefault: () => void;
    }) => {
      // Escape in the new-folder field cancels the field (its own key handler), not the
      // dialog and its uploads.
      if (escapeStaysInFolderName(event.target as Element | null))
        event.preventDefault();
    },
    onCloseAutoFocus: (event: Event) => {
      if (!returnFocus) return;
      event.preventDefault();
      returnFocus();
    },
  };
  // Adding pictures is its own end: a file dialog has a Close and nothing to confirm.
  return mode === "insert" ? (
    <DialogShell
      size="md"
      {...shared}
      secondary={{ label: MEDIA_DIALOG_LABELS.cancel }}
      primary={{
        label: MEDIA_DIALOG_LABELS.insert,
        disabled: chosen.length === 0,
        onClick: insert,
      }}
    >
      {body}
    </DialogShell>
  ) : (
    <DialogShell
      size="md"
      {...shared}
      variant="read-only"
      closeLabel={MEDIA_DIALOG_LABELS.close}
    >
      {body}
    </DialogShell>
  );
}

function UploadRow({
  entry,
  onRetry,
  onRemove,
}: {
  entry: MediaUploadEntry;
  onRetry: () => void;
  onRemove: () => void;
}) {
  const { state, file } = entry;
  const percent =
    state.status === "uploading" && state.total > 0
      ? Math.floor((state.sent / state.total) * 100)
      : state.status === "checking"
        ? 100
        : 0;
  const busy = state.status === "uploading" || state.status === "checking";
  return (
    <li
      data-slot="media-upload-row"
      data-status={state.status}
      className="flex flex-col gap-1 rounded-md border border-border bg-card px-3 py-2"
    >
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-body text-foreground">
          {file.name}
        </span>
        {state.status === "failed" && state.retryable ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`${MEDIA_DIALOG_LABELS.retry} ${file.name}`}
            onClick={onRetry}
          >
            {MEDIA_DIALOG_LABELS.retry}
          </Button>
        ) : null}
        {!busy && state.status !== "added" ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`${MEDIA_DIALOG_LABELS.remove} ${file.name}`}
            onClick={onRemove}
          >
            {MEDIA_DIALOG_LABELS.remove}
          </Button>
        ) : null}
      </div>
      <p
        className={
          state.status === "failed"
            ? "text-meta text-destructive-text"
            : "text-meta text-muted-foreground"
        }
      >
        {statusSentence(state)}
      </p>
      {busy ? (
        <Progress
          value={percent}
          className="h-1"
          aria-label={`${file.name}: ${statusSentence(state)}`}
        />
      ) : null}
    </li>
  );
}

function PictureListbox({
  label,
  pictures,
  folders,
  ticked,
  onToggle,
  onInsert,
}: {
  label: string;
  pictures: readonly MediaItem[];
  folders: readonly MediaFolder[];
  ticked: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onInsert: () => void;
}) {
  const id = useId();
  const [active, setActive] = useState(0);
  const at = Math.min(active, Math.max(pictures.length - 1, 0));
  const current = pictures[at];
  const currentId = current ? `${id}-${current.id}` : null;
  useEffect(() => {
    if (currentId)
      document.getElementById(currentId)?.scrollIntoView({ block: "nearest" });
  }, [currentId]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const result = listboxKey(event.key, at, pictures.length);
    if (result.kind === "none") return;
    event.preventDefault();
    if (result.kind === "move") setActive(result.index);
    else if (result.kind === "toggle" && current) onToggle(current.id);
    else if (result.kind === "insert") onInsert();
  };
  return (
    <div className="flex flex-col gap-2">
      <Label id={`${id}-label`}>{label}</Label>
      {pictures.length === 0 ? (
        <p className="text-meta text-muted-foreground">
          {MEDIA_DIALOG_LABELS.noPictures}
        </p>
      ) : (
        <div
          role="listbox"
          aria-multiselectable="true"
          aria-labelledby={`${id}-label`}
          aria-activedescendant={current ? `${id}-${current.id}` : undefined}
          tabIndex={0}
          data-slot="media-picture-list"
          onKeyDown={onKeyDown}
          className="focus-ring flex max-h-48 flex-col gap-1 overflow-y-auto rounded-md border border-border p-1"
        >
          {pictures.map((picture, index) => {
            const on = ticked.has(picture.id);
            return (
              <div
                key={picture.id}
                id={`${id}-${picture.id}`}
                role="option"
                aria-selected={on}
                data-active={index === at ? "" : undefined}
                onClick={() => {
                  setActive(index);
                  onToggle(picture.id);
                }}
                className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-body data-[active]:bg-accent"
              >
                {/* The option carries the state (aria-selected); the box only shows it, as the
                    brand Tree draws its checkboxes. */}
                <Checkbox
                  checked={on}
                  aria-hidden="true"
                  tabIndex={-1}
                  className="pointer-events-none shrink-0"
                />
                <span className="min-w-0 flex-1 truncate">{picture.name}</span>
                <span className="shrink-0 truncate text-meta text-muted-foreground">
                  {folderPath(folders, picture.folderId)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
