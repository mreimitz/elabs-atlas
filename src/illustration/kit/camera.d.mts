/** Types for camera.mjs (the flat and isometric cameras). */
export type Matrix = [number, number, number, number, number, number];
export type Point = [number, number];
export type WorldPoint = [number, number, number];
export type Face = "top" | "left" | "right";

export interface Camera {
  readonly kind: "flat" | "iso";
  readonly grid?: number;
  readonly cell?: number;
  readonly level?: number;
  place(at: readonly number[], what?: string): WorldPoint;
  span(value: number, what?: string): number;
  point(at: readonly number[]): WorldPoint;
  project(world: readonly number[]): Point;
  planeMatrix(face: Face, origin: readonly number[]): Matrix;
}

export declare function flat(options?: { grid?: number }): Camera;
export declare function iso(options?: {
  cell?: number;
  level?: number;
}): Camera;
export declare const IDENTITY: Readonly<Matrix>;
export declare function applyMatrix(m: readonly number[], p: Point): Point;
export declare function multiply(
  outer: readonly number[],
  inner: readonly number[],
): Matrix;
export declare function fit(
  points: Point[],
  width: number,
  height: number,
  pad?: number,
): {
  scale: number;
  offset: Point;
  box: { minX: number; minY: number; maxX: number; maxY: number };
  matrix: Matrix;
};
