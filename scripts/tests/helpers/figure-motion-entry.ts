// One module graph for DG-285's figure-to-diagram motion test: the reader's side of the figure
// return (which starts the motion) and the motion itself.
export {
  FIGURE_MOTION_MS,
  FIGURE_MOTION_SLOT,
  FIGURE_MOTION_WAIT_MS,
} from "../../../src/managed/figure-motion";
export { useFigureReturnSource } from "../../../src/managed/figure-return-source";
export {
  currentFigureReturn,
  forgetFigureReturns,
} from "../../../src/interaction/figure-return";
export { updateExternalDocument } from "../../../src/state/external-documents";
export { managedPath } from "../../../src/state/managed-path";
export { setManagedRoutes } from "../../../src/routes/use-hash";
export { StrictMode, createElement, act, useRef } from "react";
export { createRoot } from "react-dom/client";
