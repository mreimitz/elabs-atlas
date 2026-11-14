// One module graph for the editor reference tests (DG-111 step 5): the stores the language
// service reads are the ones the tests prepare.
export {
  referenceTargets,
  registerDiagramLanguage,
} from "../../../src/editor/language-service";
export { diagramStore } from "../../../src/state/diagram-store";
export {
  clearComponentFiles,
  putComponentFiles,
} from "../../../src/state/component-files";
export { workspaceStore } from "../../../src/workspace/workspace-store";
export { snapshotComponentFiles } from "../../../src/managed/component-files";
export { checkText } from "../../../src/spec/check-text";
export { managedPath } from "../../../src/state/managed-path";
export { catalogService } from "../../../src/catalog/catalog-service";
