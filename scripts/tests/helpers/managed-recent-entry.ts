// One module graph for the server-kept recent list tests (DG-487): the guard, the client call,
// the store and the effects that must invalidate it are the ones the tests prepare.
export * from "../../../src/managed/recent-store";
export {
  parseRecentWorkItem,
  parseRecentWork,
} from "../../../src/managed/guards";
export {
  createManagedClient,
  ManagedApiError,
} from "../../../src/managed/client";
export { configureManaged } from "../../../src/managed/store";
export { applyManagedDocumentRename } from "../../../src/managed/rename-effects";
export { deleteManagedDocument } from "../../../src/managed/delete-document";
export { createReaderVisits } from "../../../src/managed/reader-marks-view";
export { setStorageAccount } from "../../../src/managed/account-storage";
