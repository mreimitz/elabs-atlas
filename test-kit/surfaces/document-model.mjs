// Node façade `document-model`: document body parsing, directive specs and
// inspection, as a pack's checks call them. Re-exports only.
export {
  directiveSpecOf,
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
export { inspectDocument } from "../../server/managed/document-inspection.mjs";
