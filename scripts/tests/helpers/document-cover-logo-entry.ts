// DG-328 G: one module graph for the cover logo's unit tests (`document-cover-logo.test.mjs`).
export {
  DEFAULT_COVER_LOGO,
  coverLogoOf,
  coverLogoSetting,
  loadDocumentCoverMark,
  loadPublishedDocumentDesign,
  loadThemeLogos,
} from "../../../src/managed/document-export/designs/zones";
export {
  CoverLogo,
  coverLogoMarker,
} from "../../../src/managed/document-export/designs/cover-logo";
// The editor's sample page, drawn from the same pack (review 2026-11-20, G4).
export { DocumentPage } from "../../../src/design/document-look";
export {
  decorationStyle,
  paintPageArt,
} from "../../../src/managed/document-export/designs/page-art";
export { PrintCover } from "../../../src/managed/document-export/designs/plain";
export { WhitepaperCover } from "../../../src/managed/document-export/designs/whitepaper";
// The editor's own placement of a rect zone (the document design editor's sample page).
export { rectPlacement } from "../../../src/design/document-design-model";
export { BrandLogo } from "../../../src/shell/brand-logo";
export { coverFields } from "../../../src/managed/document-export/cover-fields";
export { ManagedApiError } from "../../../src/managed/client";
// The print's picture wait, over a painted cover (review 2026-11-20, F2).
export {
  imagesSettled,
  within,
} from "../../../src/managed/document-export/print-settle";
// The active pack's organization name, as the cover logo names it (DG-462).
export { organizationName } from "../../../src/pack/wording";
