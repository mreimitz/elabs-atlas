// DG-569: one module graph for the own-theme surface tests (`design-own-theme-surfaces.test.mjs`):
// the Insert menu, the cover logo, the figure loads and the revision previews.
export {
  designArtUrl,
  designOverrides,
} from "../../../src/catalog/design-overrides";
export { ContentArtworkContext } from "../../../src/catalog/content-artwork";
export { setCatalogSession } from "../../../src/catalog/catalog-source";
export { documentToolGroups } from "../../../src/document-editor/document-tools";
export {
  CoverLogo,
  coverLogoMarker,
} from "../../../src/managed/document-export/designs/cover-logo";
export { loadFigureMarks } from "../../../src/nodes/illustration/figure-loads";
export { RevisionFrameDefault } from "../../../src/managed/revision-body";
export { useContentArtwork } from "../../../src/catalog/content-artwork";
