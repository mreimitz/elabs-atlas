// One module graph for the DG-110 step 4 tests: the stores the language service, the editing
// session and the reference check read are the ones the tests prepare.
export {
  referenceTargets,
  registerDiagramLanguage,
} from "../../../src/editor/language-service";
export { diagramActions, diagramStore } from "../../../src/state/diagram-store";
export {
  clearComponentFiles,
  currentComponentFiles,
  putComponentFiles,
} from "../../../src/state/component-files";
export { workspaceStore } from "../../../src/workspace/workspace-store";
export { snapshotComponentFiles } from "../../../src/managed/component-files";
export { managedPath } from "../../../src/state/managed-path";
export { managedNavStore } from "../../../src/managed/store";
export { createManagedClient } from "../../../src/managed/client";
export { createManagedEditing } from "../../../src/managed/editing/managed-editing";
export { managedEditing } from "../../../src/managed/editing/use-managed-editing";
export {
  addedReferencePins,
  aliasedDocumentId,
  hostedReferenceOf,
  hostedReferenceTargets,
  referenceSource,
  startHostedReferenceCheck,
} from "../../../src/managed/hosted-references";
export { checkText } from "../../../src/spec/check-text";
