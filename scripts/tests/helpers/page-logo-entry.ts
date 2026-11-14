// One module graph for the page logo's test (DG-338): the product and project pages, the shared
// profile glyph, the link layer the hosted app hands its surfaces, and the stores and client seam
// they read through.
export { ProductReadingPage } from "../../../src/managed/product/product-page";
export { default as ProjectPage } from "../../../src/managed/project/project-page";
export { ProfileGlyph } from "../../../src/managed/profile/profile-picture";
export { managedDocumentActions } from "../../../src/managed/document-store";
export {
  markdownTextActions,
  markdownTextStore,
} from "../../../src/managed/editing/use-managed-editing";
export { configureManaged } from "../../../src/managed/store";
export { setStorageAccount } from "../../../src/managed/account-storage";
export { assetPicture } from "../../../src/managed/profile/version-picture";
export { provideLinkLayer } from "../../../src/interaction/surface-link";
export { AtlasAwareLink } from "../../../src/links/atlas-aware-link";
export { setManagedRoutes } from "../../../src/routes/use-hash";
export { clearPageCache } from "../../../src/managed/page-cache";
