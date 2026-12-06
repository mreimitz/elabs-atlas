// DG-568: one module graph for the text-track tests, so the Web block context the column grid
// reads is the same instance the Web layout extension provides.
export { DocumentationMarkdown } from "../../../src/documentation/documentation-markdown";
export { bodyExtensionsOf } from "../../../src/managed/use-document-references";
export { webLayoutExtension } from "../../../src/managed/document-web/web-layout-extension";
export { WebBlockContext } from "../../../src/managed/document-web/web-block-context";
export {
  ColumnsGrid,
  columnsStack,
  gridParts,
  READABLE_COLUMN,
} from "../../../src/managed/figures/structure-block";
export {
  ROLE_TRACKS,
  PRINT_FORMS,
} from "../../../src/managed/document-web/role-tracks";
export {
  layoutWebBody,
  printFormOf,
} from "../../../src/managed/document-web/web-layout";
export { readWebBody } from "../../../src/managed/document-web/web-blocks";
