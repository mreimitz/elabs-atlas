export {
  ArtMark,
  IllustrationOrImage,
  IllustrationPrintContext,
  InlineIllustration,
  fetchSvgText,
  isRasterUrl,
  type IllustrationOrImageProps,
  type InlineIllustrationProps,
} from "./inline-illustration";
export { IllustrationPartCard, type IllustrationPartInfo } from "./part-card";
export {
  ILLUSTRATION_TOKEN_NAMES,
  isContractSvg,
  sanitiseElement,
  sanitiseIllustration,
  hasMotion,
  stillTree,
  type IllustrationSlots,
  type SanitiseOptions,
  type SvgElement,
} from "./sanitise";
export {
  ACCENT_CHOICES,
  resolveIllustrationTokens,
  resolvePrintTokens,
  tokenStyle,
} from "./tokens";
export { applySlots, slotsOf, SLOT_KEYS } from "./slots";
export { ART_PATTERN, artUrl, isArtReference } from "./art-source";
