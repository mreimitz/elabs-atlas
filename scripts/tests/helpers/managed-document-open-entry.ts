// One module graph for the document-open tests: the page's reads and the references loader that
// takes their prefetched answer share one prefetch.
export { openManagedDocument } from "../../../src/managed/document-open";
export {
  REFERENCES_PREFETCH_LIMIT,
  documentReferencesKey,
  loadReferences,
  prefetchDocumentReferences,
} from "../../../src/managed/use-document-references";
export { ManagedApiError } from "../../../src/managed/client";
