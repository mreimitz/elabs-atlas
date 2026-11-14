/**
 * DG-300: "Shared with me" as each person's own folder tree, kept pure so tests pin it.
 *
 * - `buildSharedTree` places every Shared item by its `sharedPlacement`: the "Shared with
 *   everyone" group first, then the person's own folders (each with its subfolders and items),
 *   then the loose items at the top. An item without a placement, with a placement in a folder
 *   the person no longer has, or in the group while it is no longer shared with everyone, sits
 *   at the top.
 * - DG-301: a single diagram or document shared on its own (`documents`) is placed the same way,
 *   beside the folders in each place: loose ones at the top, Everyone shares in the group.
 * - Only the person reads or changes these folders; nothing here removes a shared item or its
 *   access. An item leaves the tree only when its access ends (the next Shared listing omits it).
 * - The in-page drag of a Shared item or an own folder (`SHARED_DRAG_TYPE`) is separate from the
 *   folder and document drag (`MANAGED_DRAG_TYPE`): an ordinary folder never takes it, and an
 *   arrangement target never takes an ordinary drag.
 */
import type {
  ManagedDocument,
  ManagedFolder,
  SharedArrangementFolder,
  SharedPlacement,
} from "./guards";
import { naturalCompare } from "../spec/natural-order";

/** The words of the Shared with me tree; every other label is the existing one. */
export const SHARED_TREE_LABELS = {
  everyone: "Shared with everyone",
  top: "Top of Shared with me",
  newFolder: "New folder…",
  rename: "Rename…",
  move: "Move to…",
  moveItem: "Move in Shared with me…",
  delete: "Delete folder…",
  areaActions: "Shared with me actions",
  folderActions: (name: string) => `Actions for ${name}`,
  expand: (name: string) => `Expand ${name}`,
  collapse: (name: string) => `Collapse ${name}`,
  newFolderTitle: "New folder in Shared with me",
  newFolderDescription:
    "Only you see this folder. It sorts what is shared with you; nobody's access changes.",
  name: "Name",
  create: "Create",
  renameTitle: (name: string) => `Rename ${name}`,
  renameDescription: "Only you see this folder.",
  save: "Rename",
  saving: "Renaming…",
  moveTitle: (name: string) => `Move ${name}`,
  moveDescription:
    "Choose where it sits in your Shared with me. Only you see this order; nobody's access changes.",
  moveSubmit: "Move",
  moving: "Moving…",
  destinations: "Destination",
  deleteTitle: (name: string) => `Delete ${name}?`,
  deleteDescription:
    "Its subfolders go with it. Everything in it goes back to the top of Shared with me; nothing shared with you is removed.",
  deleteSubmit: "Delete folder",
  deleting: "Deleting…",
  empty: "Empty",
} as const;

/** Names of the person's own folders: the contract's `MediaName` length. */
export const SHARED_FOLDER_NAME_MAX = 100;

/** An own folder's menu, in this order; there is never a remove entry for a shared item. */
export const ARRANGEMENT_FOLDER_MENU = [
  "new-folder",
  "rename",
  "move",
  "delete",
] as const;
/** A Shared item's own entry beside its usual ones: it only changes where the item sits. */
export const SHARED_ITEM_MENU = ["shared-move"] as const;
/** The Shared with me row's own menu. */
export const SHARED_AREA_MENU = ["new-folder"] as const;

/** DG-301: a diagram or document shared on its own, with where the person put it. */
export type SharedDocumentItem = ManagedDocument & {
  sharedPlacement?: SharedPlacement;
};

export interface SharedTreeNode {
  folder: SharedArrangementFolder;
  children: SharedTreeNode[];
  items: ManagedFolder[];
  /** DG-301: the single diagrams and documents placed in this folder. */
  documents: SharedDocumentItem[];
}

export interface SharedTree {
  /** The "Shared with everyone" group (drawn only when it holds something). */
  everyone: ManagedFolder[];
  /** The person's own folders at the top, each with what sits in it. */
  folders: SharedTreeNode[];
  /** Loose items: new shares and everything not placed elsewhere. */
  top: ManagedFolder[];
  /** DG-301: single diagrams and documents in the "Shared with everyone" group. */
  everyoneDocuments: SharedDocumentItem[];
  /** DG-301: loose single diagrams and documents. */
  topDocuments: SharedDocumentItem[];
}

// GitHub #18: natural order ("2" before "10", case-blind), as every tree.
const byName = (a: { name: string }, b: { name: string }) =>
  naturalCompare(a.name, b.name);

/** The tree of `items` (the Shared tops, in listing order) under the person's `arrangement`. */
export function buildSharedTree(
  items: readonly ManagedFolder[],
  arrangement: readonly SharedArrangementFolder[],
  documents: readonly SharedDocumentItem[] = [],
): SharedTree {
  const nodes = new Map<string, SharedTreeNode>();
  for (const folder of arrangement)
    nodes.set(folder.id, { folder, children: [], items: [], documents: [] });
  const roots: SharedTreeNode[] = [];
  for (const node of nodes.values()) {
    const parent =
      node.folder.parentId === null
        ? undefined
        : nodes.get(node.folder.parentId);
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  // Only folders reachable from a root are drawn (the server never stores a cycle; a broken
  // answer must not hide items in a folder nobody can reach).
  const reachable = new Set<string>();
  const visit = (list: SharedTreeNode[]) => {
    list.sort((a, b) => byName(a.folder, b.folder));
    for (const node of list) {
      if (reachable.has(node.folder.id)) continue;
      reachable.add(node.folder.id);
      visit(node.children);
    }
  };
  visit(roots);
  const tree: SharedTree = {
    everyone: [],
    folders: roots,
    top: [],
    everyoneDocuments: [],
    topDocuments: [],
  };
  const place = (placement: SharedPlacement | undefined) =>
    placement?.area === "everyone" && placement.sharedWithEveryone
      ? "everyone"
      : placement?.area === "folder" && reachable.has(placement.folderId)
        ? placement.folderId
        : "top";
  for (const item of items) {
    const where = place(item.sharedPlacement);
    if (where === "everyone") tree.everyone.push(item);
    else if (where === "top") tree.top.push(item);
    else nodes.get(where)!.items.push(item);
  }
  for (const document of documents) {
    const where = place(document.sharedPlacement);
    if (where === "everyone") tree.everyoneDocuments.push(document);
    else if (where === "top") tree.topDocuments.push(document);
    else nodes.get(where)!.documents.push(document);
  }
  return tree;
}

/** The value a placement takes in the Move dialog: `top`, `everyone` or a folder id. */
export function placementValue(placement: SharedPlacement | undefined): string {
  if (!placement) return "top";
  return placement.area === "folder" ? placement.folderId : placement.area;
}

/** The move body for a Move dialog value (`placementValue`'s inverse). */
export function placementFor(value: string): {
  area: SharedPlacement["area"];
  folderId?: string;
} {
  if (value === "top" || value === "everyone") return { area: value };
  return { area: "folder", folderId: value };
}

/** `folderId` and every folder below it. */
export function arrangementSubtree(
  arrangement: readonly SharedArrangementFolder[],
  folderId: string,
): Set<string> {
  const out = new Set([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of arrangement)
      if (
        folder.parentId !== null &&
        out.has(folder.parentId) &&
        !out.has(folder.id)
      ) {
        out.add(folder.id);
        grew = true;
      }
  }
  return out;
}

/**
 * The person's folders as Move destinations, depth first by name, without `excluded` and its
 * subtree (a folder never moves into itself).
 */
export function arrangementDestinations(
  arrangement: readonly SharedArrangementFolder[],
  excluded?: string,
): { folder: SharedArrangementFolder; depth: number }[] {
  const skip = excluded
    ? arrangementSubtree(arrangement, excluded)
    : new Set<string>();
  const out: { folder: SharedArrangementFolder; depth: number }[] = [];
  const walk = (nodes: SharedTreeNode[], depth: number) => {
    for (const node of nodes) {
      if (skip.has(node.folder.id)) continue;
      out.push({ folder: node.folder, depth });
      walk(node.children, depth + 1);
    }
  };
  walk(buildSharedTree([], arrangement).folders, 0);
  return out;
}

/** After deleting `folderId`: the folders left and the items placed in the deleted ones at the top. */
export function afterArrangementDelete<
  T extends { sharedPlacement?: SharedPlacement } = ManagedFolder,
>(
  items: readonly T[],
  arrangement: readonly SharedArrangementFolder[],
  folderId: string,
): { items: T[]; arrangement: SharedArrangementFolder[] } {
  const gone = arrangementSubtree(arrangement, folderId);
  return {
    arrangement: arrangement.filter((folder) => !gone.has(folder.id)),
    items: items.map((item) => {
      const placement = item.sharedPlacement;
      return placement?.area === "folder" && gone.has(placement.folderId)
        ? {
            ...item,
            sharedPlacement: {
              area: "top",
              sharedWithEveryone: placement.sharedWithEveryone,
            },
          }
        : item;
    }),
  };
}

/** The drag type of a Shared item or an own folder; never read by an ordinary folder. */
export const SHARED_DRAG_TYPE = "application/x-atlas-shared-arrangement";

export type SharedDrag =
  { kind: "item"; id: string } | { kind: "folder"; id: string };

let sharedDrag: SharedDrag | null = null;
/** The in-page drag (set on dragstart, cleared on dragend); a payload alone is never trusted. */
export function setSharedDrag(drag: SharedDrag | null): void {
  sharedDrag = drag;
}
export function currentSharedDrag(): SharedDrag | null {
  return sharedDrag;
}

/**
 * Whether a target takes the in-page drag: `top`, `everyone` (only an item shared with
 * everyone signed in) or one of the person's folders (never a folder into itself or below).
 */
export function sharedDropAccepts(
  target: string,
  drag: SharedDrag | null,
  items: readonly ManagedFolder[],
  arrangement: readonly SharedArrangementFolder[],
): boolean {
  if (!drag) return false;
  if (drag.kind === "item") {
    const item = items.find((entry) => entry.id === drag.id);
    if (!item) return false;
    if (placementValue(item.sharedPlacement) === target) return false;
    if (target === "everyone")
      return item.sharedPlacement?.sharedWithEveryone === true;
    return (
      target === "top" || arrangement.some((folder) => folder.id === target)
    );
  }
  if (target === "everyone") return false;
  const folder = arrangement.find((entry) => entry.id === drag.id);
  if (!folder) return false;
  if (target === "top") return folder.parentId !== null;
  if (folder.parentId === target) return false;
  return (
    arrangement.some((entry) => entry.id === target) &&
    !arrangementSubtree(arrangement, folder.id).has(target)
  );
}
