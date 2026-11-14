/**
 * DG-141 step 5: how the shared document renderer draws for the surface it is on. The reading
 * page uses the default, `READING_DISPLAY`: the internal audience, every figure, story and part
 * read when it nears its scroll area, and the page's theme. The print view of an export
 * (`../document-export/print-view.tsx`) provides another one: `audience: "customer"` for a
 * customer export (every internal mark draws nothing, figures and element cards leave internal
 * elements out, DG-138's `customerSource`), `eager` (every read starts at once: a print surface
 * has no viewport to near), a fixed `theme` (paper is light), and `track`, which is handed each
 * read and draw so the print view can wait until every one has settled before it lays out pages.
 * `paper` leaves out what only works on screen (element cards' links and "More" button), and
 * `includedText` is how an included document's text is shown (a customer print filters it as the
 * Markdown export does, `customer-text.ts`).
 */
import { createContext, useContext } from "react";
import {
  observeNear,
  scrollRoot,
  type FigureAudience,
  type FigureSurface,
  type FigureTheme,
} from "./figure-renderer";
import type { IncludedText } from "./document-include";

export interface FigureDisplay {
  /** Who the drawing is for; `customer` leaves everything internal out. */
  readonly audience: FigureAudience;
  /** Start every read and draw at once instead of when it nears the viewport. */
  readonly eager: boolean;
  /** The theme figures are drawn in; absent: the page's theme. */
  readonly theme?: FigureTheme;
  /** The surface figures sit on: `dark` inside a dark band or quote (`whitepaper-blocks.tsx`). */
  readonly surface?: FigureSurface;
  /** Handed every read and draw this surface starts. */
  readonly track?: (work: Promise<unknown>) => void;
  /** Drawn for paper: nothing that only works on screen (links, buttons, clamped text). */
  readonly paper?: boolean;
  /** How an included document's text is shown; absent: as it is cut. */
  readonly includedText?: (text: IncludedText) => IncludedText;
}

export const READING_DISPLAY: FigureDisplay = {
  audience: "internal",
  eager: false,
};

export const FigureDisplayContext =
  createContext<FigureDisplay>(READING_DISPLAY);

export function useFigureDisplay(): FigureDisplay {
  return useContext(FigureDisplayContext);
}

/** Runs `start` when `element` nears its scroll area, or at once when `eager`; returns the stop. */
export function startNear(
  element: Element,
  start: () => void,
  eager: boolean,
): () => void {
  if (eager) {
    start();
    return () => undefined;
  }
  return observeNear(element, start, { root: scrollRoot(element) });
}
