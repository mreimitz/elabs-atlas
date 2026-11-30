// DG-170 / DG-172: one module graph for the inline illustration tests.
export * from "../../../src/illustration/inline";
export {
  ALLOWED_ATTRIBUTES,
  ALLOWED_ELEMENTS,
  ALLOWED_FUNCTIONS,
  FIGURE_ANIMATABLE,
  FIGURE_ANIMATION_ATTRIBUTES,
  FIGURE_ANIMATION_ELEMENTS,
  ILLUSTRATION_LIMITS,
  ILLUSTRATION_PART_ATTRIBUTES,
  ILLUSTRATION_TOKEN_NAMES,
  PRESENTATION_ATTRIBUTES,
  parseSvgText,
  ratioOf,
  sanitiseIllustration,
  isContractSvg,
} from "../../../src/illustration/inline/sanitise";
export { buildChildren } from "../../../src/illustration/inline/build-dom";
export {
  accentOverride,
  ownLineAccent,
  resolveIllustrationTokens,
  resolvePrintTokens,
  tokenStyle,
} from "../../../src/illustration/inline/tokens";
export { ArchMark } from "../../../src/nodes/arch-mark";
