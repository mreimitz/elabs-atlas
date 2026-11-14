// DG-138 step 6: one module graph for the customer omission and the figure renderer it feeds.
export * from "../../../src/viewer/customer-omission";
export { compileText } from "../../../src/state/compile-text";
export { layoutDiagram } from "../../../src/layout/layout-from-spec";
export { normalizeArch, parseArchYaml } from "../../../src/spec/dialect";
export {
  audienceSource,
  drawFigure,
  figureInputs,
  storyOfSource,
} from "../../../src/managed/figures/offscreen-figure";
export { visualLensOf } from "../../../src/visual/visual-live-canvas";
export {
  createFigureRenderer,
  FigureDrawError,
  FigureUnsupportedError,
  unsupportedFigure,
} from "../../../src/managed/figures/figure-renderer";
export {
  figureKey,
  replaceFigureRenderer,
  useFigure,
  useFigureStory,
} from "../../../src/managed/figures/render-figure";
export { FigureDisplayContext } from "../../../src/managed/figures/figure-display";
