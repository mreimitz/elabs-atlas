// The pack test kit's Vite façade "tree-activation-entry" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the render entry tree-activation-entry.ts the core's
// own tests load, narrowed to the names a pack check may use. The export list is part of the kit
// contract under KIT_VERSION.
export {
  BUILT_IN_TREE_BLANK,
  IMPLEMENTED_KINDS,
  builtInBlankText,
  bundledCatalog,
  checkTreeGeometry,
  compileText,
  compilesAsTree,
  drawnKind,
  estimateTreeMeasure,
  familyFor,
  isCreatableKind,
  layoutWithFamily,
  listStarters,
  measureProbe,
  sanitizePublishedText,
  treeCameraFrame,
  treeCountsText,
  treeLayoutVariant,
  treeShapeEdit,
  treeSubtree,
} from "./entries/tree-activation-entry";
