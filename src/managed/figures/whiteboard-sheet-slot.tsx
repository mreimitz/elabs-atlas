/**
 * DG-540: where the code of a placed board comes from (`whiteboard-figure-sheet.tsx`), for the
 * figure and the lightbox alike, without importing it. The board's tiles draw placed diagrams
 * and charts, so even a dynamic import of the sheet from a figure would close a cycle of 39 files
 * (bound 35, `scripts/tests/core-ui-imports.test.mjs`). The entry (`src/main.tsx`) hands its
 * loader in with `provideWhiteboardSheet`, as it hands in a frame's renderer
 * (`nodes/frame-slot.ts`). Where no entry provided it, each one keeps its waiting block.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import type {
  WhiteboardFigureSheetProps,
  WhiteboardLightboxProps,
} from "./whiteboard-figure-sheet";

interface SheetModule {
  default: ComponentType<WhiteboardFigureSheetProps>;
  WhiteboardLightboxPicture: ComponentType<WhiteboardLightboxProps>;
}
type SheetLoader = () => Promise<SheetModule>;

let load: SheetLoader | undefined;
let Figure:
  LazyExoticComponent<ComponentType<WhiteboardFigureSheetProps>> | undefined;
let Lightbox:
  LazyExoticComponent<ComponentType<WhiteboardLightboxProps>> | undefined;

/** Called once by the entry with `() => import("./managed/figures/whiteboard-figure-sheet")`. */
export function provideWhiteboardSheet(loader: SheetLoader): void {
  load = loader;
  Figure = undefined;
  Lightbox = undefined;
}

/** The figure's drawing, loaded on first use; null where no entry provided it. */
export function whiteboardFigureSheet(): LazyExoticComponent<
  ComponentType<WhiteboardFigureSheetProps>
> | null {
  if (!load) return null;
  const from = load;
  return (Figure ??= lazy(from));
}

/** The lightbox's drawing, loaded on first use; null where no entry provided it. */
export function whiteboardLightboxPicture(): LazyExoticComponent<
  ComponentType<WhiteboardLightboxProps>
> | null {
  if (!load) return null;
  const from = load;
  return (Lightbox ??= lazy(() =>
    from().then((sheet) => ({ default: sheet.WhiteboardLightboxPicture })),
  ));
}
