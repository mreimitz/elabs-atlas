// One module graph for DG-147's section link tests: the hosted reader, the real managed client
// (over a scripted fetch), the card body it is drawn in and the card's read model.
export {
  DOCUMENT_SECTION_LABELS,
  DocumentSectionBody,
  DocumentSectionLink,
  cutDocumentSection,
  documentSectionHref,
  loadDocumentSection,
} from "../../../src/managed/document-section-link";
export { createManagedClient } from "../../../src/managed/client";
export { INTERNAL_LABELS } from "../../../src/managed/figures/internal-mark";
export { DetailsCardBody } from "../../../src/interaction/details-card-body";
export { resolveNodeDetails } from "../../../src/interaction/node-details";
export { docsSectionLink } from "../../../src/spec/dialect/docs-link";
export { parseRoute, setManagedRoutes } from "../../../src/routes/use-hash";
