/**
 * DG-283: the shared link layer's public surface. Surfaces import from here: `AtlasAwareLink`
 * for a link they draw themselves, `renderAtlasLinkPreview` for the brand Markdown renderer's
 * `renderLinkPreview`, and the parts for anything else (an icon alone, a card, the modal).
 */
export {
  AtlasAwareLink,
  CARD_CLOSE_DELAY_MS,
  CARD_OPEN_DELAY_MS,
  renderAtlasLinkPreview,
  type AtlasAwareLinkProps,
} from "./atlas-aware-link";
export {
  atlasTargetOf,
  classifyLink,
  EARLIER_ATLAS_ORIGINS,
  isEarlierAtlasOrigin,
  type AtlasPage,
  type AtlasTarget,
  type ClassifiedLink,
  type LinkLocation,
} from "./classify-link";
export {
  AtlasLinkCard,
  OutsideLinkCard,
  UnavailableLinkCard,
} from "./link-cards";
export {
  FRAME_REFERRER_POLICY,
  framingDecision,
  type FramingDecision,
} from "./frame-policy";
export { LinkIcon } from "./link-icon";
export { fetchLinkInfo, parseLinkInfo, type LinkInfo } from "./link-info";
export { LINK_LABELS } from "./link-labels";
export {
  followAtlasLink,
  isPlainClick,
  outsideLinkAttributes,
} from "./link-navigation";
export { OpenLinkButton } from "./link-open-button";
export {
  FRAME_SANDBOX,
  FRAME_TIMEOUT_MS,
  hasPageDetails,
  LinkPreviewDialog,
} from "./link-preview-dialog";
