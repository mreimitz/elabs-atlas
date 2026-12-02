// DG-476: one module graph for scripts/tests/illustration-figure-embed-display.test.mjs — an
// embed's figure display: its attributes, the figure cache key and the override of the text.
export { figureAttributes } from "../../../src/managed/document-embeds";
export {
  figureKey,
  displayKey,
} from "../../../src/managed/figures/figure-renderer";
export { withFigureDisplay } from "../../../src/managed/figures/figure-display-override";
