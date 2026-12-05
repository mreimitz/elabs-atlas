// DG-174: one module graph for the illustration kind tests (dialect, compile, drawing, story,
// layout family).
export { checkText } from "../../../src/spec/check-text";
export { ICON_NAMES } from "../../../src/server-surface";
export {
  compileIllustration,
  figureId,
} from "../../../src/spec/compile/compile-illustration";
export {
  renderIllustration,
  cameraFor,
  ELEMENT_BOXES,
  lightBoxes,
} from "../../../src/illustration/kind/render-scene";
export { iconFromText } from "../../../src/illustration/kit/icon-core.mjs";
export { wrapText } from "../../../src/illustration/kit/primitives.mjs";
export {
  TOKENS,
  STROKE_WEIGHTS,
  CELL,
  LEVEL,
  SLAB,
} from "../../../src/illustration/kit/tokens.mjs";
export {
  ISO_CELL_PX,
  ISO_LEVEL_PX,
  ISO_SLAB_PX,
} from "../../../src/spec/dialect/illustration-iso";
export { IMPLEMENTED_PROJECTIONS } from "../../../src/spec/dialect/illustration-types";
export { resolveIllustrationStory } from "../../../src/story/illustration-story";
export { illustrationFamily } from "../../../src/layout/families/illustration";
export { ILLUSTRATION_FIGURE_TYPE } from "../../../src/spec/flow-spec/illustration";
