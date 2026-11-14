/**
 * DG-300: the Explorer's view of Shared with me, the person's own arrangement. It lists what the
 * sidebar tree shows at the same place (the group, their own folders, the folders shared with
 * them), through the browser's usual listing shape, so the grid, list, cards and menus are the
 * Explorer's own. The top is `shared.folderId === null`; opening an own folder shows its items
 * and subfolders. Nothing here removes, hides or unshares an item.
 */
import { useEffect, useMemo } from "react";
import { FolderPlus } from "lucide-react";
import { AREA_LABELS } from "../managed/areas";
import { inOpenAreaTree } from "../managed/library-collections";
import { topFolders } from "../managed/areas";
import type { SharedArrangementFolder } from "../managed/guards";
import {
  openSharedDialog,
  useSharedWritable,
} from "../managed/shared-with-me-tree";
import {
  SHARED_TREE_LABELS,
  buildSharedTree,
  type SharedDocumentItem,
} from "../managed/shared-tree";
import {
  managedNavActions,
  useKnownFolders,
  useManagedNav,
} from "../managed/store";
import type { BrowserListing } from "./explorer-catalog";
import {
  SHARED_EVERYONE_ID,
  sharedExplorerItems,
  sharedLevelOf,
  sortExplorerItems,
} from "./explorer-items";
import { useExplorer } from "./explorer-store";
import type { NewItem } from "./explorer-new-items";

export interface SharedLocation {
  folderId: string | null;
}

const NO_FOLDERS: SharedArrangementFolder[] = [];
const NO_DOCUMENTS: SharedDocumentItem[] = [];

/** The level shown, and the one above it (`null` too: the top). */
export interface SharedLevel {
  name: string;
  parent: string | null;
  /** The level's own id (`null`: the top). */
  folderId: string | null;
}

/** What the browser reads for a Shared with me location: the library listing's shape. */
export function useSharedBrowserListing(
  shared: SharedLocation | null,
): BrowserListing & { level: SharedLevel | null } {
  const state = useManagedNav((s) => s.shared);
  const known = useKnownFolders();
  const sort = useExplorer((s) => s.sort);
  useEffect(() => {
    if (shared && state.status === "idle") void managedNavActions.loadShared();
  }, [shared, state.status]);
  // The rest of the pages, so the person's order is whole.
  useEffect(() => {
    if (shared && state.status === "ready" && state.cursor)
      void managedNavActions.loadShared(true);
  }, [shared, state.status, state.cursor]);
  const arrangement =
    (state.arrangement as SharedArrangementFolder[] | undefined) ?? NO_FOLDERS;
  const tops = useMemo(
    () =>
      topFolders(state.folders).filter(
        (folder) =>
          folder.slot === undefined && !inOpenAreaTree(folder.id, known),
      ),
    [state.folders, known],
  );
  // DG-301: the single diagrams and documents shared on their own, beside the folders.
  const documents = state.documents ?? NO_DOCUMENTS;
  const tree = useMemo(
    () => buildSharedTree(tops, arrangement, documents),
    [tops, arrangement, documents],
  );
  const folderId = shared?.folderId ?? null;
  const level = shared
    ? sharedLevelOf(tree, arrangement, folderId, AREA_LABELS.shared)
    : undefined;
  const shown = shared !== null;
  // A level that is gone (deleted elsewhere) falls back to the top.
  const atLevel = level !== undefined;
  const items = useMemo(
    () =>
      shown
        ? sortExplorerItems(
            sharedExplorerItems(tree, atLevel ? folderId : null) ?? [],
            sort,
            null,
          )
        : [],
    [shown, tree, atLevel, folderId, sort],
  );
  return {
    items,
    level: shared
      ? level
        ? { ...level, folderId }
        : { name: AREA_LABELS.shared, parent: null, folderId: null }
      : null,
    catalogFolder: null,
    catalogTrail: [],
    loading: state.status === "loading" || state.status === "idle",
    failed: state.status === "error" && state.folders.length === 0,
    error: state.error,
    retry: true,
    more: false,
  };
}

/** The New menu of the view: New folder… in the level shown (the group's is the top). */
export function useSharedNewItems(shared: SharedLocation | null): NewItem[] {
  const writable = useSharedWritable();
  if (!shared || !writable) return [];
  const parentId =
    shared.folderId === null || shared.folderId === SHARED_EVERYONE_ID
      ? null
      : shared.folderId;
  return [
    {
      id: "new-folder",
      label: SHARED_TREE_LABELS.newFolder,
      Icon: FolderPlus,
      dialog: true,
      icon: <FolderPlus aria-hidden="true" />,
      run: () => openSharedDialog({ kind: "new", parentId }),
    },
  ];
}
