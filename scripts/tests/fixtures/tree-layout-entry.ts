// DG-96 P2 — one module graph for scripts/tests/tree-layout.test.mjs.
export {
  TREE_METRICS,
  attachTreeLayout,
  buildTreeModel,
  checkTreeGeometry,
  estimateCard,
  estimateTreeMeasure,
  layoutTree,
  placeRadial,
  placeTidy,
  routeCross,
  treeFamily,
} from "../../../src/layout/families/tree";
// Test-only hooks, deliberately not re-exported by tree.ts.
export { __internal as placeInternal } from "../../../src/layout/families/tree-place";
export { __internal as routeInternal } from "../../../src/layout/families/tree-route";
export { __internal as channelInternal } from "../../../src/layout/families/tree-channel";
export { familyFor } from "../../../src/layout/families/index";
export { textWidthKey } from "../../../src/layout/text-measure";
export {
  crossEndClean,
  curveLoops,
  endStraightLength,
  fitTextToBox,
  labelWraps,
} from "../../../src/layout/families/tree-model";
