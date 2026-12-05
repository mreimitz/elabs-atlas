// DG-93 D2a — one module graph for scripts/tests/marketecture-dialect.test.mjs, so the test can
// flip the very `IMPLEMENTED_KINDS` array the pipeline switch reads.
export {
  checkText,
  compilesAsMarketecture,
} from "../../../src/spec/check-text";
export { checkArchYaml } from "../../../src/spec/dialect";
export {
  compileMarketecture,
  marketectureDocument,
  MARKETECTURE_DEFINITIONS,
} from "../../../src/spec/compile/compile-marketecture";
export * as marketectureContract from "../../../src/spec/flow-spec/marketecture";
export { validateFlowSpec, toReactFlow } from "../../../src/spec/flow-spec";
export {
  IMPLEMENTED_KINDS,
  NOT_FOR_KIND,
} from "../../../src/spec/dialect/types";
export { catalogRefsOf } from "../../../src/spec/dialect/ids";
export { slugId } from "../../../src/spec/dialect/normalize-marketecture";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export { schemasAt } from "../../../src/editor/yaml-schema";
export { bundledCatalog } from "../../../src/catalog/catalog-bundle";
export {
  checkLaneGridGeometry,
  laneGridDocumentFromScene,
  layoutLaneGrid,
} from "../../../src/layout/families/lane-grid";
