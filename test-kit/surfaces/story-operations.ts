// The pack test kit's Vite façade "story-operations" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): story, scene, slide and section operations, dispatch,
// slide source edits, the outline starter. Load it with `(await testServer()).load("story-operations")`.
// The export list is part of the kit contract under KIT_VERSION: add a name deliberately, never
// remove or rename one.
export { directiveLineOf } from "../../src/managed/authoring/items";
export { dispatchStoryOperations } from "../../src/spec/story-ops/dispatch";
export {
  SCENE_OPERATIONS,
  insertSection,
  insertSlideAsset,
  setSceneEntry,
  setSceneExplanation,
  setSceneFallback,
  setSceneNotes,
  slideAssetLine,
} from "../../src/spec/story-ops/scene-ops";
export {
  SECTION_OPERATIONS,
  createReusableSection,
} from "../../src/spec/story-ops/section-ops";
export {
  SLIDE_OPERATIONS,
  appendSlot,
  deleteBox,
  deleteSlide,
  insertBox,
  insertSlide,
  moveSlide,
  replaceEmbed,
  setBox,
  setEmbed,
  setFrontmatter,
  setSlideHeader,
  setSlideNotes,
  setSlot,
} from "../../src/spec/story-ops/slide-ops";
export {
  STORY_OPERATIONS,
  addStop,
  applyStoryOperation,
  createConnection,
  createRoute,
  createSection,
  deleteConnection,
  insertScene,
  layoutMove,
  markStopOptional,
  moveStop,
  removeScene,
  removeStop,
  retargetConnection,
} from "../../src/spec/story-ops/story-ops";
export {
  buildOutlineStory,
  outlineKinds,
  readOutlineBrand,
} from "../../src/spec/story-starters/outline-story";
export {
  formatPercent,
  locate,
  locateOffset,
  nudge,
  readNotes,
  readSlotText,
  setBoxGeometry,
  setLayout,
  setNotes,
  setSlotText,
} from "../../src/story/slide-source-edit";
