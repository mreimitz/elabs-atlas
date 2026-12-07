import type { Point, Rect } from "./whiteboard-source.mjs";

export type WhiteboardStrokeFit =
  | { type: "line"; from: Point; to: Point; box: Rect }
  | { type: "arrow"; from: Point; to: Point; head: [Point, Point]; box: Rect }
  | { type: "rectangle" | "ellipse" | "triangle" | "diamond"; box: Rect };

export declare const WHITEBOARD_ASSIST_ERROR_RATIO: 0.06;

/** The fit uses the same coordinate space as the supplied tuples. A line's extent may be zero on one axis. */
export declare function fitWhiteboardStroke(
  points: readonly (readonly number[])[],
): WhiteboardStrokeFit | null;
