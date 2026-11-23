// One module graph for DG-138's document figures, so a renderer installed through
// `replaceFigureRenderer` is the one the rendered embeds read.
export { DocumentationMarkdown } from "../../../src/documentation/documentation-markdown";
export { documentEmbeds } from "../../../src/managed/document-embeds";
export {
  DOCUMENT_EMBED_LABELS,
  EmbedPlaceholder,
  documentEmbedsExtension,
} from "../../../src/managed/document-embeds-extension";
export {
  FIGURE_LABELS,
  DiagramFigure,
  figureHref,
  figureNote,
} from "../../../src/managed/figures/diagram-figure";
export { DocumentEmbed } from "../../../src/managed/figures/document-embed";
export {
  FigureDrawError,
  createFigureRenderer,
  createSerialQueue,
  observeNear,
  unsupportedFigure,
} from "../../../src/managed/figures/figure-renderer";
export {
  drawFigure,
  laidOut,
} from "../../../src/managed/figures/offscreen-figure";
export {
  FIGURE_CACHE_LIMIT,
  FIGURE_NEAR_MARGIN,
  FigureUnsupportedError,
  figureKey,
  figureRenderer,
  renderFigure,
  replaceFigureRenderer,
} from "../../../src/managed/figures/render-figure";
// DG-143 step 10: the "Updated" marker reads the same reader marks the figures import.
export { StatusMarks } from "../../../src/managed/figures/story-figure";
export { resetSharedReaderVisits } from "../../../src/managed/reader-marks-view";
// DG-436: a diagram figure in a Web block draws the Web figure frame (DG-374).
export { WebBlockContext } from "../../../src/managed/document-web/web-block-context";
// DG-160 follow-up: the picker's caption hint is pinned to what an empty caption draws.
export {
  FigureDisplayContext,
  READING_DISPLAY,
} from "../../../src/managed/figures/figure-display";
export { PREVIEW_LABELS } from "../../../src/managed/reference-picker/pick-preview";
