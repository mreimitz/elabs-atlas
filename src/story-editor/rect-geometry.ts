/**
 * DG-327 step 1b: the pure geometry of a rectangle drag, resize and nudge, in frame units (a
 * slide's 1920 × 1080 canvas px, or a page's 0..1 shares). No React, no DOM and no source
 * text: `RectLayer` (rect-layer.tsx) turns pointer and key events into these calls, and the
 * caller decides what a committed rectangle writes. Extracted unchanged from the DG-225 box
 * layer (box-layer.tsx), with the minimum size a parameter instead of a constant, and a nudge
 * that may resize (Alt and an arrow key) as the design editors do.
 *
 * Imports types only, so Node's type stripping runs it in the unit tests as it is.
 */
import type { SnapAxisMode, SnapRect } from "../story/slide-snap";

/** A drag handle: the whole rectangle (`move`) or one of its eight edges and corners. */
export type RectHandle =
  "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

/** The eight resize handles, clockwise from the top-left corner. */
export const RESIZE_HANDLES: readonly Exclude<RectHandle, "move">[] = [
  "nw",
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
];

/** The pointer cursor over each handle. */
export const HANDLE_CURSOR: Readonly<Record<RectHandle, string>> = {
  move: "move",
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
};

/** One of a rectangle's four values. */
export type RectKey = keyof SnapRect;

/** How each axis moves for a handle (`snapBox`'s modes). */
export function axisModes(handle: RectHandle): {
  x: SnapAxisMode;
  y: SnapAxisMode;
} {
  if (handle === "move") return { x: "move", y: "move" };
  return {
    x: handle.includes("w") ? "start" : handle.includes("e") ? "end" : "none",
    y: handle.includes("n") ? "start" : handle.includes("s") ? "end" : "none",
  };
}

/**
 * The proposed rectangle for a pointer delta (frame units), before snapping. A resize never
 * makes a side shorter than `minSize`; the opposite edge stays where it was.
 */
export function proposeRect(
  start: SnapRect,
  handle: RectHandle,
  dx: number,
  dy: number,
  minSize: number,
): SnapRect {
  const modes = axisModes(handle);
  const next = { ...start };
  for (const [axis, size, d] of [
    ["x", "w", dx],
    ["y", "h", dy],
  ] as const) {
    const mode = modes[axis];
    if (mode === "move") next[axis] = start[axis] + d;
    else if (mode === "end") next[size] = Math.max(minSize, start[size] + d);
    else if (mode === "start") {
      const size2 = Math.max(minSize, start[size] - d);
      next[axis] = start[axis] + start[size] - size2;
      next[size] = size2;
    }
  }
  return next;
}

/** Keeps a rectangle inside `bounds`; reports which axes it had to change. */
export function keepInside(
  rect: SnapRect,
  bounds: SnapRect,
  handle: RectHandle,
): { rect: SnapRect; moved: { x: boolean; y: boolean } } {
  const modes = axisModes(handle);
  const next = { ...rect };
  const moved = { x: false, y: false };
  for (const [axis, size] of [
    ["x", "w"],
    ["y", "h"],
  ] as const) {
    const lo = bounds[axis];
    const hi = bounds[axis] + bounds[size];
    const before = { ...next };
    const mode = modes[axis];
    if (mode === "move") {
      next[size] = Math.min(next[size], hi - lo);
      next[axis] = Math.min(Math.max(next[axis], lo), hi - next[size]);
    } else if (mode === "start" && next[axis] < lo) {
      next[size] -= lo - next[axis];
      next[axis] = lo;
    } else if (mode === "end" && next[axis] + next[size] > hi) {
      next[size] = hi - next[axis];
    }
    moved[axis] = before[axis] !== next[axis] || before[size] !== next[size];
  }
  return { rect: next, moved };
}

/** The values a drop with this handle changes: a move `x y`, a resize its edges' values. */
export function changedKeys(handle: RectHandle): RectKey[] {
  if (handle === "move") return ["x", "y"];
  const keys: RectKey[] = [];
  if (handle.includes("w")) keys.push("x", "w");
  if (handle.includes("e")) keys.push("w");
  if (handle.includes("n")) keys.push("y", "h");
  if (handle.includes("s")) keys.push("h");
  return keys;
}

/**
 * A keyboard nudge by (`dx`, `dy`) frame units: a move shifts the rectangle and keeps it inside
 * `bounds`; a resize (`resize` true) grows or shrinks its right and bottom edges, never below
 * `minSize` nor past `bounds`. Returns the next rectangle and the values it changed.
 */
export function nudgeRect(
  rect: SnapRect,
  dx: number,
  dy: number,
  options: { resize: boolean; bounds: SnapRect; minSize: number },
): { rect: SnapRect; keys: RectKey[] } {
  const { resize, bounds, minSize } = options;
  if (!resize) {
    const moved = keepInside(
      { ...rect, x: rect.x + dx, y: rect.y + dy },
      bounds,
      "move",
    ).rect;
    return { rect: moved, keys: ["x", "y"] };
  }
  const handle: RectHandle = dx !== 0 ? "e" : "s";
  const grown = proposeRect(rect, handle, dx, dy, minSize);
  return {
    rect: keepInside(grown, bounds, handle).rect,
    keys: dx !== 0 ? ["w"] : ["h"],
  };
}
