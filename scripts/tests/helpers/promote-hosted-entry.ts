// One module graph for the hosted Promote lens test (DG-111 step 4): the store it prepares is
// the one the hosted target reads.
export {
  hostedPromoteTarget,
  hostedSourceRef,
  promotedPins,
} from "../../../src/managed/promote-target";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export { documentPermissions } from "../../../src/managed/document-chrome";
export { snapshotComponentFiles } from "../../../src/managed/component-files";
export { managedPath } from "../../../src/state/managed-path";
export {
  PROMOTE_UI,
  promoteLens,
  sourceRef,
} from "../../../src/visual/promote-lens";
export { resolveVisual } from "../../../src/visual/resolve-visual";
export { buildComponentTable } from "../../../src/spec/compose/resolver";
export { marketectureItems } from "../../../src/spec/dialect/ids";
export { checkText } from "../../../src/spec/check-text";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export { bundledCatalog } from "../../../src/catalog/catalog-bundle";
