// One module graph for DG-285's figure return test (A18): the return store, its canvas
// control and the reader's side.
export {
  FIGURE_RETURN_LABELS,
  FIGURE_RETURN_STATE,
  currentFigureReturn,
  forgetFigureReturns,
  returnToFigure,
} from "../../../src/interaction/figure-return";
export { FigureReturnControl } from "../../../src/interaction/figure-return-control";
export {
  figureSourceOf,
  figuresOf,
  returnedFigureLink,
  useFigureReturnSource,
} from "../../../src/managed/figure-return-source";
export { updateExternalDocument } from "../../../src/state/external-documents";
export { managedPath } from "../../../src/state/managed-path";
export { setManagedRoutes } from "../../../src/routes/use-hash";
export { ReactFlowProvider } from "../../../src/compat/flow";
export { StrictMode, createElement, act, useRef } from "react";
export { createRoot } from "react-dom/client";
