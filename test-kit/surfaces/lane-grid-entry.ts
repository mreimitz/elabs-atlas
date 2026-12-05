// The pack test kit's Vite façade "lane-grid-entry" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the render entry lane-grid-entry.ts the core's own
// tests load, narrowed to the names a pack check may use. The export list is part of the kit
// contract under KIT_VERSION.
export {
  ICON_NAMES,
  LANE_GAP,
  buildVisualGraph,
  checkLaneGridGeometry,
  checkText,
  controlPlaneGap,
  flowGutter,
  layoutLaneGrid,
  layoutVisualLens,
  resolveVisual,
  skipLaneFlowIds,
  visualGeometryIssues,
  visualGutterTracks,
  visualTextWidth,
} from "./entries/lane-grid-entry";
