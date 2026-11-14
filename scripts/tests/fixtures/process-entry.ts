// DG-94 P1 — one module graph for scripts/tests/process-dialect.test.mjs, so the test can flip
// the very `IMPLEMENTED_KINDS` array the pipeline switch reads.
export { checkText, compilesAsProcess } from "../../../src/spec/check-text";
export { checkArchYaml } from "../../../src/spec/dialect";
export {
  compileProcess,
  PROCESS_DEFINITIONS,
} from "../../../src/spec/compile/compile-process";
export * as processContract from "../../../src/spec/flow-spec/process";
export { validateFlowSpec, toReactFlow } from "../../../src/spec/flow-spec";
export {
  IMPLEMENTED_KINDS,
  NOT_FOR_KIND,
  STEP_TYPES,
} from "../../../src/spec/dialect/types";
export { catalogRefsOf, diagramRefsOf } from "../../../src/spec/dialect/ids";
export { resolveProcess } from "../../../src/spec/dialect/validate-process";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export { schemasAt } from "../../../src/editor/yaml-schema";
export { editorKind } from "../../../src/editor/editor-kind";
export { entrySnippetsFor } from "../../../src/editor/snippets";
export { bundledCatalog } from "../../../src/catalog/catalog-bundle";
export { regionOwnedKeyIssues } from "../../../src/spec/dialect/normalize-marketecture";
export { REGION_TYPE_KEYS } from "../../../src/spec/dialect/types";
export { suggestedValues } from "../../../src/editor/yaml-schema";
