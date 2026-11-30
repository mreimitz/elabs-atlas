// DG-328 E1: one module graph for the retired artwork flags' unit tests
// (`retired-artwork-flags.test.mjs`). Only modules that exist before DG-328 E1, so the test file
// loads with the change reverted and each test fails on its own assertion.
export { designOverrides } from "../../../src/catalog/design-overrides";
export { designPieces } from "../../../src/catalog/design-catalog";
export { setCatalogSession } from "../../../src/catalog/catalog-source";
export {
  documentProblems,
  serverIssues,
} from "../../../src/managed/markdown-document-workspace";
export { savedDecorationDiagnostics } from "../../../src/managed/document-front-matter";
