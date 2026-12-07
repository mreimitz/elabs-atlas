// DG-534: the whiteboard page's body, its save banners and the browser's one editing session from
// one module graph, so a test drives the same stores the components read.
export { ManagedWhiteboard } from "../../../src/whiteboard/editor/managed-whiteboard";
export {
  ConflictBanner,
  SAVE_LABELS,
  SaveProblemBanner,
  WHITEBOARD_SAVE_LABELS,
} from "../../../src/managed/editing/save-status";
export {
  WHITEBOARD_EDITING_LABELS,
  managedPath,
} from "../../../src/managed/editing/managed-editing";
export {
  keepForSignIn,
  managedEditing,
  markdownTextStore,
} from "../../../src/managed/editing/use-managed-editing";
export { withOwnSaves } from "../../../src/managed/remembered-documents";
export { configureManaged } from "../../../src/managed/store";
export { createManagedClient } from "../../../src/managed/client";
export { setStorageAccount } from "../../../src/managed/account-storage";
export { EDITOR_LABELS } from "../../../src/whiteboard/editor/editor-labels";
