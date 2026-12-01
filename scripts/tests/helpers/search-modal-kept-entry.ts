// DG-482: one module graph for the tests of what the search modal kept from the old palette:
// the thread link, the comment row's words, the folder trail, the sidebar search's failure.
export { openCommentThread } from "../../../src/shell/search-modal/open-thread";
export {
  commentAuthorName,
  commentTitle,
  shortDate,
} from "../../../src/shell/search-modal/model";
export { folderTrail } from "../../../src/shell/palette-model";
export {
  resetHostedSearch,
  useHostedSearch,
} from "../../../src/managed/full-text-search";
export { configureManaged } from "../../../src/managed/store";
export { createElement, act } from "react";
export { createRoot } from "react-dom/client";
