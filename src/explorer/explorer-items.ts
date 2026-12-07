/**
 * DG-153 — what the explorer's browser lists (concept RS-11 §6.4, §6.12), pure so it is testable
 * without a DOM. A folder's subfolders come first (the fixed ones in the area's order, then the
 * others by name), then its documents by title; `sortExplorerItems` then orders them by the
 * person's sort (`explorer-sort.ts`). The listing is the tree's own (`managedNavActions`'
 * per-folder pages), so the tree and the browser never disagree.
 */
import type { CatalogEntry } from "../catalog/catalog-entry";
import {
  FOLDER_SLOTS,
  type ManagedDocument,
  type SharedArrangementFolder,
} from "../managed/guards";
import type { ManagedFolder } from "../managed/guards";
import {
  SHARED_TREE_LABELS,
  type SharedDocumentItem,
  type SharedTree,
  type SharedTreeNode,
} from "../managed/shared-tree";
import { childFolders, sharedFolderLabel } from "../managed/areas";
import {
  isOneItemFolder,
  isProfileFolder,
  shownChildFolders,
} from "../managed/profile/profile-folder";
import { kindLabel } from "../managed/asset-kinds";
import type { DragItem } from "../managed/drop-move";
import { sidebarDocuments } from "../managed/library-collections";
import type { MediaFolder, MediaItem } from "../managed/document-media";
import {
  hasMoreDocuments,
  isDraftListing,
  type FolderDocuments,
  type FolderListing,
} from "../managed/store";
import { EXPLORER_LABELS } from "./explorer-labels";
import { MEDIA_LABELS } from "./explorer-media";
import { BLOCKS_EXPLORER_LABELS, blockKindLabel } from "./explorer-blocks";
import type { BlockSummary } from "../managed/document-blocks";
import type {
  ExplorerGroup,
  ExplorerSort,
  ExplorerSortKey,
} from "./explorer-sort";

/**
 * A catalog folder shown in the Public Catalog folder (until DG-129 makes them library folders):
 * a vendor ("generic"), one of its folders ("generic/analytics"), or a group root ("vendors").
 */
export interface CatalogFolderItem {
  /** The catalog path, which is also the item's id. */
  id: string;
  name: string;
  /** The vendor the path is in; `null` for a group root, which holds vendors. */
  vendor: string | null;
}

/** A vendor's own folder (its top level), not one of its folders or a group root. */
export const isVendorRoot = (folder: CatalogFolderItem): boolean =>
  folder.vendor === folder.id;

export type ExplorerItem =
  | {
      kind: "folder";
      id: string;
      folder: ManagedFolder;
      /** DG-300: a folder shared with the person, listed in their Shared with me view. */
      sharedTop?: true;
      /**
       * DG-315: a project, or a product without sub-products: one item with nothing beneath it,
       * so it opens no column (`isOneItemFolder`).
       */
      oneItem?: true;
    }
  /**
   * DG-300: one of the person's own folders in Shared with me, or (`folder` null, id
   * `SHARED_EVERYONE_ID`) the "Shared with everyone" group. Not a library folder.
   */
  | {
      kind: "shared-folder";
      id: string;
      folder: SharedArrangementFolder | null;
    }
  | {
      kind: "document";
      id: string;
      listing: FolderListing;
      /** The authoring entry, or `null` for a library entry the person only reads. */
      draft: ManagedDocument | null;
    }
  | { kind: "catalog-folder"; id: string; catalog: CatalogFolderItem }
  | { kind: "catalog-entry"; id: string; entry: CatalogEntry }
  /** DG-157: a folder of one document's Media. `canWrite` is the listing's. */
  | {
      kind: "media-folder";
      id: string;
      documentId: string;
      folder: MediaFolder;
      canWrite: boolean;
    }
  /** DG-157: a picture filed in one document's Media. */
  | {
      kind: "media-item";
      id: string;
      documentId: string;
      item: MediaItem;
      canWrite: boolean;
    }
  /** DG-165: a block of one document's Blocks. `canWrite` is the listing's. */
  | {
      kind: "block-item";
      id: string;
      documentId: string;
      block: BlockSummary;
      canWrite: boolean;
    };

/** The id of the "Shared with everyone" group in the Shared with me view. */
export const SHARED_EVERYONE_ID = "everyone";

/**
 * DG-300: what the Shared with me view lists at `level` (`null`: the top): the top is the group
 * (when it holds something), the person's own folders, then the loose items; a group or an own
 * folder lists what the sidebar shows inside it. `undefined`: the level no longer exists.
 * DG-301: single diagrams and documents shared on their own follow the folders in each place
 * (the tree's `documents`); a tree built before DG-301 has none.
 */
export function sharedExplorerItems(
  tree: SharedTree,
  level: string | null,
): ExplorerItem[] | undefined {
  const shared = (item: ManagedFolder): ExplorerItem => ({
    kind: "folder",
    id: item.id,
    folder: item,
    sharedTop: true,
  });
  const own = (node: SharedTreeNode): ExplorerItem => ({
    kind: "shared-folder",
    id: node.folder.id,
    folder: node.folder,
  });
  const single = (document: SharedDocumentItem): ExplorerItem => ({
    kind: "document",
    id: document.id,
    listing: document,
    draft: document,
  });
  const everyoneDocuments = tree.everyoneDocuments ?? [];
  if (level === null)
    return [
      ...(tree.everyone.length > 0 || everyoneDocuments.length > 0
        ? [
            {
              kind: "shared-folder",
              id: SHARED_EVERYONE_ID,
              folder: null,
            } as ExplorerItem,
          ]
        : []),
      ...tree.folders.map(own),
      ...tree.top.map(shared),
      ...(tree.topDocuments ?? []).map(single),
    ];
  if (level === SHARED_EVERYONE_ID)
    return [...tree.everyone.map(shared), ...everyoneDocuments.map(single)];
  const node = findSharedNode(tree.folders, level);
  return node
    ? [
        ...node.children.map(own),
        ...node.items.map(shared),
        ...(node.documents ?? []).map(single),
      ]
    : undefined;
}

/** The node of an own folder in the tree (depth first). */
export function findSharedNode(
  nodes: readonly SharedTreeNode[],
  id: string,
): SharedTreeNode | undefined {
  for (const node of nodes) {
    if (node.folder.id === id) return node;
    const found = findSharedNode(node.children, id);
    if (found) return found;
  }
  return undefined;
}

/** What the view's name and Backspace read at `level`: its name and the level above. */
export function sharedLevelOf(
  tree: SharedTree,
  arrangement: readonly SharedArrangementFolder[],
  level: string | null,
  rootName: string,
): { name: string; parent: string | null } | undefined {
  if (level === null) return { name: rootName, parent: null };
  if (level === SHARED_EVERYONE_ID)
    return { name: SHARED_TREE_LABELS.everyone, parent: null };
  const folder = arrangement.find((entry) => entry.id === level);
  return folder && findSharedNode(tree.folders, level)
    ? { name: folder.name, parent: folder.parentId }
    : undefined;
}

const byName = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

const slotRank = (folder: ManagedFolder): number =>
  folder.slot ? FOLDER_SLOTS.indexOf(folder.slot) : FOLDER_SLOTS.length;

/**
 * The browser's items for `folder`: subfolders (fixed first, then by name), then documents by
 * title. DG-315: a project or product lists none of its documents, and a product only its
 * sub-products (`shownChildFolders`), as the sidebar tree does.
 */
export function explorerItems(
  folder: ManagedFolder,
  known: readonly ManagedFolder[],
  docs: FolderDocuments | undefined,
): ExplorerItem[] {
  const folders = shownChildFolders(
    folder,
    childFolders(known, folder.id),
  ).sort((a, b) => slotRank(a) - slotRank(b) || byName(a.name, b.name));
  const documents = isProfileFolder(folder)
    ? []
    : [...sidebarDocuments(folder, docs?.items ?? [])].sort((a, b) =>
        byName(a.title, b.title),
      );
  return [
    ...folders.map((child): ExplorerItem => ({
      kind: "folder",
      id: child.id,
      folder: child,
      ...(isOneItemFolder(child, childFolders(known, child.id))
        ? { oneItem: true as const }
        : {}),
    })),
    ...documents.map((listing): ExplorerItem => ({
      kind: "document",
      id: listing.id,
      listing,
      draft: isDraftListing(listing) ? listing : null,
    })),
  ];
}

/** A folder's count: the items listed, and whether documents are left past the loaded pages. */
export interface FolderCount {
  count: number;
  /** More documents to page: the card says "N+ items". */
  more: boolean;
}

/**
 * How many items a folder card says the folder holds (its cover and its "Folder · N items"):
 * the browser's own count for it, once every folder is indexed and its documents are loaded.
 * A folder with documents left to page counts what is loaded, `more` saying there is more.
 * `null`: unknown, so the card says no number. The Public Catalog folder also lists the
 * catalog, which is not counted here.
 */
export function folderItemCount(
  folder: ManagedFolder,
  known: readonly ManagedFolder[],
  docs: FolderDocuments | undefined,
  foldersKnown: boolean,
): FolderCount | null {
  if (!foldersKnown || folder.slot === "catalog-root") return null;
  if (docs?.status !== "ready") return null;
  return {
    count: explorerItems(folder, known, docs).length,
    more: hasMoreDocuments(docs),
  };
}

/** DG-319: an item's tags (a library folder's or document's); none for anything else. */
export function itemTags(item: ExplorerItem): readonly string[] | undefined {
  if (item.kind === "folder") return item.folder.tags;
  if (item.kind === "document") return item.listing.tags ?? item.draft?.tags;
  return undefined;
}

/** What every view says of an item, and what the sort compares (`explorer-sort.ts`). */
export interface ItemFacts {
  name: string;
  kind: string;
  /** "You" for the signed-in person, else the owner's name; `null` when none is known. */
  owner: string | null;
  /** The owner's subject id, for their picture (`PersonAvatar`); `null` when none is known. */
  ownerId: string | null;
  status: string | null;
  /** Contract `date-time`s; absent from an older server and on catalog items. */
  createdAt: string | null;
  updatedAt: string | null;
  restricted: boolean;
  privateDraft: boolean;
}

/** No proposals known (`explorer-proposed.ts`): every draft is a Draft. */
const NONE_PROPOSED: ReadonlySet<string> = new Set();

/**
 * An item's facts for the person `selfId` (`null`: no session). `proposed`: the head revisions
 * waiting in Reviews (DG-154, `explorer-proposed.ts`); a draft whose head is one is Proposed.
 */
export function itemFacts(
  item: ExplorerItem,
  selfId: string | null,
  proposed: ReadonlySet<string> = NONE_PROPOSED,
): ItemFacts {
  if (item.kind === "folder") {
    const { folder } = item;
    const { name, from } = sharedFolderLabel(folder);
    const own = selfId !== null && folder.ownerIds.includes(selfId);
    return {
      name,
      kind: EXPLORER_LABELS.folder,
      // A colleague's Personal folder without a named owner (an older server) keeps "in X's Personal".
      owner: own
        ? EXPLORER_LABELS.you
        : (folder.owner?.displayName ?? from ?? null),
      ownerId: own ? selfId : (folder.owner?.id ?? folder.ownerIds[0] ?? null),
      status: null,
      createdAt: folder.createdAt ?? null,
      updatedAt: folder.updatedAt ?? null,
      restricted: folder.accessMode === "restricted",
      privateDraft: false,
    };
  }
  if (item.kind === "shared-folder") {
    const { folder } = item;
    return {
      name: folder?.name ?? SHARED_TREE_LABELS.everyone,
      kind: EXPLORER_LABELS.folder,
      // The person's own order: nobody else sees these folders.
      owner: folder && selfId !== null ? EXPLORER_LABELS.you : null,
      ownerId: folder ? selfId : null,
      status: null,
      createdAt: folder?.createdAt ?? null,
      updatedAt: folder?.updatedAt ?? null,
      restricted: false,
      privateDraft: false,
    };
  }
  if (item.kind === "document") {
    const { listing, draft } = item;
    const ownerId = draft ? draft.ownerId : listing.owner?.id;
    const owner =
      selfId !== null && ownerId === selfId
        ? EXPLORER_LABELS.you
        : (listing.owner?.displayName ?? null);
    const status = draft
      ? proposed.has(draft.headRevisionId)
        ? "proposed"
        : documentStatus(draft)
      : "published";
    return {
      name: listing.title,
      kind: kindLabel(listing.kind),
      owner,
      ownerId: ownerId ?? null,
      status: EXPLORER_LABELS[status],
      createdAt: listing.createdAt ?? null,
      updatedAt: listing.updatedAt ?? null,
      restricted: false,
      privateDraft: draft?.visibility === "private",
    };
  }
  // DG-157: a document's Media folder or picture. No owner or status; filed, never edited.
  if (item.kind === "media-folder" || item.kind === "media-item")
    return {
      name: item.kind === "media-folder" ? item.folder.name : item.item.name,
      kind:
        item.kind === "media-folder"
          ? MEDIA_LABELS.folder
          : MEDIA_LABELS.picture,
      owner: null,
      ownerId: null,
      status: null,
      createdAt:
        item.kind === "media-folder"
          ? item.folder.createdAt
          : item.item.createdAt,
      updatedAt: null,
      restricted: false,
      privateDraft: false,
    };
  // DG-165: a document's block. No owner; the list's Status cell carries its version, and the
  // last revision is its modified time.
  if (item.kind === "block-item")
    return {
      name: item.block.title,
      kind: blockKindLabel(item.block),
      owner: null,
      ownerId: null,
      status: BLOCKS_EXPLORER_LABELS.versionText(item.block.revision.number),
      createdAt: item.block.createdAt,
      updatedAt: item.block.revision.createdAt,
      restricted: false,
      privateDraft: false,
    };
  // Catalog items: a catalog folder of the Public Catalog folder, or an entry. No owner, no times.
  return {
    name: item.kind === "catalog-folder" ? item.catalog.name : item.entry.label,
    kind:
      item.kind === "catalog-folder"
        ? catalogFolderKind(item.catalog)
        : kindLabel("catalog-entry"),
    owner: null,
    ownerId: null,
    status: null,
    createdAt: null,
    updatedAt: null,
    restricted: false,
    privateDraft: false,
  };
}

/** What a catalog folder is called: a vendor's own folder is a Vendor, any other a Folder. */
export function catalogFolderKind(folder: CatalogFolderItem): string {
  return isVendorRoot(folder) ? EXPLORER_LABELS.vendor : EXPLORER_LABELS.folder;
}

// ── The sort (`explorer-sort.ts` has its rules) ─────────────────────────────────────────

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Catalog folders, then folders, then documents, then catalog entries. */
const GROUP: Record<ExplorerItem["kind"], number> = {
  "catalog-folder": 0,
  folder: 1,
  "shared-folder": 1,
  "media-folder": 1,
  document: 2,
  "media-item": 2,
  "block-item": 2,
  "catalog-entry": 3,
};

interface Keyed {
  item: ExplorerItem;
  facts: ItemFacts;
  /** By Name: a fixed folder's place in its area, a catalog folder's in the catalog; 0 otherwise. */
  rank: number;
}

const time = (value: string | null): number | null => {
  if (value === null) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
};

/** The value the key compares, `null` when the item has none. */
function value(entry: Keyed, key: ExplorerSortKey): string | number | null {
  const { facts } = entry;
  if (key === "kind") return facts.kind;
  if (key === "owner") return facts.owner;
  if (key === "status") return facts.status;
  if (key === "created") return time(facts.createdAt);
  return time(facts.updatedAt);
}

function compareValues(a: string | number, b: string | number): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return byName(String(a), String(b));
}

/**
 * `items` in the explorer's order for `sort`. `selfId` is the signed-in person ("You" as an
 * owner). `items` come in the browser's base order (`browserItems`), whose catalog folders are in
 * the catalog's order.
 */
export function sortExplorerItems(
  items: readonly ExplorerItem[],
  sort: ExplorerSort,
  selfId: string | null,
  proposed: ReadonlySet<string> = NONE_PROPOSED,
): ExplorerItem[] {
  const sign = sort.direction === "descending" ? -1 : 1;
  const keyed: Keyed[] = items.map((item, index) => ({
    item,
    facts: itemFacts(item, selfId, proposed),
    rank:
      item.kind === "shared-folder"
        ? item.folder === null
          ? -1
          : 0
        : item.kind === "folder"
          ? item.folder.slot
            ? FOLDER_SLOTS.indexOf(item.folder.slot)
            : FOLDER_SLOTS.length
          : item.kind === "catalog-folder"
            ? index
            : 0,
  }));
  const tie = (a: Keyed, b: Keyed) =>
    byName(a.facts.name, b.facts.name) || byId(a.item.id, b.item.id);
  keyed.sort((a, b) => {
    const group = GROUP[a.item.kind] - GROUP[b.item.kind];
    if (group !== 0) return group;
    if (sort.key === "name")
      return (
        sign * (a.rank - b.rank || byName(a.facts.name, b.facts.name)) ||
        byId(a.item.id, b.item.id)
      );
    const va = value(a, sort.key);
    const vb = value(b, sort.key);
    if (va === null || vb === null)
      return va === vb ? tie(a, b) : va === null ? 1 : -1;
    return sign * compareValues(va, vb) || tie(a, b);
  });
  return keyed.map((entry) => entry.item);
}

// ── The grouping (DG-154, `explorer-sort.ts` names the choices) ──────────────────────────

/** One headed section of the browser: its heading and its items, in the sort's order. */
export interface ExplorerItemGroup {
  /** Stable within a grouping: the value the items share (`""`: none). */
  key: string;
  label: string;
  items: ExplorerItem[];
}

/** Status sections in the order a document moves through them; items with none come last. */
const STATUS_ORDER: readonly string[] = [
  EXPLORER_LABELS.draft,
  EXPLORER_LABELS.proposed,
  EXPLORER_LABELS.published,
];

/**
 * `items` (already in the sort's order) as headed sections by `group`, or `null` for no
 * grouping. Within a section the sort's order holds, folders first. Sections: by status Draft,
 * Proposed, Published; by kind Folder first, then by name; by owner "You" first, then by name. Items without the
 * value (a folder's status, an unknown owner) form the last section. Empty sections are left out.
 */
export function groupExplorerItems(
  items: readonly ExplorerItem[],
  group: ExplorerGroup,
  selfId: string | null,
  proposed: ReadonlySet<string> = NONE_PROPOSED,
): ExplorerItemGroup[] | null {
  // `none`, or a state set without one (a test, an older store): one run of items.
  if (group !== "kind" && group !== "owner" && group !== "status") return null;
  const sections = new Map<string, ExplorerItem[]>();
  for (const item of items) {
    const facts = itemFacts(item, selfId, proposed);
    const value =
      group === "kind"
        ? facts.kind
        : group === "owner"
          ? facts.owner
          : facts.status;
    const key = value ?? "";
    const section = sections.get(key);
    if (section) section.push(item);
    else sections.set(key, [item]);
  }
  const rank = (key: string): number => {
    if (key === "") return 2;
    if (group === "owner" && key === EXPLORER_LABELS.you) return 0;
    // Folders lead, as they do in every sort.
    if (group === "kind" && key === EXPLORER_LABELS.folder) return 0;
    return 1;
  };
  const statusRank = (key: string): number => {
    const at = STATUS_ORDER.indexOf(key);
    return at < 0 ? STATUS_ORDER.length : at;
  };
  return [...sections.keys()]
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (group === "status" ? statusRank(a) - statusRank(b) : 0) ||
        byName(a, b),
    )
    .map((key) => ({
      key,
      label: key === "" ? EXPLORER_LABELS.groupNone[group] : key,
      items: sections.get(key) ?? [],
    }));
}

/** Step 1's status: Published when the document carries a publication, otherwise Draft. */
export function documentStatus(
  doc: Partial<Pick<ManagedDocument, "publicationId" | "publishedAs">>,
): "draft" | "published" {
  return doc.publicationId || doc.publishedAs ? "published" : "draft";
}

/**
 * The folder the explorer shows: the remembered one while it is still readable, otherwise
 * Personal's root (a deleted folder, one moved out of reach, another account's id: no error).
 * `null` until the Personal area has loaded.
 */
export function resolveExplorerFolder(
  id: string | null,
  known: readonly ManagedFolder[],
  personalRootId: string | null,
): ManagedFolder | null {
  const found = id ? known.find((folder) => folder.id === id) : undefined;
  if (found) return found;
  return personalRootId
    ? (known.find((folder) => folder.id === personalRootId) ?? null)
    : null;
}

/**
 * DG-508: whether the folder `folderId` is in the person's Personal area (its root or below it),
 * where a shared item carries the shared mark and the restricted lock gives way to it.
 */
export function inPersonalArea(
  folderId: string | null | undefined,
  known: readonly ManagedFolder[],
  personalRootId: string | null,
): boolean {
  if (!folderId || personalRootId === null) return false;
  const folder = known.find((f) => f.id === folderId);
  return folder
    ? explorerBreadcrumb(folder, known).some((f) => f.id === personalRootId)
    : false;
}

/** The folder's path from its area root down to itself (the parents the caller can read). */
export function explorerBreadcrumb(
  folder: ManagedFolder,
  known: readonly ManagedFolder[],
): ManagedFolder[] {
  const byId = new Map(known.map((f) => [f.id, f]));
  const path: ManagedFolder[] = [folder];
  let current = folder.parentId ? byId.get(folder.parentId) : undefined;
  for (let depth = 0; current && depth < 64; depth += 1) {
    if (path.some((f) => f.id === current?.id)) break;
    path.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return path;
}

/**
 * One column of the column view (Finder's): the folder it lists, inside the Public Catalog folder
 * perhaps a catalog folder's contents, and the row selected in it.
 */
export interface ExplorerColumn {
  folder: ManagedFolder;
  /** The catalog folder whose contents the column lists (`null`: the folder's own items). */
  catalogPath: string | null;
  /** The row on the path (the next column's folder); in the last column, the selection. */
  selected: string | null;
}

/**
 * The column view's columns: one per folder of `path` (the breadcrumb, from the area root down
 * to the current folder), each listing that folder, and after the Public Catalog folder one per
 * catalog folder of `catalogTrail` (the catalog path shown, from its top down) while one is shown.
 * Each column's selected row is the next column's, so the path reads across; the last column's
 * is the explorer's selection.
 */
export function explorerColumns(
  path: readonly ManagedFolder[],
  catalogTrail: readonly string[],
  selection: string | null,
): ExplorerColumn[] {
  const columns: ExplorerColumn[] = path.map((folder, index) => ({
    folder,
    catalogPath: null,
    selected: path[index + 1]?.id ?? null,
  }));
  const current = path.at(-1);
  if (catalogTrail.length > 0 && current) {
    columns[columns.length - 1] = {
      folder: current,
      catalogPath: null,
      selected: catalogTrail[0] ?? null,
    };
    catalogTrail.forEach((catalogPath, index) =>
      columns.push({
        folder: current,
        catalogPath,
        selected: catalogTrail[index + 1] ?? null,
      }),
    );
  }
  const last = columns.at(-1);
  if (last) last.selected = selection;
  return columns;
}

/**
 * The column view's strongest row (where the keyboard is): the selection, else the current
 * folder's (or catalog folder's) row in the column before the last. `null`: nothing is chosen yet.
 */
export function columnFocusId(
  columns: readonly ExplorerColumn[],
  selection: string | null,
): string | null {
  return selection ?? columns.at(-2)?.selected ?? null;
}

/** The browser's keys live in `explorer-keys.ts`; re-exported for the callers that read them here. */
export {
  browserKeyAction,
  type BrowserKeyAction,
  type BrowserKeyContext,
} from "./explorer-keys";

/**
 * What dragging an item carries (§6.7): a folder or a document, never a catalog item. Whether
 * the person may move it is the item's menu's business (its Move entry).
 */
export function explorerDragItem(item: ExplorerItem): DragItem | null {
  if (item.kind === "folder")
    return {
      kind: "folder",
      id: item.id,
      name: item.folder.name,
      currentFolderId: item.folder.parentId,
    };
  if (item.kind === "document")
    return {
      kind: "document",
      id: item.id,
      name: item.listing.title,
      currentFolderId: item.listing.folderId,
      documentKind: item.listing.kind,
    };
  return null;
}

/**
 * The folder a drop onto `item` goes into: a folder item's own; a document or catalog item takes
 * none, nor does a project or product, whose own files are never listed (DG-315).
 */
export function explorerDropTarget(item: ExplorerItem): ManagedFolder | null {
  return item.kind === "folder" && !isProfileFolder(item.folder)
    ? item.folder
    : null;
}
