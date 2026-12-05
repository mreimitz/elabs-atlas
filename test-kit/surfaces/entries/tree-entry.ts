// DG-96 P1 — one module graph for scripts/tests/tree-dialect.test.mjs, so the test can flip the
// very `IMPLEMENTED_KINDS` array the pipeline switch reads.
export { checkText, compilesAsTree } from "../../../src/spec/check-text";
export { checkArchYaml } from "../../../src/spec/dialect";
export {
  compileTree,
  TREE_DEFINITIONS,
} from "../../../src/spec/compile/compile-tree";
export * as treeContract from "../../../src/spec/flow-spec/tree";
export { validateFlowSpec, toReactFlow } from "../../../src/spec/flow-spec";
export {
  DIAGRAM_KINDS,
  IMPLEMENTED_KINDS,
  MAX_TREE_DEPTH,
  NOT_FOR_KIND,
  OWN_KEYS,
  TREE_VARIANTS,
} from "../../../src/spec/dialect/types";
export { endpointMetadata } from "../../../src/editor/endpoint-metadata";
export {
  buildArchSchema,
  marketectureSchemas,
  processSchemas,
  sequenceSchemas,
  treeSchemas,
} from "../../../src/spec/dialect/schema";
export { catalogLookupOf } from "../../../src/spec/dialect/catalog-refs";
export { catalogRefsOf, diagramRefsOf } from "../../../src/spec/dialect/ids";
export { resolveTree } from "../../../src/spec/dialect/validate-tree";
export {
  parseArchYaml,
  parseYamlSource,
} from "../../../src/spec/dialect/parse";
export { Alias, visit } from "yaml";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export { schemasAt, kindRootSchema } from "../../../src/editor/yaml-schema";
export { editorKind } from "../../../src/editor/editor-kind";
export { entrySnippetsFor } from "../../../src/editor/snippets";
export { bundledCatalog } from "../../../src/catalog/catalog-bundle";
