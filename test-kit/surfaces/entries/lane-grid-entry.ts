// DG-93 D1 — one module graph for scripts/tests/lane-grid.test.mjs: the lane-grid family and,
// for the lens re-expression proof, today's visual lens pipeline.
export * from "../../../src/layout/families/lane-grid";
export { visualTextWidth } from "../../../src/layout/text-width";
export {
  layoutWithFamily,
  familyFor,
  hasOwnFamily,
} from "../../../src/layout/families/index";
export { checkText } from "../../../src/spec/check-text";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export { resolveVisual } from "../../../src/visual/resolve-visual";
// DG-93 D3: the lens now lays out on lane-grid; the proof compares the test's hand mapping with it.
export { layoutVisualLens } from "../../../src/visual/lens-lane-grid";
export {
  visualGutterTracks,
  skipLaneFlowIds,
  controlPlaneGap,
  flowGutter,
  LANE_GAP,
} from "../../../src/visual/lens-routes";
export { visualGeometryIssues } from "../../../src/visual/check-visual-geometry";
export { buildVisualGraph } from "../../../src/visual/build-visual-graph";
