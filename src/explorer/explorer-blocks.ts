/**
 * DG-165 part 7 — a document's Blocks in the explorer, the twin of the Media location
 * (`explorer-media.ts`), pure so it is testable without a DOM. A Blocks location is one
 * document; its items are the document's live blocks from the one Blocks store, a block opens
 * the standalone block page. The server decides what a reader is listed; nothing here adds a
 * permission rule.
 */
import type { ManagedFolder } from "../managed/guards";
import type { BlockListing, BlockSummary } from "../managed/document-blocks";
import { BLOCK_KIND_LABELS, blockHref } from "../managed/block-page-model";
import { SIDEBAR_BLOCKS_LABELS } from "../managed/sidebar-blocks";
import type { ExplorerItem } from "./explorer-items";

/** Where the explorer shows Blocks: one document's. */
export interface BlocksLocation {
  documentId: string;
}

export const BLOCKS_EXPLORER_LABELS = {
  blocks: SIDEBAR_BLOCKS_LABELS.blocks,
  empty: SIDEBAR_BLOCKS_LABELS.empty,
  openBlocks: SIDEBAR_BLOCKS_LABELS.blocks,
  block: "Block",
  open: "Open",
  rename: "Rename…",
  delete: "Delete…",
  versionColumn: "Version",
  version: "Version",
  kind: "Kind",
  addedAt: "Added",
  changedAt: "Last changed",
  inDocument: "In the document",
  yes: "Yes",
  no: "No",
  detailEmpty: "Select a block to see its details.",
  loadFailed: "The Blocks could not be loaded.",
  versionText: (number: number) => `v${number}`,
} as const;

const byTitle = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

/** The browser's items for a document's Blocks: its live blocks by title ignoring case. */
export function blocksExplorerItems(
  documentId: string,
  listing: Pick<BlockListing, "blocks" | "canWrite">,
): ExplorerItem[] {
  return listing.blocks
    .filter((block) => !block.deleted)
    .sort((a, b) => byTitle(a.title, b.title))
    .map((block): ExplorerItem => ({
      kind: "block-item",
      id: block.id,
      documentId,
      block,
      canWrite: listing.canWrite,
    }));
}

export type BlockMenuItem = "open" | "rename" | "delete";

/**
 * What a block's menu offers: Open for everyone who lists it; Rename… and Delete… for a writer
 * (the listing's `canWrite`, a display hint: the server decides every write again).
 */
export function blockMenuItems(item: { canWrite: boolean }): BlockMenuItem[] {
  return item.canWrite ? ["open", "rename", "delete"] : ["open"];
}

/** A block's kind as a person reads it ("Chart", "Data table"). */
export function blockKindLabel(block: Pick<BlockSummary, "kind">): string {
  return BLOCK_KIND_LABELS[block.kind];
}

/** The hash that opens a block's standalone page (`#m/doc/<documentId>/block/<blockId>`). */
export function blockItemHref(item: {
  documentId: string;
  id: string;
}): string {
  return blockHref(item.documentId, item.id);
}

/** One step of a Blocks location's path in the toolbar. */
export type BlocksCrumb =
  | { kind: "library"; folder: ManagedFolder; index: number }
  | { kind: "document"; documentId: string; name: string }
  | { kind: "blocks"; name: string };

/** The path of a Blocks location: the document's library path, the document, "Blocks". */
export function blocksCrumbs(input: {
  libraryPath: readonly ManagedFolder[];
  documentId: string;
  documentTitle: string;
}): BlocksCrumb[] {
  return [
    ...input.libraryPath.map((folder, index): BlocksCrumb => ({
      kind: "library",
      folder,
      index,
    })),
    {
      kind: "document",
      documentId: input.documentId,
      name: input.documentTitle,
    },
    { kind: "blocks", name: BLOCKS_EXPLORER_LABELS.blocks },
  ];
}
