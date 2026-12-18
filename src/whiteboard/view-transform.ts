/**
 * DG-533: the read-only board view's camera: a pan offset and a zoom, kept by the view and never
 * written to the source. A board point `p` is drawn at `p * k + (x, y)` on screen. Pure, so fit,
 * pan, wheel zoom and pinch are tested without a browser.
 */
import type { Point, Rect } from "../spec/whiteboard-source.mjs";

export interface ViewTransform {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
/** One step of the zoom keys and of the zoom control, in the editor and the view alike. */
export const ZOOM_STEP = 1.25;
/** Screen pixels kept free around a fitted board. */
export const FIT_PADDING = 32;

export const IDENTITY: ViewTransform = Object.freeze({ x: 0, y: 0, k: 1 });

export function clampZoom(k: number): number {
  if (!Number.isFinite(k)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
}

/** The transform that shows all of `rect` centred in a `width` by `height` viewport. */
export function fitTransform(
  rect: Rect | null,
  width: number,
  height: number,
  padding = FIT_PADDING,
): ViewTransform {
  if (!rect || width <= 0 || height <= 0)
    return { x: width / 2, y: height / 2, k: 1 };
  const room = (size: number) => Math.max(size - padding * 2, 1);
  const k = clampZoom(Math.min(room(width) / rect.w, room(height) / rect.h, 1));
  return {
    x: width / 2 - (rect.x + rect.w / 2) * k,
    y: height / 2 - (rect.y + rect.h / 2) * k,
    k,
  };
}

/**
 * DG-539: the camera of a walkthrough step: `rect`, which holds the step's own margin, fills the
 * viewport. Unlike a fitted board, a small one is drawn larger than its size.
 */
export function stageTransform(
  rect: Rect,
  width: number,
  height: number,
): ViewTransform {
  const k = clampZoom(Math.min(width / rect.w, height / rect.h));
  return {
    x: width / 2 - (rect.x + rect.w / 2) * k,
    y: height / 2 - (rect.y + rect.h / 2) * k,
    k,
  };
}

/** `t` moved by a screen distance. */
export function panBy(t: ViewTransform, dx: number, dy: number): ViewTransform {
  return { x: t.x + dx, y: t.y + dy, k: t.k };
}

/** `t` zoomed by `factor`, the board point under the screen point `at` staying put. */
export function zoomAt(
  t: ViewTransform,
  at: Point,
  factor: number,
): ViewTransform {
  const k = clampZoom(t.k * factor);
  const bx = (at.x - t.x) / t.k;
  const by = (at.y - t.y) / t.k;
  return { x: at.x - bx * k, y: at.y - by * k, k };
}

/** The zoom factor of one wheel step (`deltaY` in pixels; up zooms in). */
export function wheelFactor(deltaY: number): number {
  return Math.exp(-Math.max(-100, Math.min(100, deltaY)) * 0.002);
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});

/**
 * The transform of a two-finger gesture: `start` was the transform when the fingers touched at
 * `a0` and `b0`; they are now at `a1` and `b1`. The zoom follows the fingers' spread and the
 * board point under their first midpoint follows the midpoint (pan and pinch at once).
 */
export function pinchTransform(
  start: ViewTransform,
  a0: Point,
  b0: Point,
  a1: Point,
  b1: Point,
): ViewTransform {
  const d0 = distance(a0, b0);
  const k = clampZoom(d0 > 0 ? (start.k * distance(a1, b1)) / d0 : start.k);
  const m0 = middle(a0, b0);
  const m1 = middle(a1, b1);
  const bx = (m0.x - start.x) / start.k;
  const by = (m0.y - start.y) / start.k;
  return { x: m1.x - bx * k, y: m1.y - by * k, k };
}

/** The SVG `transform` attribute of `t`, rounded so a test and the walk read it exactly. */
export function transformAttribute(t: ViewTransform): string {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return `translate(${r(t.x)} ${r(t.y)}) scale(${r(t.k)})`;
}

/**
 * DG-534 (D2c-2): the camera that brings `rect` into view for the outline's pick. Unchanged when
 * the rectangle is already wholly in view (inside the padding); otherwise centred at the same
 * zoom, or fitted when it is larger than the viewport at this zoom.
 */
export function revealTransform(
  t: ViewTransform,
  rect: Rect,
  width: number,
  height: number,
  padding = FIT_PADDING,
): ViewTransform {
  const left = t.x + rect.x * t.k;
  const top = t.y + rect.y * t.k;
  const right = left + rect.w * t.k;
  const bottom = top + rect.h * t.k;
  if (
    left >= padding &&
    top >= padding &&
    right <= width - padding &&
    bottom <= height - padding
  )
    return t;
  if (rect.w * t.k > width - 2 * padding || rect.h * t.k > height - 2 * padding)
    return fitTransform(rect, width, height, padding);
  return {
    x: width / 2 - (rect.x + rect.w / 2) * t.k,
    y: height / 2 - (rect.y + rect.h / 2) * t.k,
    k: t.k,
  };
}

/** A camera glide's frame at `t` (0 to 1), eased with `--ease-standard`'s shape. */
export function glideAt(
  from: ViewTransform,
  to: ViewTransform,
  t: number,
): ViewTransform {
  if (t >= 1) return to;
  const e = 1 - (1 - t) ** 3;
  return {
    x: from.x + (to.x - from.x) * e,
    y: from.y + (to.y - from.y) * e,
    k: from.k + (to.k - from.k) * e,
  };
}
