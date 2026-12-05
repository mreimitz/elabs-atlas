// The pack test kit's Vite façade "story-player" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the story player: slides, steps, embeds, navigation,
// adapters, scene sources. Load it with `(await testServer()).load("story-player")`. The export list is
// part of the kit contract under KIT_VERSION: add a name deliberately, never remove or rename one.
export {
  controlsFor,
  createSceneRuntime,
  navigate,
} from "../../src/story-player/adapter";
export { createDiagramAdapter } from "../../src/story-player/adapters/diagram";
export {
  sharedFingerprint,
  templateSlideDiff,
} from "../../src/story-player/compare/template-slide-diff";
export {
  UNAVAILABLE_TITLE,
  createNavigator,
  validateManifest,
} from "../../src/story-player/navigation";
export { createHostedSceneSources } from "../../src/story-player/page/scene-sources";
export {
  mountPlaceholderCard,
  scenePlaceholderCard,
} from "../../src/story-player/placeholder-adapter";
export {
  SLIDE_CAPABILITIES,
  createSlideAdapter,
} from "../../src/story-player/slide/slide-adapter";
export { SLIDE_BANNER_LABELS } from "../../src/story-player/slide/slide-banner";
export { deckSlides } from "../../src/story-player/slide/slide-deck";
export {
  SLIDE_FIGURE_LOOK,
  drawSlideEmbeds,
} from "../../src/story-player/slide/slide-embed-figures";
export {
  embedMode,
  embedPictures,
  sceneEmbedMarkup,
  slideEmbedCss,
  slideEmbedMarkup,
  steppingStepCount,
} from "../../src/story-player/slide/slide-embeds";
export { attachLiveEmbeds } from "../../src/story-player/slide/slide-live-embed";
export { chromeZones } from "../../src/story-player/slide/slide-measure";
export { applySlideStep } from "../../src/story-player/slide/slide-stepper";
export {
  slideBeats,
  slideNodes,
  storyPosition,
} from "../../src/story-player/slide/slide-steps";
export {
  SlideStage,
  slideMarkup,
  slideTitle,
} from "../../src/story-player/slide/slide-view";
export { resolveStory } from "../../src/story/resolve-story";
