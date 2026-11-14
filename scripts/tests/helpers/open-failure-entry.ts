// One module graph for DG-285's A17 test: the open-failure classifier and panel, the error
// type the client throws and the per-kind document labels.
export {
  OpenFailurePanel,
  openFailureOf,
} from "../../../src/managed/open-failure";
export { ManagedApiError } from "../../../src/managed/client";
export {
  DOCUMENT_LABELS,
  documentLabels,
} from "../../../src/managed/document-labels";
export { createElement } from "react";
export { renderToStaticMarkup } from "react-dom/server";
