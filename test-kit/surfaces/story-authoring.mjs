// Node façade `story-authoring`: story validation, waiting screens and the
// template-manifest shape, as a pack's checks call them. Re-exports only; the
// logic stays in the core modules named below.
export {
  validateWaitingScreen,
  waitingScreenBody,
  waitingScreenDocument,
} from "../../server/managed/story-waiting.mjs";
export {
  removeWaitingScreen,
  setWaitingScreen,
} from "../../src/spec/story-waiting-screen-edit.mjs";
export { resolveWaitingScreen } from "../../server/managed/story-resolution.mjs";
export {
  slideIndex,
  storySummary,
  validateStory,
} from "../../server/managed/story-validation.mjs";
export { unfinishedRefusal } from "../../server/managed/story-save-problems.mjs";
export { isPresentationTemplateManifest } from "../../server/managed/story-template-shape.mjs";
export { mapScopedDiagnostic } from "../../server/managed/projections.mjs";
export { createSourceSelection } from "../../server/managed/source-selection.mjs";
