// DG-96 T3 — one module graph for scripts/tests/tree-activation.test.mjs.
export { compileText, drawnKind } from "../../../src/state/compile-text";
export { IMPLEMENTED_KINDS } from "../../../src/spec/dialect/types";
export { compilesAsTree } from "../../../src/spec/check-text";
export {
  familyFor,
  hasOwnFamily,
  kindOffersManualLayout,
  layoutWithFamily,
} from "../../../src/layout/families";
export {
  checkTreeGeometry,
  estimateTreeMeasure,
  treeFamily,
} from "../../../src/layout/families/tree";
export {
  primeTreeFonts,
  registeredTreeFamily,
  treeTexts,
} from "../../../src/layout/families/tree-fonts";
export { measureProbe } from "../../../src/layout/measure-probe";
export {
  resolveTreeStory,
  treeCameraFrame,
  treeSubtree,
} from "../../../src/story/tree-story";
export {
  keepTreeGeometry,
  keepTreeRoute,
  treeCountsText,
  treeLayoutVariant,
} from "../../../src/state/tree-graph";
export { stageGraph, structureKey } from "../../../src/state/pipeline";
export { sanitizePublishedText } from "../../../src/viewer/manifest";
export {
  BUILT_IN_TREE_BLANK,
  builtInBlankText,
  isCreatableKind,
  listStarters,
  starterPaths,
} from "../../../src/home/starters";
export { diagramRefsOf } from "../../../src/spec/dialect/ids";
export { drillRefOf } from "../../../src/interaction/drill-refs";
export { decorateTreeGraph } from "../../../src/nodes/tree/tree-data";
export { withTreeCardSizes } from "../../../src/nodes/tree/tree-measure";
export { treeShapeEdit } from "../../../src/shell/tree-shape-control";
export { kindHasTreeShape } from "../../../src/chrome/kind-chrome";
export { bundledCatalog } from "../../../src/catalog/catalog-bundle";
export { resolveDrillTarget } from "../../../src/interaction/drill-target";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export { createViewerSnapshot } from "../../../src/viewer/create-snapshot";
export {
  validateSnapshot,
  validateSnapshotContent,
} from "../../../src/viewer/manifest";
