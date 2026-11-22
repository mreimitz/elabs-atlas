// One module graph for the DG-377 wiring tests: the live preview, its contexts, the text store
// and the part reader must be the instances the rendered page and its includes read.
export { ThemeProvider } from "@elabs-ai/components-tokens";
export { appThemes, LIGHT_THEME } from "../../../src/themes/app-theme";
export {
  LivePreview,
  PreviewReferencesContext,
  WebPresentationContext,
} from "../../../src/managed/markdown-document-workspace";
export { markdownTextActions } from "../../../src/managed/editing/use-managed-editing";
export { managedPath } from "../../../src/state/managed-path";
export { setManagedRoutes } from "../../../src/routes/use-hash";
export { replacePartReader } from "../../../src/managed/figures/part-content";
export { partContentOf } from "../../../src/managed/figures/part-content-load";
export { replaceFigureRenderer } from "../../../src/managed/figures/render-figure";
export {
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
export { deriveWebMenu } from "../../../src/managed/document-web/web-menu";
export { outlineOf } from "../../../src/managed/document-web/web-outline";
export { documentArchetype } from "../../../src/managed/document-web/archetype";
export { stopsOf } from "../../../src/managed/document-web/web-outline";
export { targetOf } from "../../../src/managed/document-web/web-section-menu";
