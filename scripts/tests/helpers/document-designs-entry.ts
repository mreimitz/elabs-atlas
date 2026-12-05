// DG-166: one module graph for the document designs' unit tests (`document-designs.test.mjs`).
export {
  coverFields,
  designOf,
} from "../../../src/managed/document-export/cover-fields";
export {
  DOCUMENT_DESIGNS,
  PLAIN_DESIGN,
  WHITEPAPER_DESIGN,
  documentDesign,
  resolvedDocumentDesign,
} from "../../../src/managed/document-export/designs";
export {
  DECORATION_ANCHORS,
  MARGIN_MM,
  PAGE_MM,
  bandArtStyle,
  paintPageArt,
  bandEdges,
  chapterPlacements,
  everyPagePlacements,
  coverPlacements,
  decorationMarker,
  decorationSize,
  decorationStyle,
  readDecoration,
  resolveArtSource,
} from "../../../src/managed/document-export/designs/page-art";
export {
  WHITEPAPER_PALETTE,
  WHITEPAPER_PLACEMENTS,
  WhitepaperCover,
} from "../../../src/managed/document-export/designs/whitepaper";
export {
  BASE_FRAME_CSS,
  PAGE_FRAME_CSS,
  designVariables,
  keyAdaptiveGalleries,
  markPageStarts,
  numberFootnoteCalls,
  pageFrameCss,
  pageLabel,
  pageOverflow,
  releaseEmptyFootnoteArea,
  runningCss,
  tallAdaptiveGalleries,
} from "../../../src/managed/document-export/paged-layout";
export {
  PrintCover,
  printHeadings,
  stepNumber,
} from "../../../src/managed/document-export/print-view";
export { FaqBlock, FaqItem } from "../../../src/managed/blocks/faq-block";

export { authoredContentsOf } from "../../../src/managed/document-export/contents";
