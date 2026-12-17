// DG-547: one module graph for the document pages' theme package tests
// (`document-package-design.test.mjs`).
export { loadPrintDesign } from "../../../src/managed/document-export/load-print-design";
export {
  loadDocumentCoverMark,
  loadDocumentDesign,
  loadPublishedDocumentDesign,
} from "../../../src/managed/document-export/designs/zones";
export { loadDocumentDesignArt } from "../../../src/managed/retired-artwork";
export { ManagedApiError } from "../../../src/managed/client";
