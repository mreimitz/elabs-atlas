/** Types for camera.mjs (the flat, orthographic, isometric and 2:1 dimetric cameras). */
export type Matrix = [number, number, number, number, number, number];
export type Point = [number, number];
export type WorldPoint = [number, number, number];
export type Face = "top" | "left" | "right";

export interface Camera {
  readonly kind: "flat" | "iso" | "dimetric" | "orthographic";
  readonly grid?: number;
  readonly cell?: number;
  readonly level?: number;
  /** 3D cameras: degrees about z (45 puts the viewer on the +x, +y side). */
  readonly azimuth?: number;
  /** 3D cameras: degrees above the ground, above 0 and at most 90. */
  readonly elevation?: number;
  /** 3D cameras: screen pixels per world pixel across the view. */
  readonly scale?: number;
  /** 3D cameras: the direction to the viewer, largest component ±1. */
  readonly view?: Readonly<WorldPoint>;
  /** 3D cameras: the ground direction that runs screen right, largest component ±1. */
  readonly right?: Readonly<WorldPoint>;
  /** 3D cameras: the screen images of the world unit vectors. */
  readonly axes?: Readonly<{
    x: Readonly<Point>;
    y: Readonly<Point>;
    z: Readonly<Point>;
  }>;
  place(at: readonly number[], what?: string): WorldPoint;
  span(value: number, what?: string): number;
  point(at: readonly number[]): WorldPoint;
  project(world: readonly number[]): Point;
  planeMatrix(face: Face, origin: readonly number[]): Matrix;
}

export declare function flat(options?: { grid?: number }): Camera;
export declare const ISO_ELEVATION: number;
export declare function orthographic(options: {
  azimuth: number;
  elevation: number;
  scale?: number;
  cell?: number;
  level?: number;
  kind?: "iso" | "dimetric" | "orthographic";
}): Camera;
export declare function iso(options?: {
  cell?: number;
  level?: number;
}): Camera;
/** The elevation of the 2:1 view in degrees (its sine is 0.5). */
export declare const DIMETRIC_ELEVATION: number;
/** The 2:1 dimetric camera: azimuth 45, sine of the elevation 0.5, scale 1. */
export declare function dimetric(options?: {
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
