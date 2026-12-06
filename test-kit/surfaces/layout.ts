// The pack test kit's Vite façade "layout" (test-kit/surfaces/vite.mjs, docs/organization-pack.md,
// "Vite façades"): the layout report and its advisory limits, the layout plan rules, the sketch,
// the laid-out geometry and route metrics, route hops, label budget and placement estimates, the
// legend and the React Flow graph the layout reads; since 1.2.0 the label rank growth and label
// overlap measurements. Load it with `(await testServer()).load("layout")`.
// The export list is part of the kit contract under KIT_VERSION: add a name deliberately, never
// remove or rename one.
export { buildLegend } from "../../src/chrome/build-legend";
export { hoppedOrthogonalPath } from "../../src/edges/hop-path";
export { labelBudget } from "../../src/edges/label-budget";
export { ADVISORY_LIMITS } from "../../src/layout/layout-advisories";
export { layoutDiagram } from "../../src/layout/layout-from-spec";
export {
  labelOverlaps,
  labelRankGrowth,
  layoutGeometry,
  routeMetrics,
} from "../../src/layout/layout-metrics";
export { LAYOUT_RULES } from "../../src/layout/layout-plan";
export {
  architectureLayout,
  layoutReport,
} from "../../src/layout/layout-report";
export { layoutSketch } from "../../src/layout/layout-sketch";
export {
  estimateLabelCluster,
  sizeNodesEstimated,
} from "../../src/layout/node-size-estimate";
export { hopRank, routeHops } from "../../src/layout/route-hops";
export { PARALLEL_PEERS_DEFAULT } from "../../src/layout/semantic-layout";
export { ARCH_DEFINITIONS } from "../../src/spec/compile/arch-definitions";
export { toReactFlow } from "../../src/spec/flow-spec";
