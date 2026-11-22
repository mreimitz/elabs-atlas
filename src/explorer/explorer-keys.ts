/**
 * DG-153 — the explorer browser's keys (concept RS-11 §6.9), pure so they are testable without
 * a DOM. `explorerKey` maps a key to what it asks for; `browserKeyAction` resolves that against
 * the listing (which item, which parent folder). The browser's one key handler uses both; there
 * is no second key map.
 *
 * - Arrows move in two dimensions in the grid and by one in the list, where Left and Right are
 *   not the browser's. In the grid, Up and Down go to the card drawn above or below
 *   (`gridNeighbour`: the Folders and Files groups each start a row); `explorerKey`'s column
 *   count is used when focus is on the browser itself. A vertical move with no item there keeps
 *   focus where it is, except a move down from a row above a partial last row, which lands on the
 *   last item. Left and Right stop at the ends; Home and End go to the first and last item.
 * - Enter opens, F2 renames, Delete moves to Trash (each through the item's own menu entry, so
 *   its dialog asks first), Backspace goes to the parent folder and Escape clears the selection.
 *   Backspace and Escape work in every state, an empty, loading or failed folder included.
 * - Escape clears the selection here; with nothing selected the explorer's modal frame takes it
 *   and closes the explorer (`explorer-modal.ts`).
 */
import type { ManagedFolder } from "../managed/guards";
import { isProjectFolder } from "../managed/profile/profile-folder";
import type { ExplorerItem } from "./explorer-items";
import { EXPLORER_LABELS } from "./explorer-labels";

export type ExplorerKeyResult =
  | { move: number }
  | { open: true }
  | { parent: true }
  | { rename: true }
  | { trash: true }
  | { clear: true }
  | null;

export interface ExplorerKeyOptions {
  layout: "grid" | "list";
  /** Items per row in the grid, as drawn (ignored in the list). */
  columns: number;
  /** The focused item's index; -1 when focus is elsewhere in the browser. */
  index: number;
  /** How many items are listed. */
  count: number;
  shift: boolean;
}

export function explorerKey(
  key: string,
  { layout, columns, index, count, shift }: ExplorerKeyOptions,
): ExplorerKeyResult {
  if (key === "Backspace") return { parent: true };
  // Shift belongs to other gestures (Shift+Tab, Shift+F10, a later range selection).
  if (shift) return null;
  if (key === "Escape") return { clear: true };
  if (count <= 0) return null;
  const grid = layout === "grid";
  const step = grid ? Math.max(1, Math.floor(columns)) : 1;
  const last = count - 1;
  if (index < 0 || index > last) {
    // Focus is on the browser itself: the first move lands on an item.
    switch (key) {
      case "ArrowDown":
      case "ArrowUp":
      case "Home":
        return { move: 0 };
      case "ArrowLeft":
      case "ArrowRight":
        return grid ? { move: 0 } : null;
      case "End":
        return { move: last };
      default:
        return null;
    }
  }
  switch (key) {
    case "ArrowDown": {
      const to = index + step;
      if (to <= last) return { move: to };
      // Nothing straight below: from a row above a partial last row, the last item.
      return Math.floor(index / step) < Math.floor(last / step)
        ? { move: last }
        : null;
    }
    case "ArrowUp":
      return index - step >= 0 ? { move: index - step } : null;
    case "ArrowRight":
      return grid ? { move: Math.min(last, index + 1) } : null;
    case "ArrowLeft":
      return grid ? { move: Math.max(0, index - 1) } : null;
    case "Home":
      return { move: 0 };
    case "End":
      return { move: last };
    case "Enter":
      return { open: true };
    case "F2":
      return { rename: true };
    case "Delete":
      return { trash: true };
    default:
      return null;
  }
}

/** What a key press in the browser does; `null`: the key is not the browser's. */
export type BrowserKeyAction =
  | { kind: "move"; index: number }
  | { kind: "open"; item: ExplorerItem }
  | { kind: "rename"; item: ExplorerItem }
  | { kind: "trash"; item: ExplorerItem }
  | { kind: "parent"; parent: ManagedFolder }
  /** Backspace in a Media folder: its parent Media folder (`null`: the Media top level). */
  | { kind: "media-parent"; parentId: string | null; from: string }
  /** Backspace at the Media top level: back to the document in its library folder. */
  | { kind: "leave-media" }
  /** DG-165: Backspace in a document's Blocks: back to the document in its library folder. */
  | { kind: "leave-blocks" }
  /** DG-300: Backspace in a Shared with me folder: up a level (`null`: the top), `from` selected. */
  | { kind: "shared-parent"; parentId: string | null; from: string }
  /**
   * Backspace inside a catalog folder: up to its parent catalog folder (`null`: the Public Catalog
   * folder's own listing), `from` selected there.
   */
  | { kind: "catalog-parent"; parent: string | null; from: string }
  | { kind: "clear" };

export interface BrowserKeyContext {
  items: readonly ExplorerItem[];
  /** The focused item's index; -1 when focus is elsewhere in the browser. */
  index: number;
  /** Focus is on a button or link of its own (New, Retry, Load more): it keeps its keys. */
  fromControl: boolean;
  layout: "grid" | "list";
  /** Items per row in the grid, as drawn. */
  columns: () => number;
  folder: ManagedFolder;
  known: readonly ManagedFolder[];
  /** The catalog folder shown inside the Public Catalog folder and its parent, if one is shown. */
  catalog?: { path: string; parent: string | null } | null;
  /**
   * A document's Media is shown (DG-157): the Media folder shown (`null`: the top level) and its
   * parent. The same keys apply; Backspace goes up the Media folders, then back to the document.
   */
  media?: { folderId: string | null; parentId: string | null };
  /** DG-165: a document's Blocks are shown; Backspace leaves them for the document. */
  blocks?: boolean;
  /**
   * DG-300: the person's Shared with me is shown: the level (`folderId` null: the top, which has
   * no level above) and the one above it. Backspace goes up a level.
   */
  shared?: { folderId: string | null; parent: string | null };
}

export function browserKeyAction(
  event: {
    key: string;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
  },
  context: BrowserKeyContext,
): BrowserKeyAction | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  const { items, index, layout, folder, known } = context;
  const folderKey =
    event.key === "Backspace" || (event.key === "Escape" && !event.shiftKey);
  if (!folderKey && (items.length === 0 || context.fromControl)) return null;
  const result = explorerKey(event.key, {
    layout,
    columns:
      layout === "grid" && /^Arrow(Up|Down)$/.test(event.key)
        ? context.columns()
        : 1,
    index,
    count: items.length,
    shift: event.shiftKey,
  });
  if (!result) return null;
  if ("move" in result) return { kind: "move", index: result.move };
  if ("clear" in result) return { kind: "clear" };
  if ("parent" in result) {
    if (context.blocks) return { kind: "leave-blocks" };
    if (context.media)
      return context.media.folderId === null
        ? { kind: "leave-media" }
        : {
            kind: "media-parent",
            parentId: context.media.parentId,
            from: context.media.folderId,
          };
    if (context.shared)
      return context.shared.folderId === null
        ? null
        : {
            kind: "shared-parent",
            parentId: context.shared.parent,
            from: context.shared.folderId,
          };
    if (context.catalog)
      return {
        kind: "catalog-parent",
        parent: context.catalog.parent,
        from: context.catalog.path,
      };
    const parent = folder.parentId
      ? known.find((f) => f.id === folder.parentId)
      : undefined;
    return parent ? { kind: "parent", parent } : null;
  }
  const item = items[index];
  if (!item) return null;
  if ("open" in result) return { kind: "open", item };
  if ("rename" in result) return { kind: "rename", item };
  return { kind: "trash", item };
}

/**
 * The item that keeps the browser's one tab stop (m5): the selected item, else the item focused
 * last, else the first; each only while it is listed.
 */
export function rovingTabStop(
  items: readonly ExplorerItem[],
  selection: string | null,
  lastFocused: string | null,
): string | null {
  const listed = (id: string | null): id is string =>
    id !== null && items.some((item) => item.id === id);
  if (listed(selection)) return selection;
  if (listed(lastFocused)) return lastFocused;
  return items[0]?.id ?? null;
}

/**
 * An item that opens a column of its own in the column view: a folder or a catalog folder. A
 * project, or a product without sub-products, is one item (DG-315): it opens its page, never a
 * column. A product with sub-products opens a column listing only them.
 */
export const opensColumn = (item: ExplorerItem): boolean =>
  (item.kind === "folder" && !item.oneItem && !isProjectFolder(item.folder)) ||
  item.kind === "catalog-folder";

/**
 * What a key press on a row of the column view asks for (Finder's keys); `null`: not the
 * column's (Backspace and Escape are the browser's, as in the other views).
 *
 * - Up and Down move within the column, Home and End to its first and last row.
 * - Right goes into the row's folder (its column's first row), Left back to the parent column.
 * - Enter on a folder goes into it as Right does; on a document or catalog entry it opens it.
 * - F2 renames, Delete moves to Trash, through the item's own menu entries.
 */
export type ColumnKeyAction =
  | { kind: "move"; index: number }
  | { kind: "into"; item: ExplorerItem }
  | { kind: "out" }
  | { kind: "open"; item: ExplorerItem }
  | { kind: "rename"; item: ExplorerItem }
  | { kind: "trash"; item: ExplorerItem };

export function columnKeyAction(
  event: {
    key: string;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
  },
  {
    items,
    index,
    column,
  }: {
    /** The focused row's column's items. */
    items: readonly ExplorerItem[];
    /** The focused row's index in them. */
    index: number;
    /** The column's place, 0 for the area root's. */
    column: number;
  },
): ColumnKeyAction | null {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return null;
  const item = items[index];
  if (event.key === "ArrowRight")
    return item && opensColumn(item) ? { kind: "into", item } : null;
  if (event.key === "ArrowLeft") return column > 0 ? { kind: "out" } : null;
  const result = explorerKey(event.key, {
    layout: "list",
    columns: 1,
    index,
    count: items.length,
    shift: false,
  });
  if (!result) return null;
  if ("move" in result) return { kind: "move", index: result.move };
  if (!item) return null;
  if ("open" in result)
    return opensColumn(item) ? { kind: "into", item } : { kind: "open", item };
  if ("rename" in result) return { kind: "rename", item };
  if ("trash" in result) return { kind: "trash", item };
  return null;
}

/** A grid group (owner 2026-10-22): a folder's folders, then its files, each a row of cards. */
export interface GridGroup {
  key: "folders" | "files";
  /** Named only when the folder holds both. */
  label: string | null;
  items: ExplorerItem[];
}

const CONTAINER_KINDS = new Set<ExplorerItem["kind"]>([
  "folder",
  "catalog-folder",
  "media-folder",
]);

/**
 * The grid's groups, in the listing's order: folders (library, catalog vendor or Media folders),
 * then everything else. The sort keeps folders first (`explorer-sort.ts`), so the order of
 * `items` is the order drawn and the keys' indexes stay the listing's.
 */
export function gridGroups(items: readonly ExplorerItem[]): GridGroup[] {
  const folders = items.filter((item) => CONTAINER_KINDS.has(item.kind));
  const files = items.filter((item) => !CONTAINER_KINDS.has(item.kind));
  const both = folders.length > 0 && files.length > 0;
  const groups: GridGroup[] = [];
  if (folders.length > 0)
    groups.push({
      key: "folders",
      label: both ? EXPLORER_LABELS.groupFolders : null,
      items: folders,
    });
  if (files.length > 0)
    groups.push({
      key: "files",
      label: both ? EXPLORER_LABELS.groupFiles : null,
      items: files,
    });
  return groups;
}

/** Where a card is drawn: its top and left edges and width. */
export interface CellBox {
  top: number;
  left: number;
  width: number;
}

/**
 * The card above or below card `index` as drawn: in the nearest row up or down, the one whose
 * centre is closest to this card's, so a move down onto a shorter row lands on its last card.
 * `null`: there is no row that way, and focus stays.
 */
export function gridNeighbour(
  boxes: readonly CellBox[],
  index: number,
  direction: "up" | "down",
): number | null {
  const from = boxes[index];
  if (!from) return null;
  // Cards of one row share their top; a pixel of rounding is the same row.
  const same = (a: number, b: number) => Math.abs(a - b) < 2;
  let rowTop: number | null = null;
  for (const box of boxes) {
    if (same(box.top, from.top)) continue;
    const ahead =
      direction === "down" ? box.top > from.top : box.top < from.top;
    if (!ahead) continue;
    if (
      rowTop === null ||
      (direction === "down" ? box.top < rowTop : box.top > rowTop)
    )
      rowTop = box.top;
  }
  if (rowTop === null) return null;
  const centre = from.left + from.width / 2;
  let best: number | null = null;
  let distance = Infinity;
  boxes.forEach((box, at) => {
    if (rowTop === null || !same(box.top, rowTop)) return;
    const d = Math.abs(box.left + box.width / 2 - centre);
    if (d < distance) {
      distance = d;
      best = at;
    }
  });
  return best;
}
