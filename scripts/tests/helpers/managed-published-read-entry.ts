// One module graph for the reader-open tests: the published read, the page's projection of it
// and the File menu that reads the projected permissions.
export {
  PUBLISHED_READ_LABELS,
  authorReadRefused,
  publishedDocumentView,
  readDocumentOrPublished,
} from "../../../src/managed/published-read";
export {
  documentPermissions,
  managedFileMenuEntries,
} from "../../../src/managed/document-chrome";
export {
  ManagedApiError,
  MANAGED_ERROR_MESSAGES,
  createManagedClient,
  managedErrorMessage,
} from "../../../src/managed/client";
export { configureManaged } from "../../../src/managed/store";
export { readFamily } from "../../../src/managed/tables/table-family";
export {
  parsePublicationSnapshot,
  parsePublishedDocument,
} from "../../../src/managed/guards";
