// DG-569: one module graph for the embedded-picture tests (`design-own-theme-embeds.test.mjs`):
// the figure pipeline, the slide embeds, the live canvas, the canvas scene and the Web hero.
export { designOverrides } from "../../../src/catalog/design-overrides";
export { ContentArtworkContext } from "../../../src/catalog/content-artwork";
export { setCatalogSession } from "../../../src/catalog/catalog-source";
export {
  createFigureRenderer,
  figureKey,
} from "../../../src/managed/figures/figure-renderer";
export { drawFigure } from "../../../src/managed/figures/offscreen-figure";
export { mountLiveCanvas } from "../../../src/managed/figures/live-canvas-mount";
export {
  replaceFigureRenderer,
  useFigure,
} from "../../../src/managed/figures/render-figure";
export { FigureDisplayContext } from "../../../src/managed/figures/figure-display";
export { drawSlideEmbeds } from "../../../src/story-player/slide/slide-embed-figures";
export { createDiagramAdapter } from "../../../src/story-player/adapters/diagram";
export { DocumentationMarkdown } from "../../../src/documentation/documentation-markdown";
export { bodyExtensionsOf } from "../../../src/managed/use-document-references";
export { webLayoutExtension } from "../../../src/managed/document-web/web-layout-extension";
export { readerWebLayoutExtension } from "../../../src/managed/document-web/masthead-extension";
export { printSources } from "../../../src/story-player/print/print-route";
export { ThemeProvider } from "@elabs-ai/components-tokens";
export { TooltipProvider } from "@elabs-ai/components-ui";
