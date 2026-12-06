// DG-467 and DG-468: one module graph for scripts/tests/frameless-canvas.test.mjs — the dark
// canvas entry's dialect, style and live canvas, plus the marketecture sheet, the embed frame
// rules, the figure cache key and the figure inputs.
export * from "./dark-canvas-entry";
export { SheetNode } from "../../../src/nodes/marketecture/text-nodes";
export {
  designDiagramFrame,
  documentDrawsFrame,
  paperCard,
  resolveDiagramFrame,
  webDropsGround,
  withoutGround,
} from "../../../src/managed/figures/diagram-frame";
export { figureRequest } from "../../../src/managed/figures/diagram-figure";
export { figureKey } from "../../../src/managed/figures/figure-renderer";
export { figureInputs } from "../../../src/managed/figures/offscreen-figure";
export { figureAttributes } from "../../../src/managed/document-embeds";
