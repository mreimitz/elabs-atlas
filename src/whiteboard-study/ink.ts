/**
 * DG-532 study (candidate A): pen ink and the eraser, as pure board-unit maths. No React, no DOM.
 *
 * A stroke is stored the DG-533 way: an `at` origin in board units and `points` relative to it,
 * every number with at most two decimals (invariant 1). A point carries a third value, the pen
 * pressure, only when the pointer reported a real one (a pen); mouse and touch strokes store
 * `[x, y]` pairs. `brush` and `width` are written only when they differ from DG-533's defaults
 * (`pen`, 2), and the colour is a role (invariant 7).
 *
 * The eraser removes whole strokes: every stroke whose drawn line comes within the eraser's
 * radius of the eraser's path.
 */
import {
  isBoxed,
  objectById,
  removeObjects,
  round2,
  type Whiteboard,
  type WbBox,
  type WbColorRole,
  type WbInk,
  type WbInkPoint,
  type WbPoint,
} from "./model";

export type WbBrush = NonNullable<WbInk["brush"]>;

export const INK_BRUSHES: readonly WbBrush[] = ["pen", "marker", "highlighter"];
export const DEFAULT_BRUSH: WbBrush = "pen";
/** DG-533's default stroke width, board units. */
export const DEFAULT_INK_WIDTH = 2;
/** The study's point cap per stroke (a proposal for DG-535; it records the measured need). */
export const MAX_INK_POINTS = 2000;
/** The eraser's radius in screen pixels; the editor divides by the zoom. */
export const ERASER_RADIUS_PX = 8;
/** A new point is kept only this many screen pixels from the last kept one. */
export const MIN_POINT_SPACING_PX = 1.5;

/** How each brush draws: the line width factor and the opacity (study values for DG-535). */
export const BRUSH_LOOK: Record<WbBrush, { scale: number; opacity: number }> = {
  pen: { scale: 1, opacity: 1 },
  marker: { scale: 2.5, opacity: 0.9 },
  highlighter: { scale: 6, opacity: 0.35 },
};

/** The next brush for Shift+D. */
export function nextBrush(brush: WbBrush): WbBrush {
  return INK_BRUSHES[(INK_BRUSHES.indexOf(brush) + 1) % INK_BRUSHES.length]!;
}

/** One sampled pointer position in board units, with the pressure when a pen reported one. */
export interface InkSample {
  x: number;
  y: number;
  pressure?: number;
}

/**
 * Adds a sample to a stroke in progress unless it is closer than `minSpacing` board units to the
 * last kept one. Returns false when the stroke is at `MAX_INK_POINTS`.
 */
export function appendSample(
  samples: InkSample[],
  next: InkSample,
  minSpacing: number,
): boolean {
  if (samples.length >= MAX_INK_POINTS) return false;
  const last = samples.at(-1);
  if (last && Math.hypot(next.x - last.x, next.y - last.y) < minSpacing)
    return true;
  samples.push(next);
  return true;
}

/** The stroke as a DG-533 ink object: `at` is the first sample, points are relative to it. */
export function buildInk(
  id: string,
  samples: readonly InkSample[],
  options: { brush?: WbBrush; width?: number; color?: WbColorRole } = {},
): WbInk | null {
  const first = samples[0];
  if (!first) return null;
  const at = { x: round2(first.x), y: round2(first.y) };
  const withPressure = samples.some((s) => s.pressure !== undefined);
  const points = samples.map((s): WbInkPoint => {
    const x = round2(s.x - at.x);
    const y = round2(s.y - at.y);
    return withPressure ? [x, y, round2(s.pressure ?? 0.5)] : [x, y];
  });
  // A click without a move still leaves a dot: a stroke needs a second point to draw.
  if (points.length === 1) points.push([...points[0]!] as WbInkPoint);
  const brush = options.brush ?? DEFAULT_BRUSH;
  const width = round2(options.width ?? DEFAULT_INK_WIDTH);
  return {
    id,
    type: "ink",
    at,
    points,
    ...(brush !== DEFAULT_BRUSH ? { brush } : {}),
    ...(width !== DEFAULT_INK_WIDTH ? { width } : {}),
    ...(options.color ? { color: options.color } : {}),
  };
}

/** The drawn line width of a stroke, board units. */
export function inkLineWidth(ink: WbInk): number {
  return (
    (ink.width ?? DEFAULT_INK_WIDTH) *
    BRUSH_LOOK[ink.brush ?? DEFAULT_BRUSH].scale
  );
}

/** The stroke's points in absolute board units. */
export function inkAbsolute(ink: WbInk): WbPoint[] {
  return ink.points.map(([x, y]) => ({ x: ink.at.x + x, y: ink.at.y + y }));
}

/** The box the drawn stroke covers (its line width included), board units. */
export function inkBounds(ink: WbInk): WbBox {
  const half = inkLineWidth(ink) / 2;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const [x, y] of ink.points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return {
    x: round2(ink.at.x + left - half),
    y: round2(ink.at.y + top - half),
    w: round2(right - left + 2 * half),
    h: round2(bottom - top + 2 * half),
  };
}

/** An SVG path through the points, shifted by (dx, dy). */
export function inkPath(
  points: readonly (readonly number[])[],
  dx = 0,
  dy = 0,
): string {
  return points
    .map(
      ([x, y], i) =>
        `${i === 0 ? "M" : "L"}${round2(x! + dx)},${round2(y! + dy)}`,
    )
    .join("");
}

function pointToSegment(p: WbPoint, a: WbPoint, b: WbPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t =
    length === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length),
        );
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function cross(o: WbPoint, a: WbPoint, b: WbPoint): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** The shortest distance between segments ab and cd (0 when they cross). */
export function segmentDistance(
  a: WbPoint,
  b: WbPoint,
  c: WbPoint,
  d: WbPoint,
): number {
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  if (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  )
    return 0;
  return Math.min(
    pointToSegment(a, c, d),
    pointToSegment(b, c, d),
    pointToSegment(c, a, b),
    pointToSegment(d, a, b),
  );
}

/**
 * Whether the eraser moving from `from` to `to` with `radius` (board units) touches the stroke:
 * its distance to any drawn segment is within the radius plus half the line width.
 */
export function eraserTouches(
  ink: WbInk,
  from: WbPoint,
  to: WbPoint,
  radius: number,
): boolean {
  const reach = radius + inkLineWidth(ink) / 2;
  const box = inkBounds(ink);
  if (
    Math.max(from.x, to.x) < box.x - radius ||
    Math.min(from.x, to.x) > box.x + box.w + radius ||
    Math.max(from.y, to.y) < box.y - radius ||
    Math.min(from.y, to.y) > box.y + box.h + radius
  )
    return false;
  const points = inkAbsolute(ink);
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1] ?? a;
    if (segmentDistance(a, b, from, to) <= reach) return true;
  }
  return false;
}

/** The IDs of every ink stroke in `objects` the eraser's move touches, in list order. */
export function strokesUnderEraser(
  objects: readonly { id: string; type: string }[],
  from: WbPoint,
  to: WbPoint,
  radius: number,
): string[] {
  return objects
    .filter(
      (object): object is WbInk =>
        object.type === "ink" &&
        eraserTouches(object as WbInk, from, to, radius),
    )
    .map((object) => object.id);
}

/**
 * The box an object covers on the board: its own box, or a stroke's drawn bounds. Null for
 * objects without one (connectors, groups).
 */
export function objectBounds(board: Whiteboard, id: string): WbBox | null {
  const object = objectById(board, id);
  if (!object) return null;
  if (isBoxed(object)) return object.box;
  return object.type === "ink" ? inkBounds(object) : null;
}

/** No stroke drawn dimmed: the eraser's state between gestures. */
export const NOTHING_DIMMED: ReadonlySet<string> = new Set();

/**
 * How an eraser gesture ends. Releasing removes every stroke it touched, as one edit; cancelling
 * (Escape, a second finger, a lost pointer) leaves the board exactly as it was. Either way no
 * stroke stays dimmed. `removed` lists what the board lost, in list order, for the retired IDs.
 */
export function endErase(
  board: Whiteboard,
  hits: ReadonlySet<string>,
  how: "release" | "cancel",
): { board: Whiteboard; dimmed: ReadonlySet<string>; removed: string[] } {
  if (how === "cancel" || hits.size === 0)
    return { board, dimmed: NOTHING_DIMMED, removed: [] };
  const removed = board.objects
    .filter((object) => hits.has(object.id))
    .map((object) => object.id);
  return {
    board: removeObjects(board, removed),
    dimmed: NOTHING_DIMMED,
    removed,
  };
}
