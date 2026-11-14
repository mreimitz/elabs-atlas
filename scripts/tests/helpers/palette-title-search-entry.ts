// One module graph for DG-284's title-only search test (owner decision Q7): the hooks, the
// palette's document list, the comment row, and the client seam they read.
export {
  mergeTitleHits,
  resetHostedSearch,
  searchHosted,
  searchHostedTitles,
  shareSearch,
  shareTitleSearch,
  useHostedSearch,
  useHostedTitleSearch,
  SEARCH_MAX_PAGES,
  TITLE_MAX_PAGES,
} from "../../../src/managed/full-text-search";
export { useHostedPaletteDocuments } from "../../../src/managed/document-index";
export { configureManaged } from "../../../src/managed/store";
export { commentEntry } from "../../../src/shell/command-palette";
export { createElement, act } from "react";
export { createRoot } from "react-dom/client";
