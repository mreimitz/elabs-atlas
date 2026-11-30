/** Types for model.mjs (DG-472: the figure model `atlas-figure/1`). */
export type Axis = "x" | "y" | "z";
export type FaceWord = "up" | "front" | "side";
export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

export type FigureMark = { face: FaceWord } & (
  | { line: [Vec2, Vec2] }
  | { rrect: [number, number, number, number]; r?: number }
  | { circle: number; at: Vec2 }
);

export type FigureSolid = {
  axis?: Axis;
  span: Vec2;
  crease?: number;
  marks?: FigureMark[];
  repeat?: { count: number; step: Vec3 };
} & (
  | { rrect: [number, number, number, number]; r?: number }
  | { circle: number; at: Vec2 }
  | { polygon: Vec2[] }
);

export type FigureState = {
  move?: Vec3;
  turn?: { about: Vec3; axis: Axis; degrees: number };
};

export type FigurePart = {
  id: string;
  mounts?: { on: string; from: FaceWord | Vec3 };
  solids: FigureSolid[];
  tone?: "edge" | "mid" | "lo";
  states?: Record<string, FigureState>;
  on?: {
    hover?: string;
    click?: string | { to: string; hold: number };
  };
  clock?: "tween" | "spring";
};

export type Figure = {
  model: "atlas-figure/1";
  intro: "stack" | "draw" | "none";
  hero: string | string[];
  parts: FigurePart[];
  dense?: boolean;
};

export type FigureFinding = {
  code:
    | "type"
    | "unknown-field"
    | "required"
    | "bound"
    | "limit"
    | "duplicate"
    | "mounting"
    | "hero"
    | "family"
    | "states"
    | "mark"
    | "dense";
  /** The field, from the body's root: `figure.parts[2].mounts.on`. */
  path: string;
  /** Begins with `path`. */
  message: string;
};

export declare const FIGURE_MODEL: "atlas-figure/1";
export declare const FIGURE_LIMITS: Readonly<{
  parts: 24;
  solids: 80;
  states: 4;
  marks: 32;
  family: readonly [2, 12];
  repeat: readonly [2, 24];
  polygon: readonly [3, 64];
  hold: readonly [0, 5000];
  dense: 16;
  coordinate: 1000;
  degrees: 360;
}>;
export declare const FIGURE_WORDS: Readonly<{
  intro: readonly ["stack", "draw", "none"];
  from: readonly ["up", "front", "side"];
  axis: readonly ["x", "y", "z"];
  tone: readonly ["edge", "mid", "lo"];
  clock: readonly ["tween", "spring"];
  face: readonly ["up", "front", "side"];
  event: readonly ["hover", "click"];
}>;
/** Every finding for a figure body; an empty list means a valid model. */
export declare function validateFigure(
  figure: unknown,
  options?: { path?: string },
): FigureFinding[];
/** The solids a valid figure draws, repeats counted. */
export declare function figureSolidCount(figure: Figure): number;
/** The marks a valid figure draws. */
export declare function figureMarkCount(figure: Figure): number;
