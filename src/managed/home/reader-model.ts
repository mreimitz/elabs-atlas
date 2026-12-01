/**
 * DG-492: the pure parts of the reader's Home page. A Continue reading row (what it shows and
 * its one state at the end) and the Products tiles (the top products and their direct
 * sub-products in tree order, the order the sidebar shows, the first five only; lead ruling
 * 2026-12-01). No React, no request.
 */
import type { RecentWorkItem } from "../guards";
import type { ProductTreeNode } from "../product/product-guards";
import { whenLabel } from "./model";

/** The words of the reader's slots, in one place (`conventions/i18n-strings`). */
export const READER_LABELS = {
  continueTitle: "Continue reading",
  continueDescription:
    "What you opened last, and what changed since you read it.",
  allRecent: "All recent",
  updatedSinceRead: "Updated since you read it",
  read: (when: string) => `Read ${when}`,
  you: "You",
  productsTitle: "Products",
  allProducts: "All products",
  productPlace: "Product",
  inProduct: (parent: string) => `In ${parent}`,
} as const;

/** Rows Continue reading shows; "All recent" leads to the rest. */
export const CONTINUE_READING_ROWS = 4;

/** The rows to draw: the recent read's first four, in its order. */
export function continueReadingRows<T>(
  items: readonly T[],
  max: number = CONTINUE_READING_ROWS,
): T[] {
  return items.slice(0, max);
}

/** Products the row shows; "All products" leads to the rest. */
export const PRODUCT_TILES = 5;

export interface ContinueReadingRow {
  documentId: string;
  kind: RecentWorkItem["kind"];
  title: string;
  /** The owner's name, "You" on the person's own work. */
  owner: string;
  /** The state at the end of the row. */
  state: string;
  /** `true` when the state is "Updated since you read it" (drawn in the accent). */
  changed: boolean;
}

/** "Updated since you read it" when the document changed since the read, else "Read Nov 21". */
export function continueReadingRow(
  item: RecentWorkItem,
  now: Date | number,
): ContinueReadingRow {
  return {
    documentId: item.documentId,
    kind: item.kind,
    title: item.title,
    owner: item.owner?.displayName ?? READER_LABELS.you,
    state: item.changedSinceVisit
      ? READER_LABELS.updatedSinceRead
      : READER_LABELS.read(whenLabel(item.at, now).replace(/^on /, "")),
    changed: item.changedSinceVisit,
  };
}

export interface ProductTile {
  documentId: string;
  name: string;
  /** "Product", or "In Cloud platform" for a direct sub-product. */
  place: string;
}

/**
 * The tiles: each top product, then its direct sub-products, in tree order; a group holds
 * products and adds no tile of its own. At most `max`. An empty tree gives none.
 */
export function productTiles(
  tree: readonly ProductTreeNode[],
  max: number = PRODUCT_TILES,
): ProductTile[] {
  const tiles: ProductTile[] = [];
  const visit = (nodes: readonly ProductTreeNode[]): void => {
    for (const node of nodes) {
      if (tiles.length >= max) return;
      if ("group" in node) {
        visit(node.children);
        continue;
      }
      tiles.push({
        documentId: node.documentId,
        name: node.name,
        place: READER_LABELS.productPlace,
      });
      for (const child of node.children) {
        if (tiles.length >= max) return;
        tiles.push({
          documentId: child.documentId,
          name: child.name,
          place: READER_LABELS.inProduct(node.name),
        });
      }
    }
  };
  visit(tree);
  return tiles;
}
