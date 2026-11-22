/**
 * DG-374 (RS-33 contract 2): what a figure knows about the Web block it stands in. Only the Web
 * presentation's block wrappers (`web-layout-extension.tsx`) provide it, so a figure anywhere
 * else (the Pages view, the PDF, the visual editor, a product or project page) reads `null` and
 * keeps today's drawing. `size` is set only on a block that is the figure itself (a top-level
 * diagram, story, element or image the author did not size): the figure reports its size class
 * there, and the block carries it as `data-size`, which the grid reads (`web-grid.css`).
 */
import { createContext, useContext } from "react";
import type { FigureTrack } from "./figure-rules";

export interface WebBlockFigure {
  /** The block's id (`diagram#0`). */
  block: string;
  /** The block's role (`diagram`, `gallery`, …). */
  role?: string;
  /** Reports the figure's size class to its block (`data-size`); absent when it does not own it. */
  size?: (track: FigureTrack | null) => void;
}

export const WebBlockContext = createContext<WebBlockFigure | null>(null);

/** The Web block a figure stands in; null outside the Web presentation. */
export function useWebBlock(): WebBlockFigure | null {
  return useContext(WebBlockContext);
}

/** The roles whose block is the figure itself. */
export const FIGURE_ROLES: ReadonlySet<string> = new Set([
  "diagram",
  "story",
  "element",
  "image",
]);

/** Whether an author sized the figure (`width`, `align` or `crop`): then their framing wins. */
export const authorSized = (attributes: {
  width?: string;
  align?: string;
  crop?: string;
}): boolean => Boolean(attributes.width || attributes.align || attributes.crop);
