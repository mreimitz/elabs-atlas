/**
 * DG-157 — what the explorer does with a document's Media (concept RS-13 §5): the items' menu
 * entries (the same shape as the library's, drawn by the same menu and card), the "Upload
 * pictures" and "New folder" items of the background menu, the listing the browser reads, and
 * the dialogs that Upload, Rename, Move, Delete and Promote open. Every write goes through
 * `mediaActions.write`, which reloads the listing afterwards, and sends the ETag of the row the
 * listing holds.
 */
import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  FolderInput,
  FolderOpen,
  FolderPlus,
  ImageUp,
  Pencil,
  Trash2,
  Upload,
  type LucideIcon,
} from "lucide-react";
import {
  Alert,
  AlertDescription,
  ContextMenuItem,
  Dialog,
  Label,
  RadioGroup,
  RadioGroupItem,
  toast,
} from "@elabs-ai/components-ui";
import { PromoteImageDialog } from "../managed/authoring/image-promote-dialog";
import { MediaUploadDialog } from "../managed/authoring/media-upload-dialog";
import { onStorageAccount } from "../managed/account-storage";
import { managedClient } from "../managed/store";
import { MEDIA_NAME_MAX } from "../managed/document-media";
import {
  documentMediaState,
  mediaActions,
  useDocumentMedia,
} from "../managed/media-store";
import { NameDialog } from "../managed/name-dialog";
import { createStore } from "../state/create-store";
import { DialogShell } from "../shell/dialog-shell";
import { focusSoon } from "../shell/focus";
import type { BrowserListing } from "./explorer-catalog";
import { sortExplorerItems, type ExplorerItem } from "./explorer-items";
import {
  MEDIA_LABELS,
  MediaRefusal,
  mediaDeleteRefusal,
  mediaErrorMessage,
  mediaExplorerItems,
  mediaMenuItems,
  mediaMoveOptions,
  mediaNewItems,
  resolveMediaFolderId,
  type MediaLocation,
  type MediaMenuItem,
  type MediaNewItemId,
} from "./explorer-media";
import { explorerActions, useExplorer } from "./explorer-store";
import type { NewItem } from "./explorer-new-items";

export type MediaItemKinds = Extract<
  ExplorerItem,
  { kind: "media-folder" | "media-item" }
>;

/** A menu entry of a Media item: the library entries' shape, with its own ids. */
export interface MediaEntry {
  id: MediaMenuItem;
  label: string;
  Icon: LucideIcon;
  dialog: boolean;
  run: (trigger: HTMLElement | null) => void;
  href?: undefined;
}

// ── Requests (which dialog is open) ───────────────────────────────────────────────────

type MediaRequest =
  | {
      kind: "rename" | "move" | "delete" | "promote";
      target: MediaItemKinds;
      trigger: HTMLElement | null;
    }
  | {
      kind: "new-folder";
      documentId: string;
      parentId: string | null;
      trigger: HTMLElement | null;
    }
  | {
      /** The upload dialog in its filing mode, starting in `folderId` (`null`: the top level). */
      kind: "upload";
      documentId: string;
      folderId: string | null;
      trigger: HTMLElement | null;
    };

const requestStore = createStore<{ request: MediaRequest | null }>({
  request: null,
});

/** The one open Media dialog, or none. */
export const mediaRequests = {
  open(request: MediaRequest) {
    requestStore.set({ request });
  },
  close() {
    requestStore.set({ request: null });
  },
  current(): MediaRequest | null {
    return requestStore.get().request;
  },
};

// A dialog belongs to the person and the explorer that opened it: another account never gets it.
onStorageAccount(() => mediaRequests.close());

const BROWSER = '[data-slot="explorer-browser"]';

/** Focus goes back to the control the dialog was opened from, else the browser's keyboard item. */
function handFocusBack(trigger: HTMLElement | null) {
  focusSoon(
    () =>
      trigger?.isConnected
        ? trigger
        : document.querySelector<HTMLElement>(
            `${BROWSER} [data-explorer-item][tabindex="0"]`,
          ),
    () => document.querySelector<HTMLElement>(BROWSER),
  );
}

// ── Entries ───────────────────────────────────────────────────────────────────────────

/** The entries of a Media item's menu and card buttons, in the order the menu model gives. */
export function mediaEntries(item: MediaItemKinds): MediaEntry[] {
  const make = (id: MediaMenuItem): MediaEntry => {
    const dialog = (
      kind: "rename" | "move" | "delete" | "promote",
      label: string,
      Icon: LucideIcon,
    ): MediaEntry => ({
      id,
      label,
      Icon,
      dialog: true,
      run: (trigger) => mediaRequests.open({ kind, target: item, trigger }),
    });
    switch (id) {
      case "open":
        return {
          id,
          label: MEDIA_LABELS.open,
          Icon: FolderOpen,
          dialog: false,
          run: () => {
            explorerActions.setMediaFolder(item.id);
            focusSoon(() =>
              document.querySelector<HTMLElement>(
                `${BROWSER} [data-explorer-item][tabindex="0"]`,
              ),
            );
          },
        };
      case "promote":
        return dialog("promote", MEDIA_LABELS.promote, ImageUp);
      case "rename":
        return dialog("rename", MEDIA_LABELS.rename, Pencil);
      case "move":
        return dialog("move", MEDIA_LABELS.move, FolderInput);
      default:
        return dialog("delete", MEDIA_LABELS.delete, Trash2);
    }
  };
  return mediaMenuItems(item).map(make);
}

/**
 * The Media location's "New…" items (the toolbar's New menu and the background menu): Upload
 * pictures and New folder, only for a writer.
 */
export function useMediaNewItems(media: MediaLocation | null): NewItem[] {
  const listing = useDocumentMedia(media?.documentId ?? "").listing;
  if (!media || !listing) return [];
  const ids: MediaNewItemId[] = mediaNewItems(listing.canWrite);
  const folderId = resolveMediaFolderId(listing, media.folderId);
  return ids.map((id): NewItem =>
    id === "upload-pictures"
      ? {
          id: "upload-pictures",
          label: MEDIA_LABELS.uploadPictures,
          Icon: Upload,
          dialog: true,
          icon: <Upload aria-hidden="true" />,
          run: (trigger) =>
            mediaRequests.open({
              kind: "upload",
              documentId: media.documentId,
              folderId,
              trigger,
            }),
        }
      : {
          id: "new-media-folder",
          label: MEDIA_LABELS.newFolder,
          Icon: FolderPlus,
          dialog: true,
          icon: <FolderPlus aria-hidden="true" />,
          run: (trigger) =>
            mediaRequests.open({
              kind: "new-folder",
              documentId: media.documentId,
              parentId: folderId,
              trigger,
            }),
        },
  );
}

/** The Media entries drawn as right-click menu items (the library's `MenuEntryItems`' twin). */
export function MediaEntryItems({
  entries,
  trigger,
  onChoose,
}: {
  entries: readonly MediaEntry[];
  trigger: () => HTMLElement | null;
  onChoose?: () => void;
}): ReactNode {
  return entries.map((entry) => (
    <ContextMenuItem
      key={entry.id}
      data-menu-entry={entry.id}
      onSelect={() => {
        onChoose?.();
        entry.run(trigger());
      }}
    >
      <entry.Icon aria-hidden="true" />
      {entry.label}
    </ContextMenuItem>
  ));
}

// ── The browser's listing ─────────────────────────────────────────────────────────────

/** What the browser reads for a Media location: the same shape as a library folder's listing. */
export function useMediaBrowserListing(
  media: MediaLocation | null,
): BrowserListing & {
  name: string | null;
  /** The Media folder shown and its parent, as the browser's keys read them. */
  mediaLevel: { folderId: string | null; parentId: string | null };
} {
  const documentId = media?.documentId ?? "";
  const state = useDocumentMedia(documentId);
  useEffect(() => {
    if (documentId) void mediaActions.load(documentId);
  }, [documentId]);
  const { listing } = state;
  const folderId = media?.folderId ?? null;
  // The explorer's sort (DG-153) orders Media too; a Media item names no owner, so no person.
  const sort = useExplorer((s) => s.sort);
  const items = useMemo(
    () =>
      media && listing
        ? sortExplorerItems(
            mediaExplorerItems(media.documentId, listing, folderId),
            sort,
            null,
          )
        : [],
    [media, listing, folderId, sort],
  );
  const resolved = listing ? resolveMediaFolderId(listing, folderId) : null;
  const name =
    listing && resolved !== null
      ? (listing.folders.find((f) => f.id === resolved)?.name ?? null)
      : MEDIA_LABELS.media;
  const shown =
    resolved === null
      ? undefined
      : listing?.folders.find((f) => f.id === resolved);
  return {
    items,
    name,
    mediaLevel: { folderId: resolved, parentId: shown?.parentId ?? null },
    catalogFolder: null,
    catalogTrail: [],
    loading: listing === null && state.status !== "error",
    failed: state.status === "error",
    error: state.error,
    retry: true,
    more: false,
  };
}

// ── Writes (one request each; tests pass a client) ───────────────────────────────────

type MediaClient = Pick<
  ReturnType<typeof managedClient>,
  | "updateMediaFolder"
  | "updateMediaItem"
  | "deleteMediaFolder"
  | "deleteMediaItem"
>;

/** The ETag of the row the held listing has now (the row in the request may be older). */
function etagOf(target: MediaItemKinds): string {
  const listing = documentMediaState(target.documentId).listing;
  return target.kind === "media-folder"
    ? (listing?.folders.find((f) => f.id === target.id)?.etag ??
        target.folder.etag)
    : (listing?.items.find((i) => i.id === target.id)?.etag ??
        target.item.etag);
}

/** Rename a Media folder or picture; the listing is read again afterwards. */
export function renameMediaTarget(
  target: MediaItemKinds,
  name: string,
  client: MediaClient = managedClient(),
): Promise<unknown> {
  return mediaActions.write(target.documentId, (): Promise<unknown> =>
    target.kind === "media-folder"
      ? client.updateMediaFolder(
          target.documentId,
          target.id,
          { name },
          etagOf(target),
        )
      : client.updateMediaItem(
          target.documentId,
          target.id,
          { name },
          etagOf(target),
        ),
  );
}

/** Move a Media folder (into `destination`) or picture; `null` is the Media top level. */
export function moveMediaTarget(
  target: MediaItemKinds,
  destination: string | null,
  client: MediaClient = managedClient(),
): Promise<unknown> {
  return mediaActions.write(target.documentId, (): Promise<unknown> =>
    target.kind === "media-folder"
      ? client.updateMediaFolder(
          target.documentId,
          target.id,
          { parentId: destination },
          etagOf(target),
        )
      : client.updateMediaItem(
          target.documentId,
          target.id,
          { folderId: destination },
          etagOf(target),
        ),
  );
}

/**
 * Delete a Media folder or picture. A picture the document's saved text uses is refused here:
 * the sentence is thrown and no request is sent (owner decision 5).
 */
export async function deleteMediaTarget(
  target: MediaItemKinds,
  client: MediaClient = managedClient(),
): Promise<void> {
  if (target.kind === "media-item") {
    const refusal = mediaDeleteRefusal(target.item);
    if (refusal !== null) throw new MediaRefusal(refusal);
  }
  await mediaActions.write(target.documentId, (): Promise<unknown> =>
    target.kind === "media-folder"
      ? client.deleteMediaFolder(target.documentId, target.id, etagOf(target))
      : client.deleteMediaItem(target.documentId, target.id, etagOf(target)),
  );
}

// ── Dialogs ───────────────────────────────────────────────────────────────────────────

/** The Media dialogs; mounted once in the explorer. */
export function MediaDialogs() {
  // The explorer going (a route change closes it) takes an open dialog with it, so the next
  // Media does not bring back a delete confirmation for another document.
  useEffect(() => () => mediaRequests.close(), []);
  const request = useSyncExternalStore(
    requestStore.subscribe,
    () => requestStore.get().request,
    () => null,
  );
  if (!request) return null;
  const close = () => {
    mediaRequests.close();
    handFocusBack(request.trigger);
  };
  // Every one of these opens from a menu or a button that is gone by the time it closes.
  const returnFocus = () => handFocusBack(request.trigger);
  if (request.kind === "upload")
    return (
      <MediaUploadDialog
        documentId={request.documentId}
        open
        returnFocus={returnFocus}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        mode="file"
        initialFolderId={request.folderId}
      />
    );
  if (request.kind === "new-folder")
    return (
      <NameDialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={MEDIA_LABELS.newFolderTitle}
        description={MEDIA_LABELS.newFolderDescription}
        label={MEDIA_LABELS.nameLabel}
        submitLabel={MEDIA_LABELS.newFolderSubmit}
        maxLength={MEDIA_NAME_MAX}
        errorMessage={mediaErrorMessage}
        onSubmit={async (name) => {
          await mediaActions.write(request.documentId, () =>
            managedClient().createMediaFolder(request.documentId, {
              name,
              parentId: request.parentId,
            }),
          );
        }}
      />
    );
  const { target } = request;
  if (request.kind === "rename")
    return <RenameDialog target={target} onClose={close} />;
  if (request.kind === "move")
    return (
      <MoveDialog target={target} onClose={close} returnFocus={returnFocus} />
    );
  if (request.kind === "delete")
    return (
      <DeleteDialog target={target} onClose={close} returnFocus={returnFocus} />
    );
  if (target.kind !== "media-item") return null;
  return (
    <PromoteImageDialog
      open
      documentId={target.documentId}
      assetId={target.item.assetId}
      alt={target.item.name}
      returnFocus={returnFocus}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      onPromoted={(created) => {
        toast.success(MEDIA_LABELS.promoted(created.title));
      }}
    />
  );
}

function RenameDialog({
  target,
  onClose,
}: {
  target: MediaItemKinds;
  onClose: () => void;
}) {
  const folder = target.kind === "media-folder";
  const current = folder ? target.folder.name : target.item.name;
  return (
    <NameDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={folder ? MEDIA_LABELS.renameFolder : MEDIA_LABELS.renameItem}
      description={MEDIA_LABELS.renameDescription}
      label={MEDIA_LABELS.nameLabel}
      submitLabel={MEDIA_LABELS.renameSubmit}
      workingLabel={MEDIA_LABELS.renaming}
      maxLength={MEDIA_NAME_MAX}
      initialValue={current}
      errorMessage={mediaErrorMessage}
      onSubmit={async (name) => {
        await renameMediaTarget(target, name);
      }}
    />
  );
}

const TOP = "top";

function MoveDialog({
  target,
  onClose,
  returnFocus,
}: {
  target: MediaItemKinds;
  onClose: () => void;
  returnFocus: () => void;
}) {
  const { listing } = useDocumentMedia(target.documentId);
  const options = useMemo(
    () =>
      listing
        ? mediaMoveOptions(
            listing,
            target.kind === "media-folder"
              ? { kind: "folder", folder: target.folder }
              : { kind: "item", item: target.item },
          )
        : [],
    [listing, target],
  );
  const [value, setValue] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name =
    target.kind === "media-folder" ? target.folder.name : target.item.name;
  const submit = async () => {
    if (value === null || pending) return;
    const destination = value === TOP ? null : value;
    setPending(true);
    setError(null);
    try {
      await moveMediaTarget(target, destination);
      explorerActions.select(null);
      onClose();
    } catch (caught) {
      setError(mediaErrorMessage(caught));
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogShell
        size="md"
        title={
          target.kind === "media-folder"
            ? MEDIA_LABELS.moveFolder(name)
            : MEDIA_LABELS.moveItem(name)
        }
        description={MEDIA_LABELS.moveDescription}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        secondary={{ label: MEDIA_LABELS.cancel, disabled: pending }}
        primary={{
          label: pending ? MEDIA_LABELS.moving : MEDIA_LABELS.moveSubmit,
          disabled: value === null,
          busy: pending,
          onClick: () => void submit(),
        }}
      >
        <RadioGroup
          value={value ?? ""}
          onValueChange={setValue}
          aria-label={MEDIA_LABELS.moveDestinations}
          disabled={pending}
          className="flex flex-col gap-1"
        >
          {options.map((option) => {
            const id = `media-move-${option.folderId ?? TOP}`;
            return (
              <div
                key={option.folderId ?? TOP}
                className="flex items-center gap-2 rounded-sm py-0.5"
                style={{ paddingInlineStart: `${option.depth * 1.25}rem` }}
              >
                <RadioGroupItem
                  id={id}
                  value={option.folderId ?? TOP}
                  disabled={option.current}
                />
                <Label htmlFor={id} className="min-w-0 font-normal">
                  <span className="truncate">{option.label}</span>
                  {option.current ? (
                    <span className="text-meta text-muted-foreground">
                      {" "}
                      ({MEDIA_LABELS.current})
                    </span>
                  ) : null}
                </Label>
              </div>
            );
          })}
        </RadioGroup>
        {error ? (
          <Alert
            variant="destructive"
            role="alert"
            data-slot="media-move-error"
          >
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}

/** A picture used in the saved text only gets the reason and Close; anything else is confirmed. */
export function mediaDeleteDialogMode(
  target: MediaItemKinds,
): "refused" | "confirm" {
  return target.kind === "media-item" &&
    mediaDeleteRefusal(target.item) !== null
    ? "refused"
    : "confirm";
}

function DeleteDialog({
  target,
  onClose,
  returnFocus,
}: {
  target: MediaItemKinds;
  onClose: () => void;
  returnFocus: () => void;
}) {
  const folder = target.kind === "media-folder";
  const name = folder ? target.folder.name : target.item.name;
  // A picture used in the saved text is refused here, with no request (owner decision 5).
  const inUse =
    target.kind === "media-item" ? mediaDeleteRefusal(target.item) : null;
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(inUse);
  const confirm = async () => {
    if (pending || inUse !== null) return;
    setPending(true);
    setRefusal(null);
    try {
      await deleteMediaTarget(target);
      toast.success(
        folder
          ? MEDIA_LABELS.deletedFolder(name)
          : MEDIA_LABELS.deletedItem(name),
      );
      explorerActions.select(null);
      onClose();
    } catch (caught) {
      setRefusal(mediaErrorMessage(caught));
    } finally {
      setPending(false);
    }
  };
  if (mediaDeleteDialogMode(target) === "refused")
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogShell
          variant="read-only"
          size="sm"
          data-media-delete-refused=""
          title={MEDIA_LABELS.deleteItem(name)}
          description={inUse}
          closeLabel={MEDIA_LABELS.close}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocus();
          }}
        />
      </Dialog>
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogShell
        variant="destructive"
        size="sm"
        title={
          folder
            ? MEDIA_LABELS.deleteFolder(name)
            : MEDIA_LABELS.deleteItem(name)
        }
        description={
          folder
            ? MEDIA_LABELS.deleteFolderDescription
            : MEDIA_LABELS.deleteItemDescription
        }
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        secondary={{ label: MEDIA_LABELS.cancel, disabled: pending }}
        primary={{
          label: MEDIA_LABELS.deleteConfirm,
          busy: pending,
          onClick: () => void confirm(),
        }}
      >
        {refusal ? (
          <Alert
            variant="destructive"
            role="alert"
            data-slot="media-delete-refusal"
          >
            <AlertDescription>{refusal}</AlertDescription>
          </Alert>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}

// ── The document ──────────────────────────────────────────────────────────────────────

/** What the path and the way back need of the document whose Media is shown. */
export interface MediaDocument {
  id: string;
  title: string;
  folderId: string;
}

/** The document whose Media is shown (its title and library folder); `null` while it loads. */
export function useMediaDocument(
  documentId: string | null,
): MediaDocument | null {
  const [held, setHeld] = useState<MediaDocument | null>(null);
  useEffect(() => {
    if (documentId === null) return;
    const request = new AbortController();
    managedClient()
      .getDocument(documentId, request.signal)
      .then(({ value }) => {
        if (!request.signal.aborted)
          setHeld({
            id: value.id,
            title: value.title,
            folderId: value.folderId,
          });
      })
      .catch(() => {
        /* The path then shows the Media alone; the listing reports its own failure. */
      });
    return () => request.abort();
  }, [documentId]);
  return held !== null && held.id === documentId ? held : null;
}
