// DG-328 D1: one module graph for the document design zones' unit tests
// (`document-design-zones.test.mjs`).
export {
  ZONE_DEFAULT_SIZE,
  loadPublishedDocumentDesign,
  readDocumentDesignsSection,
  zonePlacement,
  loadDocumentTheme,
  zonePlacements,
} from "../../../src/managed/document-export/designs/zones";
export {
  bandArtStyle,
  chapterPlacements,
  everyPagePlacements,
  coverPlacements,
  decorationMarker,
  decorationStyle,
  insertChapterArt,
  readDecoration,
} from "../../../src/managed/document-export/designs/page-art";
export {
  DOCUMENT_DESIGNS,
  documentDesign,
} from "../../../src/managed/document-export/designs";
export {
  designOverrides,
  designPlacementsOf,
} from "../../../src/catalog/design-overrides";
export { setCatalogSession } from "../../../src/catalog/catalog-source";
export { ManagedApiError } from "../../../src/managed/client";
export { coverFields } from "../../../src/managed/document-export/cover-fields";
