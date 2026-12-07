/** DG-534: board boxes on the screen, for every layer drawn over the canvas at constant size. */
import type { CSSProperties } from "react";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import type { ViewTransform } from "../view-transform";

/** A board box on the screen, `pad` px larger on every side, on whole pixels: lines stay sharp. */
export function onScreen(box: Rect, t: ViewTransform, pad = 0): Rect {
  const x = Math.round(box.x * t.k + t.x - pad);
  const y = Math.round(box.y * t.k + t.y - pad);
  return {
    x,
    y,
    w: Math.round((box.x + box.w) * t.k + t.x + pad) - x,
    h: Math.round((box.y + box.h) * t.k + t.y + pad) - y,
  };
}

/** The style that puts an absolute element on `rect`; null hides it without unmounting it. */
export function place(rect: Rect | null): CSSProperties {
  if (!rect) return { visibility: "hidden" };
  return {
    transform: `translate(${rect.x}px, ${rect.y}px)`,
    width: rect.w,
    height: rect.h,
  };
}
