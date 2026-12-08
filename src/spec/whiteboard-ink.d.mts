import type { Brush, Point } from "./whiteboard-source.mjs";

/** Coordinates are relative to the stroke's stored `at` point when read from source. */
export type InkPoint = [x: number, y: number, pressure?: number];

export interface ErasableStroke {
  id: string;
  at: Point;
  /** Accepts the normalized source's checked number-array representation. */
  points: readonly (readonly number[])[];
  brush?: Brush;
  width?: number;
}

export declare const WHITEBOARD_INK_POINT_LIMIT: 2000;
export declare function inkReach(stroke: {
  brush?: Brush;
  width?: number;
}): number;
export declare function simplifyInkPoints(
  samples: readonly (readonly number[])[],
): InkPoint[];
export declare function inkOutline(
  points: readonly (readonly number[])[],
  brush?: Brush,
  width?: number,
): string;
export declare function eraseWhiteboardStrokes(
  strokes: readonly ErasableStroke[],
  path: readonly Point[],
  radius: number,
): string[];
