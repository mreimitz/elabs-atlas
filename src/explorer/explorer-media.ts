/**
 * DG-157 — a document's Media in the explorer (concept RS-13 §5), pure so it is testable without
 * a DOM. A Media location is one document and one Media folder (`null`: the Media top level).
 * The items, the path, each item's menu, the move choices, the delete rule and the words live
 * here; the dialogs and the hooks are `media-actions.tsx`.
 */
import type { ManagedFolder } from "../managed/guards";
import { DELETE_COPY } from "../shell/copy";
import {
  MANAGED_ERROR_MESSAGES,
  explainedConflict,
  managedErrorMessage,
} from "../managed/client";
import type {
  MediaFolder,
  MediaItem,
  MediaListing,
} from "../managed/document-media";
import { buildMediaTree } from "../managed/document-media";
import type { MediaTreeNode } from "../managed/document-media";
import type { ExplorerItem } from "./explorer-items";

/** Where the explorer shows Media: one document's, at one of its folders. */
export interface MediaLocation {
  documentId: string;
  /** `null`: the Media top level. */
  folderId: string | null;
}

export const MEDIA_LABELS = {
  media: "Media",
  folder: "Folder",
  picture: "Picture",
  /** The detail card's actions and facts. */
  promote: "Promote to Image asset…",
  rename: "Rename…",
  move: "Move to…",
  // Not restorable from Trash: a picture leaves the document's Media (copy table, DG-199).
  delete: DELETE_COPY.confirm,
  open: "Open",
  newFolder: "New folder…",
  uploadPictures: "Upload pictures…",
  openMedia: "Media",
  detailEmpty: "Select a picture or folder to see its details.",
  type: "Type",
  size: "Size",
  addedAt: "Added",
  usedInDocument: "Used in the document",
  yes: "Yes",
  no: "No",
  previewAlt: (name: string) => `Preview of ${name}`,
  previewFailed: "The preview could not be loaded.",
  readOnly: "You can view this Media but not change it.",
  loadFailed: "The Media could not be loaded.",
  // Dialogs.
  renameItem: "Rename picture",
  renameFolder: "Rename folder",
  renameDescription:
    "Choose a new name. The text of the document is not changed.",
  renameSubmit: "Rename",
  renaming: "Renaming…",
  nameLabel: "Name",
  newFolderTitle: "New folder",
  newFolderDescription: "Create a folder in this Media folder.",
  newFolderSubmit: "Create folder",
  moveItem: (name: string) => `Move picture “${name}”`,
  moveFolder: (name: string) => `Move folder “${name}”`,
  moveDescription: "Choose a folder in this document's Media.",
  moveDestinations: "Destination folder",
  topLevel: "Media",
  current: "current",
  moveSubmit: "Move here",
  moving: "Moving…",
  cancel: "Cancel",
  close: "Close",
  deleteItem: (name: string) => `Delete picture “${name}”?`,
  deleteFolder: (name: string) => `Delete folder “${name}”?`,
  deleteItemDescription:
    "The picture is removed from this document's Media. Older versions of the document keep showing it.",
  deleteFolderDescription: "Atlas deletes a folder only when it is empty.",
  deleteConfirm: DELETE_COPY.confirm,
  deletedItem: (name: string) => `Picture “${name}” deleted`,
  deletedFolder: (name: string) => `Folder “${name}” deleted`,
  promoted: (title: string) => `Image asset “${title}” created`,
} as const;

/** The sentence for a picture that is used in the document's saved text (owner decision 5). */
export const MEDIA_IN_USE_SENTENCE = MANAGED_ERROR_MESSAGES["media-in-use"];

/**
 * The reason a picture cannot be deleted without asking the server, or `null`: it is linked from
 * the document's saved text. No request is sent then.
 */
export function mediaDeleteRefusal(item: MediaItem): string | null {
  return item.linkedInHead ? MEDIA_IN_USE_SENTENCE : null;
}

/** A refusal Atlas makes itself, before any request, with its own sentence. */
export class MediaRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaRefusal";
  }
}

/** The sentence for a refused Media write: Atlas's own refusal, else the server's sentence. */
export function mediaErrorMessage(error: unknown): string {
  if (error instanceof MediaRefusal) return error.message;
  // A non-empty folder is a 409 `conflict` carrying the server's own sentence.
  return explainedConflict(error) ?? managedErrorMessage(error);
}

const UNITS = ["bytes", "KB", "MB", "GB"] as const;

/** A size in readable units: "512 bytes", "1.5 KB", "12 MB". */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const text = value >= 10 ? Math.round(value).toString() : value.toFixed(1);
  return `${text.replace(/\.0$/, "")} ${UNITS[unit]}`;
}

/** A picture's type as a person reads it: "image/png" is "PNG". */
export function pictureTypeLabel(contentType: string): string {
  const subtype = contentType.split("/")[1] ?? contentType;
  const base = subtype.split("+")[0] ?? subtype;
  return base.toUpperCase();
}

const byName = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

/** `folderId` when the listing has that folder, else the top level. */
export function resolveMediaFolderId(
  listing: Pick<MediaListing, "folders">,
  folderId: string | null,
): string | null {
  return folderId !== null && listing.folders.some((f) => f.id === folderId)
    ? folderId
    : null;
}

function findNode(
  nodes: readonly MediaTreeNode[],
  id: string,
): MediaTreeNode | null {
  for (const node of nodes) {
    if (node.folder.id === id) return node;
    const inside = findNode(node.folders, id);
    if (inside) return inside;
  }
  return null;
}

/**
 * The browser's items for one Media folder: its sub-folders first, then its pictures, each by
 * name ignoring case (as the library's items are).
 */
export function mediaExplorerItems(
  documentId: string,
  listing: Pick<MediaListing, "folders" | "items" | "canWrite">,
  folderId: string | null,
): ExplorerItem[] {
  const tree = buildMediaTree(listing);
  const level =
    folderId === null ? tree : (findNode(tree.folders, folderId) ?? tree);
  const { canWrite } = listing;
  const folders = level.folders
    .map((node) => node.folder)
    .sort((a, b) => byName(a.name, b.name));
  const items = [...level.items].sort((a, b) => byName(a.name, b.name));
  return [
    ...folders.map((folder): ExplorerItem => ({
      kind: "media-folder",
      id: folder.id,
      documentId,
      folder,
      canWrite,
    })),
    ...items.map((item): ExplorerItem => ({
      kind: "media-item",
      id: item.id,
      documentId,
      item,
      canWrite,
    })),
  ];
}

/** The Media folders from the top level down to `folderId` (empty at the top level). */
export function mediaFolderPath(
  listing: Pick<MediaListing, "folders">,
  folderId: string | null,
): MediaFolder[] {
  const byId = new Map(listing.folders.map((f) => [f.id, f]));
  const path: MediaFolder[] = [];
  let current = folderId === null ? undefined : byId.get(folderId);
  for (let depth = 0; current && depth < 16; depth += 1) {
    if (path.some((f) => f.id === current?.id)) break;
    path.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return path;
}

/** One step of a Media location's path in the toolbar. */
export type MediaCrumb =
  | { kind: "library"; folder: ManagedFolder; index: number }
  | { kind: "document"; documentId: string; name: string }
  | { kind: "media"; name: string }
  | { kind: "media-folder"; folderId: string; name: string };

/**
 * The path of a Media location: the document's library path, the document, "Media", then the
 * Media sub-folders (the existing breadcrumb pattern; the last step is the current page).
 */
export function mediaCrumbs(input: {
  libraryPath: readonly ManagedFolder[];
  documentId: string;
  documentTitle: string;
  mediaPath: readonly MediaFolder[];
}): MediaCrumb[] {
  return [
    ...input.libraryPath.map((folder, index): MediaCrumb => ({
      kind: "library",
      folder,
      index,
    })),
    {
      kind: "document",
      documentId: input.documentId,
      name: input.documentTitle,
    },
    { kind: "media", name: MEDIA_LABELS.media },
    ...input.mediaPath.map((folder): MediaCrumb => ({
      kind: "media-folder",
      folderId: folder.id,
      name: folder.name,
    })),
  ];
}

/**
 * Where Backspace goes when it leaves Media: the document's own library folder with the document
 * selected, else (its lookup failed) the library folder already shown, so the key always works.
 */
export function mediaLeaveTarget(
  document: { id: string; folderId: string } | null,
  shownFolderId: string,
): { folderId: string; select: string | null } {
  return document
    ? { folderId: document.folderId, select: document.id }
    : { folderId: shownFolderId, select: null };
}

// ── Menus ───────────────────────────────────────────────────────────────────────────────

export type MediaMenuItem = "open" | "promote" | "rename" | "move" | "delete";

/**
 * What a Media item's menu offers: a folder Open, Rename, Move and Delete; a picture Promote,
 * Rename, Move and Delete. A reader (`canWrite: false`) gets no change: a folder keeps Open and
 * a picture has nothing to offer.
 */
export function mediaMenuItems(
  item: Extract<ExplorerItem, { kind: "media-folder" | "media-item" }>,
): MediaMenuItem[] {
  if (item.kind === "media-folder")
    return item.canWrite ? ["open", "rename", "move", "delete"] : ["open"];
  return item.canWrite ? ["promote", "rename", "move", "delete"] : [];
}

/** The ids of the Media background menu's entries. */
export type MediaNewItemId = "new-media-folder" | "upload-pictures";

/**
 * The Media background menu: Upload pictures (the upload dialog, filing only) and New folder,
 * both for a writer.
 */
export function mediaNewItems(canWrite: boolean): MediaNewItemId[] {
  return canWrite ? ["upload-pictures", "new-media-folder"] : [];
}

// ── Move ────────────────────────────────────────────────────────────────────────────────

export interface MediaMoveOption {
  /** `null`: the Media top level. */
  folderId: string | null;
  label: string;
  depth: number;
  /** The item or folder is there now. */
  current: boolean;
}

/**
 * The folders a Media item may be moved to, depth first: the top level, then every folder, with
 * the moved folder itself and everything under it left out. The server answers
 * `media-move-invalid` for the same cases and for a nesting that is too deep.
 */
export function mediaMoveOptions(
  listing: Pick<MediaListing, "folders">,
  moving:
    { kind: "folder"; folder: MediaFolder } | { kind: "item"; item: MediaItem },
): MediaMoveOption[] {
  const currentId =
    moving.kind === "folder" ? moving.folder.parentId : moving.item.folderId;
  const options: MediaMoveOption[] = [
    {
      folderId: null,
      label: MEDIA_LABELS.topLevel,
      depth: 0,
      current: currentId === null,
    },
  ];
  const tree = buildMediaTree({ folders: listing.folders, items: [] });
  const walk = (nodes: readonly MediaTreeNode[], depth: number) => {
    for (const node of nodes) {
      if (moving.kind === "folder" && node.folder.id === moving.folder.id)
        continue;
      options.push({
        folderId: node.folder.id,
        label: node.folder.name,
        depth,
        current: node.folder.id === currentId,
      });
      walk(node.folders, depth + 1);
    }
  };
  walk(tree.folders, 1);
  return options;
}
