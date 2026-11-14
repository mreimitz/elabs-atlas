// One module graph for the action host tests (DG-153): the host's store, the tree's and the
// tiles' request builders, and the stores its side effects reach are the ones the tests read.
export { ManagedNavigation } from "../../../src/managed/navigation";
export {
  ManagedActionHost,
  actionDialog,
  actionHostState,
  closeActionFor,
  proposalHead,
  afterDocumentDeleted,
  closeAction,
  currentAction,
  openAction,
} from "../../../src/managed/action-host";
export {
  actionsForFolder,
  folderActionSets,
  folderRequests,
} from "../../../src/managed/folder-actions";
export {
  openTileAction,
  tileRequest,
} from "../../../src/managed/folder-tile-menu";
export {
  managedDocumentActions,
  managedDocumentStore,
} from "../../../src/managed/document-store";
export { MANAGED_FILE_LABELS } from "../../../src/managed/document-permissions";
export { PROPOSAL_LABELS } from "../../../src/managed/proposals";
export { leaveManagedDocument } from "../../../src/managed/document-leave";
export { onManagedDocumentRenamed } from "../../../src/managed/rename-effects";
export { MoveDialog } from "../../../src/managed/move-dialog";
export { NAV_LABELS } from "../../../src/managed/nav-labels";
export { NameDialog } from "../../../src/managed/name-dialog";
export {
  DELETE_DOCUMENT_LABELS,
  DeleteDocumentDialog,
  deleteManagedDocument,
} from "../../../src/managed/delete-document";
export { ManagedApiError } from "../../../src/managed/client";
export {
  configureManaged,
  managedNavActions,
  managedNavStore,
} from "../../../src/managed/store";
export { managedPath } from "../../../src/state/managed-path";
export { modeActions, modeStore } from "../../../src/shell/mode-store";
export { setManagedRoutes, toHash } from "../../../src/routes/use-hash";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { SidebarProvider, toast } from "@elabs-ai/components-ui";
export { personalRootActions } from "../../../src/managed/menu-entries";
