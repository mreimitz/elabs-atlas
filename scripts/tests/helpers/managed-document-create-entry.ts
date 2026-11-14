// One module graph for the DG-136 step 7 tests: the Document step of the hosted Create dialog,
// and the history preview and compare of a document revision.
export {
  DOCUMENT_REFUSED_SLOTS,
  documentCreateBody,
  documentFolderAllowed,
  documentFolderTree,
  managedCreateTarget,
} from "../../../src/managed/create-target";
export {
  isMarkdownDiff,
  markdownBody,
  newDocumentSource,
} from "../../../src/managed/markdown-source";
export {
  PREVIEW_LABELS,
  RevisionPreview,
} from "../../../src/managed/revision-preview";
export {
  CompareResult,
  HISTORY_LABELS,
} from "../../../src/managed/history-panel";
export { managedNavStore, configureManaged } from "../../../src/managed/store";
export { createManagedClient } from "../../../src/managed/client";
export { textFor } from "../../../src/home/starters";
export { localCreateTarget } from "../../../src/home/create-dialog";
export { modeStore } from "../../../src/shell/mode-store";
export { setManagedRoutes } from "../../../src/routes/use-hash";
