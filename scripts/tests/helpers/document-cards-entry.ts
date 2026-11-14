// One module graph for DG-138 step 7's cards, so a part reader installed through
// `replacePartReader` (and a renderer through `replaceFigureRenderer`) is the one the rendered
// embeds read.
export {
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
export {
  documentBodyModel,
  documentEmbeds,
} from "../../../src/managed/document-embeds";
export {
  documentBodyExtension,
  documentEmbedsExtension,
  structureExtension,
} from "../../../src/managed/document-embeds-extension";
export { createBodyExtensions } from "../../../src/managed/use-document-references";
export { DocumentEmbed } from "../../../src/managed/figures/document-embed";
export {
  EmbedPlaceholder,
  DOCUMENT_EMBED_LABELS,
} from "../../../src/managed/figures/embed-placeholder";
export { FIGURE_LABELS } from "../../../src/managed/figures/diagram-figure";
export { ReferenceDetails } from "../../../src/managed/figures/reference-text";
export {
  CATALOG_CARD_LABELS,
  CatalogCard,
  CatalogEntryCard,
  catalogEntryName,
} from "../../../src/managed/figures/catalog-card";
export {
  DOCUMENTATION_PART_LABELS,
  shiftedHeadings,
} from "../../../src/managed/figures/documentation-part";
export { ELEMENT_CARD_LABELS } from "../../../src/managed/figures/element-card";
export { INTERNAL_LABELS } from "../../../src/managed/figures/internal-mark";
export {
  OVERRIDE_LABELS,
  basisPart,
} from "../../../src/managed/figures/override";
export {
  createPartReader,
  replacePartReader,
} from "../../../src/managed/figures/part-content";
export { partContentOf } from "../../../src/managed/figures/part-content-load";
export { figureStory } from "../../../src/managed/figures/story-figure-model";
export { replaceFigureRenderer } from "../../../src/managed/figures/render-figure";
export { compileText } from "../../../src/state/compile-text";
export { resolveNodeDetails } from "../../../src/interaction/node-details";
export { DocumentationMarkdown } from "../../../src/documentation/documentation-markdown";
export { parseMarkdown } from "@elabs-ai/components-editor/markdown/parse";
export {
  FigureDisplayContext,
  READING_DISPLAY,
} from "../../../src/managed/figures/figure-display";
