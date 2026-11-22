/**
 * DG-165 part 7: the browser's listing of a document's Blocks (the twin of
 * `useMediaBrowserListing`), read from the one Blocks store the sidebar, the insert dialog and
 * the block page share.
 */
import { useEffect, useMemo } from "react";
import { blocksActions, useDocumentBlocks } from "../managed/blocks-store";
import type { BrowserListing } from "./explorer-catalog";
import { BLOCKS_EXPLORER_LABELS, blocksExplorerItems } from "./explorer-blocks";
import type { BlocksLocation } from "./explorer-blocks";
import { sortExplorerItems } from "./explorer-items";
import { useExplorer } from "./explorer-store";

export function useBlocksBrowserListing(
  blocks: BlocksLocation | null,
): BrowserListing & { name: string } {
  const documentId = blocks?.documentId ?? "";
  const state = useDocumentBlocks(documentId);
  useEffect(() => {
    if (documentId) void blocksActions.load(documentId);
  }, [documentId]);
  const { listing } = state;
  const sort = useExplorer((s) => s.sort);
  const items = useMemo(
    () =>
      blocks && listing
        ? sortExplorerItems(
            blocksExplorerItems(blocks.documentId, listing),
            sort,
            null,
          )
        : [],
    [blocks, listing, sort],
  );
  return {
    items,
    name: BLOCKS_EXPLORER_LABELS.blocks,
    catalogFolder: null,
    catalogTrail: [],
    loading: listing === null && state.status !== "error",
    failed: state.status === "error",
    error: state.error,
    retry: true,
    more: false,
  };
}
