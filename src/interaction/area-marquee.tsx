/**
 * DG-206 — Mark an area…: a rectangle on the sheet that stays until Escape. It is kept in sheet
 * (flow) coordinates and drawn inside the canvas's viewport element, so it pans and zooms with
 * the diagram. A rectangle is drawn by dragging with the right button on the empty sheet, or
 * with the primary button after "Mark an area…" was chosen; either ends in the menu with "Area"
 * as the target (`context-menu.tsx`). While it shows, it is an app layer (DG-186): Escape clears
 * it, and only it.
 */
import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { createStore } from "../state/create-store";
import { useLayer } from "../shell/layer-stack";
import type { SheetRect } from "./context-targets";

interface MarqueeState {
  /** The kept rectangle, in sheet coordinates. */
  area: SheetRect | null;
  /** The viewport element it is drawn in. */
  viewport: HTMLElement | null;
  /** "Mark an area…" was chosen: the next primary-button drag on the sheet draws it. */
  armed: boolean;
}

const marqueeStore = createStore<MarqueeState>({
  area: null,
  viewport: null,
  armed: false,
});

export const areaMarqueeActions = {
  /** Mark an area… was chosen: the next drag on the empty sheet draws the rectangle. */
  arm() {
    marqueeStore.set({ armed: true });
  },
  disarm() {
    if (marqueeStore.get().armed) marqueeStore.set({ armed: false });
  },
  isArmed: () => marqueeStore.get().armed,
  set(area: SheetRect, viewport: HTMLElement) {
    marqueeStore.set({ area, viewport, armed: false });
  },
  /** The rectangle while it is being dragged; nothing else changes. */
  preview(area: SheetRect, viewport: HTMLElement) {
    marqueeStore.set({ area, viewport });
  },
  clear() {
    marqueeStore.set({ area: null, viewport: null, armed: false });
  },
  current: () => marqueeStore.get(),
};

/** The viewport transform of a React Flow viewport element: zoom and offset. */
export function viewportTransform(viewport: HTMLElement): {
  zoom: number;
  x: number;
  y: number;
} {
  const matrix = new DOMMatrixReadOnly(getComputedStyle(viewport).transform);
  return { zoom: matrix.a || 1, x: matrix.e, y: matrix.f };
}

/** A client point as a sheet point (the viewport element's own coordinates). */
export function clientToSheet(
  viewport: HTMLElement,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const { zoom, x, y } = viewportTransform(viewport);
  const frame = (viewport.parentElement ?? viewport).getBoundingClientRect();
  return {
    x: (clientX - frame.left - x) / zoom,
    y: (clientY - frame.top - y) / zoom,
  };
}

/** The rectangle between two sheet points. */
export function rectBetween(
  a: { x: number; y: number },
  b: { x: number; y: number },
): SheetRect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

export const MARQUEE_LABELS = {
  marked: "Marked area",
} as const;

/** The marquee, drawn into the viewport it was made in. Mount once beside the canvas. */
export function AreaMarquee() {
  const { area, viewport } = useSyncExternalStore(
    marqueeStore.subscribe,
    marqueeStore.get,
  );
  const shown = area !== null && viewport?.isConnected === true;
  useLayer(shown, "area-marquee", areaMarqueeActions.clear);
  // The sheet it was drawn on is gone (another diagram, a closed pane): the area goes with it.
  useEffect(() => areaMarqueeActions.clear, []);
  if (!shown || !area || !viewport) return null;
  return createPortal(
    <div
      data-slot="area-marquee"
      role="img"
      aria-label={MARQUEE_LABELS.marked}
      className="pointer-events-none absolute z-[5] border-2 border-dashed border-warning bg-warning/10"
      style={{
        left: area.x,
        top: area.y,
        width: area.width,
        height: area.height,
      }}
    />,
    viewport,
  );
}
