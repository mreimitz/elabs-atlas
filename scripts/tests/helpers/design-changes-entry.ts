// DG-178: one module graph for the design changes' unit tests (`design-changes.test.mjs`).
export {
  EDITABLE_PICTURES,
  centreShare,
  documentDesignHome,
  nudgeStep,
} from "../../../src/managed/design-edit";
export {
  movedDecorationText,
  removedDecorationText,
  resetDecorationText,
} from "../../../src/managed/decoration-edit";
export {
  chapterPlacements,
  coverPlacements,
  decorationMarker,
  decorationStyle,
  paintPageArt,
  readDecoration,
  resolveArtSource,
  setDesignArtResolver,
} from "../../../src/managed/document-export/designs/page-art";
export { WHITEPAPER_PLACEMENTS } from "../../../src/managed/document-export/designs/whitepaper";
export { loadPublishedDocumentDesign } from "../../../src/managed/document-export/designs/zones";
export {
  currentDesignPieces,
  designArtUrl,
  designOverrides,
  designPictureUrl,
} from "../../../src/catalog/design-overrides";
export {
  DESIGN_PIECES,
  decorationMarkerOf,
  designPiece,
  designPieces,
} from "../../../src/catalog/design-catalog";
export { setCatalogSession } from "../../../src/catalog/catalog-source";
export { artUrl } from "../../../src/illustration/inline/art-source";
export {
  documentProblems,
  serverIssues,
} from "../../../src/managed/markdown-document-workspace";
export { savedDecorationDiagnostics } from "../../../src/managed/document-front-matter";
export { DESIGN_SLUGS } from "../../../server/managed/design-catalog.mjs";
export { createBodyExtensions } from "../../../src/managed/use-document-references";
export { DocumentationMarkdown } from "../../../src/documentation/documentation-markdown";
