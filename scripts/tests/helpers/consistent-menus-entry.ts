// One module graph for the DG-315 menu tests: the listed document's items (tree, explorer, Home
// cards, detail card), their entries and words, and the File menu's entries.
export {
  documentSurfaceEntries,
  itemSurfaceOf,
} from "../../../src/managed/menu-entries";
export {
  documentMenuItems,
  folderMenuItems,
  listedDocumentItems,
} from "../../../src/managed/navigation";
export { publishesInPlace } from "../../../src/managed/document-permissions";
export {
  accessWalk,
  audienceState,
  documentReadByOthers,
  grantsReachOthers,
  loadDocumentGrants,
  noteDocumentGrants,
  readByOthers,
  resetAudience,
} from "../../../src/managed/folder-audience";
export { ManagedApiError } from "../../../src/managed/client";
export { offeredOnProfileFolder } from "../../../src/managed/profile/profile-folder";
export {
  actionsForFolder,
  folderActionSets,
} from "../../../src/managed/folder-actions";
export {
  documentMenu,
  explorerMenuItems,
} from "../../../src/explorer/item-context-menu";
export {
  documentPermissions,
  managedFileMenuEntries,
} from "../../../src/managed/document-chrome";
export {
  approvesOwnProposal,
  withProposeLabel,
} from "../../../src/managed/self-approval";
export { COPY_LABELS, copyMenuLabel } from "../../../src/managed/copy-document";
export {
  inPersonalFolder,
  readerSuggests,
} from "../../../src/managed/library-collections";
export { PUBLISH_COPY } from "../../../src/shell/copy";
