// One module graph for the managed render tests: the store the components read is the one
// the tests prepare.
export {
  ManagedNavigation,
  ManagedTrashLink,
  NAV_LABELS,
  documentMenuItems,
  folderMenuItems,
} from "../../../src/managed/navigation";
export { MOVE_LABELS } from "../../../src/managed/move-dialog";
export {
  folderImportReport,
  importYamlFilesIntoFolder,
} from "../../../src/managed/import-yaml";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export { CompareResult, diffKind } from "../../../src/managed/history-panel";
export { ManagedRoute } from "../../../src/managed/managed-route";
export { StatusBadge } from "../../../src/managed/reviews-view";
export { RailNav } from "../../../src/shell/rail-nav";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { SidebarProvider } from "@elabs-ai/components-ui";
export {
  ConflictBanner,
  SAVE_LABELS,
  SaveProblemBanner,
  InvalidSaveNote,
  SaveStatusLine,
} from "../../../src/managed/editing/save-status";
export {
  MANAGED_FILE_LABELS,
  ManagedSaveState,
  documentPermissions,
  managedFileMenuEntries,
} from "../../../src/managed/document-chrome";
export { managedDocumentActions } from "../../../src/managed/document-store";
export { managedEditing } from "../../../src/managed/editing/use-managed-editing";
