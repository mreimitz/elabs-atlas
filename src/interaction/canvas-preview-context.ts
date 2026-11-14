import { createContext, useContext } from "react";

/** Preview interactions are limited to pan, zoom and explicitly opened details. */
export const CanvasPreviewContext = createContext(false);
export const useCanvasPreview = () => useContext(CanvasPreviewContext);
