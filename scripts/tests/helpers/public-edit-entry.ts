// One module graph for the DG-315 edit tests: the mode store, the diagram store, the edit gate
// the document page provides, and the decision and store behind the Public edit question.
export { modeActions, modeStore } from "../../../src/shell/mode-store";
export { diagramStore } from "../../../src/state/diagram-store";
export { provideEditGate } from "../../../src/shell/edit-gate";
export {
  PUBLIC_EDIT_LABELS,
  editsLive,
  folderPlace,
  missingFolderAbove,
  openedInEdit,
  publicEditActions,
  publicEditStart,
  publicEditStore,
} from "../../../src/managed/public-edit";
