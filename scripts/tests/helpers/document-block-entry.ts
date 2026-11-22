// DG-165 part 3a: one module graph for a document block's drawing, so the client installed
// through `configureManaged` is the one `DocumentBlock` reads with, and the body extensions,
// the renderer and the display context are the ones the pages use.
export { configureManaged } from "../../../src/managed/store";
export { createManagedClient } from "../../../src/managed/client";
export { DocumentationMarkdown } from "../../../src/documentation/documentation-markdown";
export {
  documentBodyExtension,
  structureExtension,
} from "../../../src/managed/document-embeds-extension";
export { bodyExtensionsOf } from "../../../src/managed/use-document-references";
export { FigureDisplayContext } from "../../../src/managed/figures/figure-display";
export {
  DocumentBlockView,
  documentBlockKey,
  forgetDocumentBlock,
  forgetDocumentBlocks,
  readDocumentBlock,
} from "../../../src/managed/figures/document-block";
export {
  blockDrawingOf,
  diagramViewFigure,
  diagramViewTarget,
  documentBlocksOf,
} from "../../../src/document-editor/blocks/block-assets";
export { documentBodyModel } from "../../../src/managed/document-embeds";
export { DocumentEmbed } from "../../../src/managed/figures/document-embed";
export { figureRequest } from "../../../src/managed/figures/diagram-figure";
export { BLOCK_ASSET_LABELS } from "../../../src/document-editor/blocks/block-asset-views";
