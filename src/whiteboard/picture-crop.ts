/**
 * DG-536: where a cropped picture stands. An image object's box shows `crop`, a window inside the
 * picture in fractions of it (`whiteboard-source.mjs`); without one the box shows all of it. As for
 * a whole picture, the window keeps its shape: it is fitted into the box and centred there.
 *
 * Pure and React free: the tile draws with it, and the editor's crop mode moves the window with it.
 */
import { MIN_SIZE, type ResizeHandle } from "../spec/whiteboard-geometry.mjs";
import type { Point, Rect } from "../spec/whiteboard-source.mjs";

/** A picture's own size; only its proportions matter. */
export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/** In board units: the whole picture, and the window of it that is shown. */
export interface CropView {
  readonly whole: Rect;
  readonly window: Rect;
}

const round = (value: number, steps: number) =>
  Math.round(value * steps) / steps || 0;
const clamp = (value: number, least: number, most: number) =>
  Math.min(most, Math.max(least, value));

/** Where the picture and its window stand for an image of `box` that shows `crop`. */
export function cropView(
  box: Rect,
  crop: Rect | undefined,
  size: PictureSize,
): CropView {
  const part = crop ?? { x: 0, y: 0, w: 1, h: 1 };
  // A picture that names no size of its own fills the box with its window.
  const width = size.width > 0 ? size.width : box.w / part.w;
  const height =
    size.width > 0 && size.height > 0 ? size.height : box.h / part.h;
  const k = Math.min(box.w / (part.w * width), box.h / (part.h * height));
  const whole = { w: width * k, h: height * k };
  const window = { w: part.w * whole.w, h: part.h * whole.h };
  const x = box.x + (box.w - window.w) / 2;
  const y = box.y + (box.h - window.h) / 2;
  return {
    whole: { x: x - part.x * whole.w, y: y - part.y * whole.h, ...whole },
    window: { x, y, ...window },
  };
}

/** The window moved by `delta`, kept inside the picture. */
export function movedWindow({ whole, window }: CropView, delta: Point): Rect {
  return {
    ...window,
    x: clamp(window.x + delta.x, whole.x, whole.x + whole.w - window.w),
    y: clamp(window.y + delta.y, whole.y, whole.y + whole.h - window.h),
  };
}

/** The window with the edges `handle` holds moved by `delta`: inside the picture, never flat. */
export function sizedWindow(
  { whole, window }: CropView,
  handle: ResizeHandle,
  delta: Point,
): Rect {
  const edges = (
    at: number,
    size: number,
    from: number,
    all: number,
    by: number,
    first: boolean,
    last: boolean,
  ): [number, number] => {
    const least = Math.min(MIN_SIZE, size, all);
    if (first) {
      const start = clamp(at + by, from, at + size - least);
      return [start, at + size - start];
    }
    return [at, last ? clamp(size + by, least, from + all - at) : size];
  };
  const [x, w] = edges(
    window.x,
    window.w,
    whole.x,
    whole.w,
    delta.x,
    handle.includes("w"),
    handle.includes("e"),
  );
  const [y, h] = edges(
    window.y,
    window.h,
    whole.y,
    whole.h,
    delta.y,
    handle.includes("n"),
    handle.includes("s"),
  );
  return { x, y, w, h };
}

/** What the board stores for a window: the object's box, and its crop (null: the whole picture). */
export function storedCrop({ whole, window }: CropView): {
  box: Rect;
  crop: Rect | null;
} {
  const part = (at: number, size: number, from: number, all: number) => {
    const start = clamp(round((at - from) / all, 1e4), 0, 0.9999);
    const span = clamp(round(size / all, 1e4), 0.0001, round(1 - start, 1e4));
    return [start, span] as const;
  };
  const [x, w] = part(window.x, window.w, whole.x, whole.w);
  const [y, h] = part(window.y, window.h, whole.y, whole.h);
  return {
    box: {
      x: round(window.x, 100),
      y: round(window.y, 100),
      w: Math.max(0.01, round(window.w, 100)),
      h: Math.max(0.01, round(window.h, 100)),
    },
    crop: w === 1 && h === 1 ? null : { x, y, w, h },
  };
}
