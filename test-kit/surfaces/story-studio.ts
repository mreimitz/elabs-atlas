// The pack test kit's Vite façade "story-studio" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the story studio and story editor: studio model and
// store, chooser, map, cards, the design editor, template preview and compare. Load it with
// `(await testServer()).load("story-studio")`. The export list is part of the kit contract under
// KIT_VERSION: add a name deliberately, never remove or rename one.
export {
  DesignDataProvider,
  FIXTURE_DESIGN_DATA,
} from "../../src/design/design-data";
export { ARTWORK } from "../../src/design/design-fixtures";
export { artworkMosaic } from "../../src/design/design-model";
export { DesignViewProvider } from "../../src/design/design-shared";
export {
  artworkOf,
  loadHostedDesign,
  storyModelOf,
} from "../../src/design/design-source";
export { StoryDesignEditor } from "../../src/design/story-design-editor";
export {
  hiddenParts,
  placesOwn,
  rectKey,
  rectPlan,
  resetPlan,
  sourcePlace,
  storyTextFacts,
  valueAt,
} from "../../src/design/story-design-text.mjs";
export { DesignWaitingScreen } from "../../src/design/story-waiting-screen";
export { drawUnder } from "../../src/history/compare/template-compare";
export { default as StorySlides } from "../../src/managed/story-slides";
export {
  iconFileUrl,
  sampleIconRef,
  templateIconInventory,
  templateOf,
  templatePreviewPage,
  templatePreviewResolve,
} from "../../src/managed/template-preview-model";
export { applyStoryOperations } from "../../src/spec/story-ops/story-ops";
export { fixFor, runFix } from "../../src/story-editor/fix-actions";
export { applyEditorOperations } from "../../src/story-editor/slide-actions";
export {
  storyEditorActions,
  storyEditorStore,
  useStorySurface,
} from "../../src/story-editor/store";
export {
  editorDiagnostics,
  validationCount,
} from "../../src/story-editor/validation-model";
export {
  WaitingScreenEditor,
  addWaitingScreenText,
  waitingScreenStarter,
} from "../../src/story-editor/waiting-screen-editor";
export { sceneFace } from "../../src/story-studio/card-preview";
export { fitViewport, mapExtent } from "../../src/story-studio/map-drop";
export {
  islandSentence,
  sectionBoundaryOf,
} from "../../src/story-studio/section-model";
export {
  STUDIO_LABELS,
  StoryStudio,
} from "../../src/story-studio/story-studio";
export {
  chooserOperations,
  slideDirectiveOf,
} from "../../src/story-studio/studio-chooser";
export { STUDIO_MAP_LABELS } from "../../src/story-studio/studio-map";
export {
  CONTENT_UNAVAILABLE,
  READ_ONLY_NOTE,
  RESTRICTED_OPEN,
  freshId,
  mapGraph,
  nearestSlot,
  outline,
  proposalSentence,
  quoted,
  readStudio,
  routeName,
  routeSlots,
  slotTarget,
  titleOf,
} from "../../src/story-studio/studio-model";
export { STUDIO_OUTLINE_LABELS } from "../../src/story-studio/studio-outline";
export {
  studioActions,
  studioState,
} from "../../src/story-studio/studio-store";
