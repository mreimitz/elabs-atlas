// DG-339 (C2 carry-over): one module graph for the inline re-read hook and the tab's stream
// (`managed-document-changes.test.mjs`).
export { useDocumentChanges } from "../../../src/managed/document-changes";
export { tabChangeStream } from "../../../src/managed/tab-change-stream";
export { configureManaged } from "../../../src/managed/store";
