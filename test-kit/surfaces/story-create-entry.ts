// The pack test kit's Vite façade "story-create-entry" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the render entry story-create-entry.ts the core's own
// tests load, narrowed to the names a pack check may use. The export list is part of the kit
// contract under KIT_VERSION.
export {
  SHIPPED_SLIDE_KINDS,
  STORY_STARTERS,
  StoryPlaceholderList,
  StorySlideKind,
  StoryStarterPicker,
  loadStoryStartSet,
  preselectedDesign,
  slideKindChoices,
  starterAvailable,
  starterInForce,
  starterRefusal,
  storyPlaceholders,
  storyStartSet,
  storyStartText,
} from "./entries/story-create-entry";
