// DG-95 E2 — one module graph for scripts/tests/erd-layout.test.mjs.
export { ERD_METRICS } from "../../../src/spec/flow-spec/erd-layout";
export {
  SPREAD_GAP,
  anchorKey,
  anchorSpread,
  attachErdLayout,
  buildCard,
  buildErdModel,
  checkErdGeometry,
  columnShown,
  endAnchor,
  erdFamily,
  erdView,
  estimateErdMeasure,
  fitText,
  layoutErd,
  rectsOverlap,
  segmentEntersRect,
  starCenter,
} from "../../../src/layout/families/erd-layered";
export { layoutWithFamily } from "../../../src/layout/families/index";
// Refine 3: the route-finishing pass and its helpers, for hand-built placements.
export { finishRoutes } from "../../../src/layout/families/erd-place";
export { separateRuns } from "../../../src/layout/families/erd-repair";
export {
  LABEL_REACH,
  collinearOverlap,
  nearRoute,
} from "../../../src/layout/families/erd-route";
// DG-95 E7: route–route crossings, a measurement for the star arrangement.
export { routeCrossings } from "../../../src/layout/families/erd-check";
// E7 refine 1: the shipped starters compiled through the dialect.
export { checkArchYaml } from "../../../src/spec/dialect";
export { compileErd } from "../../../src/spec/compile/compile-erd";
export { ICON_NAMES } from "../../../src/icons/icon-names";
