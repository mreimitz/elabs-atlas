import { createContext } from "react";

/** The shared inspector's navigation slot. The Web reader keeps its own position/figure
 * model and renders it here, beside Comments, rather than reserving space inside the prose. */
export const DocumentNavigationContext = createContext<{
  target: HTMLElement | null;
  onPick: () => void;
} | null>(null);
