// DG-98 — one module graph for scripts/tests/bounded-yaml.test.mjs: the YAML reader and every
// caller the test drives (the compile, the published viewer, the editor's endpoint list). The hosted
// engine behind MCP is loaded by the test itself: server code is outside this typecheck.
export {
  MAX_ALIAS_DEPTH,
  MAX_ALIAS_VALUES,
  parseArchYaml,
  parseYamlSource,
} from "../../../src/spec/dialect/parse";
export { checkText } from "../../../src/spec/check-text";
export { compileText } from "../../../src/state/compile-text";
export { createViewerSnapshot } from "../../../src/viewer/create-snapshot";
export { endpointMetadata } from "../../../src/editor/endpoint-metadata";
export { resolveTree } from "../../../src/spec/dialect/validate-tree";
export { idSeed } from "../../../src/spec/dialect/normalize-tree";
export { bundledCatalog } from "../../../src/catalog/catalog-bundle";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export { Alias, visit } from "yaml";
