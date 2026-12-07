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
// DG-536: the guards that ask about unsaved changes, for images still on their way.
export { managedEditsUnsaved } from "../../../src/managed/editing/use-managed-editing";
export {
  documentOpenIntent,
  modeActions,
  modeStore,
  openDoc,
} from "../../../src/shell/mode-store";
export { onShellKeyDown } from "../../../src/shell/keymap";
export { LeaveDialog } from "../../../src/managed/leave-dialog";
export { documentLabels } from "../../../src/managed/document-labels";
export { DocTabs } from "../../../src/shell/doc-tabs";
export { appThemes, LIGHT_THEME } from "../../../src/themes/app-theme";
export { SidebarProvider } from "@elabs-ai/components-ui";
export { setManagedRoutes } from "../../../src/routes/use-hash";
