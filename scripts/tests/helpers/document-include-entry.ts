// One module graph for DG-142's document includes, so a part reader installed through
// `replacePartReader` (and a renderer through `replaceFigureRenderer`) is the one the rendered
// includes read.
export {
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
export { INCLUDE_NOTES } from "../../../server/managed/document-includes.mjs";
export {
  documentBodyModel,
  documentEmbeds,
} from "../../../src/managed/document-embeds";
export { documentBodyExtension } from "../../../src/managed/document-embeds-extension";
export {
  bodyExtensionsOf,
  createBodyExtensions,
} from "../../../src/managed/use-document-references";
export {
  assetSourceKey,
  includedAssetSource,
} from "../../../src/managed/document-asset-images-extension";
export { DocumentEmbed } from "../../../src/managed/figures/document-embed";
export {
  DocumentInclude,
  IncludeHost,
  IncludeLayoutContext,
  cutFailure,
  cutIncluded,
  includeBlock,
  includeInputs,
  includeOutcome,
  isDocumentInclude,
  replaceIncludeParser,
} from "../../../src/managed/figures/document-include";
export {
  INCLUDE_PROVENANCE_LABELS,
  IncludeProvenance,
  IncludedPassage,
  escapeCloses,
  provenanceStatus,
} from "../../../src/managed/figures/include-provenance";
export { DOCUMENT_EMBED_LABELS } from "../../../src/managed/figures/embed-placeholder";
export { figureHref } from "../../../src/managed/figures/diagram-figure";
export { replacePartReader } from "../../../src/managed/figures/part-content";
export { partContentOf } from "../../../src/managed/figures/part-content-load";
export { replaceFigureRenderer } from "../../../src/managed/figures/render-figure";
export { DocumentationMarkdown } from "../../../src/documentation/documentation-markdown";
export {
  includedWebLayoutExtension,
  webLayoutExtension,
} from "../../../src/managed/document-web/web-layout-extension";
