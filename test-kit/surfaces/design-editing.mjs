// Node façade `design-editing`: comment-preserving design YAML edits, story
// design text facts, design files and the content theme, as a pack's checks
// call them. Re-exports only.
export {
  duplicateLayout,
  layoutCopyName,
  readAt,
  rectPath,
  removeEntry,
  resetThemeRole,
  setRect,
  setScalar,
  setStoryFont,
  setStoryToken,
  setThemeRole,
} from "../../src/spec/design-splice.mjs";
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
export {
  DESIGN_EXTENSIONS,
  DESIGN_FILES,
  designLogoSrc,
} from "../../server/managed/design-files.mjs";
export {
  CONTENT_THEME,
  contentThemeKey,
  contentThemeRoot,
  deltaProperty,
  effectiveThemeOf,
  illustrationDelta,
  illustrationRoles,
  resolveContentTheme,
} from "../../src/themes/content-root.mjs";
