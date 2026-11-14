// One module graph for the managed-document shell tests (2026-10-06): the mode store, the text
// store, the external-document store, account storage and managed tabs share their state.
export {
  HOME_TAB,
  fileTitle,
  modeActions,
  modeStore,
  routeTabPath,
} from "../../../src/shell/mode-store";
export { diagramActions, diagramStore } from "../../../src/state/diagram-store";
export {
  externalDocument,
  forgetExternalDocument,
  registerExternalDocuments,
  updateExternalDocument,
} from "../../../src/state/external-documents";
export { managedPath } from "../../../src/state/managed-path";
export {
  clearAccountStorage,
  setStorageAccount,
} from "../../../src/managed/account-storage";
export { startManagedTabs } from "../../../src/managed/tabs-persistence";
export { configureManaged } from "../../../src/managed/store";
export { createManagedClient } from "../../../src/managed/client";
export { parseRoute, setManagedRoutes } from "../../../src/routes/use-hash";
