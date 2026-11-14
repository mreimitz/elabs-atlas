/**
 * The surface an illustration figure is drawn on: `dark` when a document draws it on a dark
 * band or quote (`offscreen-figure.tsx` provides it from the figure request), so the figure's
 * free-standing text is drawn in paper (`render-scene.ts` `labelInk`). Default: a light page.
 */
import { createContext } from "react";

export type IllustrationSurface = "light" | "dark";

export const IllustrationSurfaceContext =
  createContext<IllustrationSurface>("light");
