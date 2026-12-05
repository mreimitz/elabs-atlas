// The pack test kit's Vite façade "illustration-kind-entry" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the render entry illustration-kind-entry.ts the
// core's own tests load, narrowed to the names a pack check may use. The export list is part of the
// kit contract under KIT_VERSION.
export {
  ICON_NAMES,
  ILLUSTRATION_FIGURE_TYPE,
  STROKE_WEIGHTS,
  TOKENS,
  checkText,
  iconFromText,
  illustrationFamily,
  renderIllustration,
  resolveIllustrationStory,
} from "./entries/illustration-kind-entry";
