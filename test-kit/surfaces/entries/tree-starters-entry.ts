// DG-96 T2 — one module graph for scripts/tests/tree-starters.test.mjs.
export { checkText } from "../../../src/spec/check-text";
export {
  compileTree,
  TREE_DEFINITIONS,
} from "../../../src/spec/compile/compile-tree";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export {
  BUNDLED_CATALOG,
  bundledCatalog,
} from "../../../src/catalog/catalog-bundle";
export { validateFlowSpec } from "../../../src/spec/flow-spec/validate";
export {
  checkTreeGeometry,
  layoutTree,
} from "../../../src/layout/families/tree";
export { starterBody, starterMeta } from "../../../src/workspace/starters-core";
