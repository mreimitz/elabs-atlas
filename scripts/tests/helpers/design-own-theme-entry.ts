// DG-569: one module graph for the own-theme picture tests (`design-own-theme-art.test.mjs`).
export {
  contentDesignPieces,
  designArtUrl,
  designOverrides,
  designPictureUrl,
  designPieceRetired,
} from "../../../src/catalog/design-overrides";
export { ContentArtworkContext } from "../../../src/catalog/content-artwork";
export { resolveArtSource } from "../../../src/managed/document-export/designs/page-art";
export { artUrl } from "../../../src/illustration/inline/art-source";
export { setCatalogSession } from "../../../src/catalog/catalog-source";
export {
  decorationIssues,
  serverIssues,
} from "../../../src/managed/markdown-document-workspace";
export { retiredSlugs } from "../../../src/managed/retired-artwork";
export { createBodyExtensions } from "../../../src/managed/use-document-references";
export { DocumentationMarkdown } from "../../../src/documentation/documentation-markdown";
