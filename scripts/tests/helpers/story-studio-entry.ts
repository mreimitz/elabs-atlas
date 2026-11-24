/**
 * scripts/tests/story-studio-*.test.mjs load the DG-293 studio through one SSR server, so the
 * studio store, the story editor store and the components share one module graph.
 */
export * from "../../../src/story-studio/studio-model";
export * from "../../../src/story-studio/studio-store";
export {
  StoryStudio,
  STUDIO_LABELS,
  STUDIO_TABS,
} from "../../../src/story-studio/story-studio";
export { STUDIO_OUTLINE_LABELS } from "../../../src/story-studio/studio-outline";
export {
  StudioMap,
  STUDIO_MAP_LABELS,
  FLOW_MAP_LABELS,
} from "../../../src/story-studio/studio-map";
export {
  FLOW_SCENE_MIME,
  flowShelf,
} from "../../../src/story-studio/flow-route";
export { studioUndoToast } from "../../../src/story-studio/studio-toast";
export {
  applyStoryOperations,
  previewStoryOperation,
} from "../../../src/spec/story-ops/story-ops";
export {
  storyEditorActions,
  storyEditorStore,
  useStorySurface,
} from "../../../src/story-editor/store";
export { default as StorySlides } from "../../../src/managed/story-slides";
// The app's message host, so a test can read a refusal's on-screen message.
export { toast, Toaster } from "@elabs-ai/components-ui";
export { parsePresentation } from "../../../server/managed/story-source.mjs";
