/**
 * DG-157 task 8 — the sidebar's Media branch under a Markdown document: the rows a document's
 * Media expands to, the states shown instead of rows, the explorer arguments of a row, and the
 * expansion kept apart from the folders' (own key space; dropped when the account changes).
 */
import { createStore } from "../state/create-store";
import { MEDIA_LABELS } from "../explorer/explorer-media";
import { onStorageAccount } from "./account-storage";
import { buildMediaTree, type MediaTreeNode } from "./document-media";
import type { DocumentMediaState } from "./media-store";

export interface MediaRow {
  kind: "media" | "folder" | "picture";
  /** Unique within one document's branch. */
  key: string;
  name: string;
  /** Nesting depth; the document's own row is level 1. */
  level: number;
  documentId: string;
  /** The Media folder the row is (folder) or sits in (picture); `null` for Media itself. */
  folderId: string | null;
  itemId?: string;
  /** Expandable rows only (Media, folders). */
  open?: boolean;
  children: MediaRow[];
}

/** The document row itself (expands to its Media). */
export const mediaDocKey = (documentId: string) => `media-doc:${documentId}`;
export const mediaKey = (documentId: string) => `media:${documentId}`;
export const mediaFolderKey = (folderId: string) => `media-folder:${folderId}`;

export const sidebarMediaStore = createStore<{ expanded: ReadonlySet<string> }>(
  {
    expanded: new Set(),
  },
);

export const sidebarMediaActions = {
  toggle(key: string, open?: boolean): void {
    const expanded = new Set(sidebarMediaStore.get().expanded);
    if (open ?? !expanded.has(key)) expanded.add(key);
    else expanded.delete(key);
    sidebarMediaStore.set({ expanded });
  },
};

onStorageAccount(() => sidebarMediaStore.set({ expanded: new Set() }));

function folderRow(
  documentId: string,
  node: MediaTreeNode,
  level: number,
  expanded: ReadonlySet<string>,
): MediaRow {
  const open = expanded.has(mediaFolderKey(node.folder.id));
  return {
    kind: "folder",
    key: mediaFolderKey(node.folder.id),
    name: node.folder.name,
    level,
    documentId,
    folderId: node.folder.id,
    open,
    children: open ? childRows(documentId, node, level + 1, expanded) : [],
  };
}

function childRows(
  documentId: string,
  level: { folders: MediaTreeNode[]; items: MediaTreeNode["items"] },
  depth: number,
  expanded: ReadonlySet<string>,
): MediaRow[] {
  return [
    ...level.folders.map((node) =>
      folderRow(documentId, node, depth, expanded),
    ),
    ...level.items.map((picture): MediaRow => ({
      kind: "picture",
      key: `media-item:${picture.id}`,
      name: picture.name,
      level: depth,
      documentId,
      folderId: picture.folderId,
      itemId: picture.id,
      children: [],
    })),
  ];
}

/** The "Media" row of a document with what it expands to (nothing while collapsed). */
export function mediaRow(
  documentId: string,
  listing: Parameters<typeof buildMediaTree>[0] | null,
  expanded: ReadonlySet<string>,
): MediaRow {
  const open = expanded.has(mediaKey(documentId));
  return {
    kind: "media",
    key: mediaKey(documentId),
    name: MEDIA_LABELS.media,
    level: 2,
    documentId,
    folderId: null,
    open,
    children:
      open && listing
        ? childRows(documentId, buildMediaTree(listing), 3, expanded)
        : [],
  };
}

/** What an open Media shows when it has no rows to show (a held list stays visible). */
export function mediaPlaceholder(
  state: DocumentMediaState,
): "loading" | "error" | "empty" | null {
  if (state.status === "error") return "error";
  if (!state.listing) return "loading";
  return state.listing.folders.length === 0 && state.listing.items.length === 0
    ? "empty"
    : null;
}

/** The arguments of `explorerActions.openMedia` for choosing a row. */
export function mediaOpenArgs(
  row: MediaRow,
): [string, string | null, string | undefined] {
  return [row.documentId, row.folderId, row.itemId];
}
