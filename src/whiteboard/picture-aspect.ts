/**
 * DG-540: the shape of a still picture of part of a board (`board-crop-picture.tsx`). Its own
 * small file, so a document figure knows its shape before the board's code loads.
 */
import type { Rect } from "../spec/whiteboard-source.mjs";

/** The narrowest picture: twice as tall as wide. */
export const MIN_ASPECT = 0.5;
/** The widest picture: four times as wide as tall. */
export const MAX_ASPECT = 4;
/** An empty board's picture, and a figure's before its board is read. */
export const EMPTY_ASPECT = 16 / 9;

/** The width-to-height ratio a picture of `box` takes. */
export function pictureAspect(box: Rect | null): number {
  if (!box || box.w <= 0 || box.h <= 0) return EMPTY_ASPECT;
  return Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, box.w / box.h));
}

/** The narrowest a picture in a short box gets, in pixels: below it, the box scrolls instead. */
export const LEAST_FIT_WIDTH = 240;

/**
 * The widest a picture of `box` may be to fit, whole, in a box `height` pixels high: the picker's
 * preview, which is as wide as its dialog, would otherwise draw the board taller than the box and
 * hide its lower part (DG-540 closing). Never narrower than `LEAST_FIT_WIDTH`; null while the
 * height is not known.
 */
export function pictureFitWidth(
  box: Rect | null,
  height: number | null,
): number | null {
  if (height === null || !(height > 0)) return null;
  return Math.max(LEAST_FIT_WIDTH, Math.floor(height * pictureAspect(box)));
}
