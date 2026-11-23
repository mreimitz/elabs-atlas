/**
 * DG-153 — the explorer's sort (owner 2026-10-17: "there is no sort option at all"): one order
 * for the grid, the list and every column of the column view, chosen by the list's headers or
 * the toolbar's Sort menu (the same state). Pure, so it is testable without a DOM.
 *
 * - Folders stay before documents (Finder's "folders on top"); in the Public Catalog folder its
 *   catalog vendors come first, as they always have. Each group is sorted by the key.
 * - Names compare as Home's do (`localeCompare`, numeric, case- and accent-blind). By Name the
 *   area's fixed folders lead in their fixed order and the vendors in the catalog's, so the
 *   default (Name, ascending) is the order the explorer has always shown; descending reverses it.
 * - A missing value (a time or owner an older server does not send, a catalog item's) sorts last
 *   in both directions. Ties break on the name, then the id, so the order is stable.
 *
 * Home's `BrowserSort` names its keys `name` and `modified`; the explorer uses the same words for
 * those two and adds its own. Home's sort is a one-line title/mtime compare inside its browse
 * model, so there is no helper to share beyond the vocabulary. The comparison itself is
 * `sortExplorerItems` (`explorer-items.ts`); this file has no runtime imports, so the explorer's
 * store (which the shell's keymap reads) stays light.
 */
import type { BrowserSort } from "../home/browser-state";

export type ExplorerSortKey =
  | Extract<BrowserSort, "name" | "modified">
  | "kind"
  | "owner"
  | "created"
  | "status";
/** The values `aria-sort` takes for a sorted column. */
export type ExplorerSortDirection = "ascending" | "descending";

export interface ExplorerSort {
  key: ExplorerSortKey;
  direction: ExplorerSortDirection;
}

/** The menu's and the list's order of the keys (the list's column order). */
export const EXPLORER_SORT_KEYS: readonly ExplorerSortKey[] = [
  "name",
  "kind",
  "owner",
  "created",
  "modified",
  "status",
];

export const DEFAULT_EXPLORER_SORT: ExplorerSort = {
  key: "name",
  direction: "ascending",
};

export const isExplorerSortKey = (value: unknown): value is ExplorerSortKey =>
  EXPLORER_SORT_KEYS.includes(value as ExplorerSortKey);

export const isExplorerSortDirection = (
  value: unknown,
): value is ExplorerSortDirection =>
  value === "ascending" || value === "descending";

/** A stored sort, exactly as written (anything else falls back to the default). */
export function isExplorerSort(value: unknown): value is ExplorerSort {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return false;
  const record = value as Record<string, unknown>;
  return (
    Object.keys(record).length === 2 &&
    isExplorerSortKey(record.key) &&
    isExplorerSortDirection(record.direction)
  );
}

/** A header click: the sorted column flips its direction; another column sorts ascending. */
export function headerSort(
  current: ExplorerSort,
  key: ExplorerSortKey,
): ExplorerSort {
  if (current.key !== key) return { key, direction: "ascending" };
  return {
    key,
    direction: current.direction === "ascending" ? "descending" : "ascending",
  };
}

/** A column header's `aria-sort`. */
export function ariaSort(
  sort: ExplorerSort,
  key: ExplorerSortKey,
): ExplorerSortDirection | "none" {
  return sort.key === key ? sort.direction : "none";
}

/**
 * DG-154 — the explorer's grouping (concept RS-11 §7, criterion 13): none, or headed sections by
 * kind, owner or status (Draft, Proposed, Published), in the grid, the list and each column. It
 * sits beside the sort in the toolbar's Sort menu and is kept per account, as the sort is.
 */
export type ExplorerGroup = "none" | "kind" | "owner" | "status";

/** The menu's order of the groupings. */
export const EXPLORER_GROUPS: readonly ExplorerGroup[] = [
  "none",
  "kind",
  "owner",
  "status",
];

export const DEFAULT_EXPLORER_GROUP: ExplorerGroup = "none";

export const isExplorerGroup = (value: unknown): value is ExplorerGroup =>
  EXPLORER_GROUPS.includes(value as ExplorerGroup);
