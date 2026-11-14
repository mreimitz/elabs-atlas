// One module graph for DG-138 step 4's story figures, so a renderer installed through
// `replaceFigureRenderer` is the one the rendered story embeds read.
export { documentEmbeds } from "../../../src/managed/document-embeds";
export { DocumentEmbed } from "../../../src/managed/figures/document-embed";
export {
  EmbedPlaceholder,
  DOCUMENT_EMBED_LABELS,
} from "../../../src/managed/figures/embed-placeholder";
export { FIGURE_LABELS } from "../../../src/managed/figures/diagram-figure";
export {
  STORY_FIGURE_LABELS,
  StoryFigure,
  storyStepHref,
} from "../../../src/managed/figures/story-figure";
export {
  figureStory,
  figureStoryStep,
} from "../../../src/managed/figures/story-figure-model";
export {
  createFigureRenderer,
  unsupportedFigure,
} from "../../../src/managed/figures/figure-renderer";
export {
  drawFigure,
  storyOfSource,
} from "../../../src/managed/figures/offscreen-figure";
export {
  FigureUnsupportedError,
  figureKey,
  replaceFigureRenderer,
} from "../../../src/managed/figures/render-figure";
export { compileText } from "../../../src/state/compile-text";
export { storyStepFrame } from "../../../src/story/step-frame";
export {
  STORY_COLLAPSED_CONTEXT,
  STORY_MARK_RISE,
} from "../../../src/story/frame-math";
export { litStoryNodes } from "../../../src/story/visible-targets";
export {
  DIMMED,
  storyDimmedNodes,
} from "../../../src/interaction/use-canvas-interaction";
export { isHighlighted } from "../../../src/edges/data-flow-edge";
export { isZoneNode } from "../../../src/nodes/zone-data";
export { DocumentationMarkdown } from "../../../src/documentation/documentation-markdown";
export { documentEmbedsExtension } from "../../../src/managed/document-embeds-extension";
export {
  FigureDisplayContext,
  READING_DISPLAY,
} from "../../../src/managed/figures/figure-display";
