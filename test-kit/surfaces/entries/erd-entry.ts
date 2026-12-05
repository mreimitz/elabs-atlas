// DG-95 E1 — one module graph for scripts/tests/erd-dialect.test.mjs, so the test can flip the
// very `IMPLEMENTED_KINDS` array the pipeline switch reads.
export { checkText, compilesAsErd } from "../../../src/spec/check-text";
export { checkArchYaml } from "../../../src/spec/dialect";
export {
  compileErd,
  ERD_DEFINITIONS,
} from "../../../src/spec/compile/compile-erd";
export * as erdContract from "../../../src/spec/flow-spec/erd";
export { validateFlowSpec } from "../../../src/spec/flow-spec";
export {
  DIAGRAM_KINDS,
  ERD_CARDINALITY_PAIRS,
  IMPLEMENTED_KINDS,
  NOT_FOR_KIND,
  OWN_KEYS,
} from "../../../src/spec/dialect/types";
export { resolveErd } from "../../../src/spec/dialect/validate-erd";
export { slugBase } from "../../../src/spec/dialect/kind-shared";
export { buildArchSchema, erdSchemas } from "../../../src/spec/dialect/schema";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export { schemasAt } from "../../../src/editor/yaml-schema";
export { entrySnippetsFor } from "../../../src/editor/snippets";
// The ERD layout family, for the 20-table check (merged by DG-95 E2).
export {
  checkErdGeometry,
  layoutErd,
} from "../../../src/layout/families/erd-layered";
// Refine 1: the editor's end-point suggestions and the YAML context reader.
export { endpointMetadata } from "../../../src/editor/endpoint-metadata";
export { yamlContext } from "../../../src/editor/yaml-context";
