// One module graph for the workspace dialog tests (DG-188): the dialogs and the managed store
// they read their client from.
export {
  NameDialog,
  NAME_DIALOG_LABELS,
} from "../../../src/managed/name-dialog";
export { DeleteDocumentDialog } from "../../../src/managed/delete-document";
export { DeleteFolderDialog } from "../../../src/managed/delete-folder";
export { ManagedApiError } from "../../../src/managed/client";
export { configureManaged } from "../../../src/managed/store";
