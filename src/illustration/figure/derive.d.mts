/** Types for derive.mjs (DG-472 milestone 3: the still of a figure model). */
import type { FigureFinding } from "./model.mjs";

export declare const FIGURE_SCALE: 2.4;
export declare const FIGURE_SEGMENTS: 72;
export declare const FIGURE_TONES: Readonly<{
  edge: "ink-edge";
  mid: "ink-mid";
  lo: "ink-mark";
}>;
export declare const FIGURE_FAMILY: "figure";

/** A derivation refusal: one of the validator's findings, or `code: "derive"`. */
export type StillFinding =
  FigureFinding | { code: "derive"; path: string; message: string };

export type StillOptions = {
  /** The still's accessible name (an illustration file's own `title`). Required. */
  title: string;
  /** The hero drawing (`accent-line`, `dark-line` or `solid-accent`); the kit's default when left out. */
  hero?: string;
  source?: string | null;
};

export type Still =
  | { ok: true; findings: []; svg: string; meta: Record<string, unknown> }
  | { ok: false; findings: StillFinding[] };

export declare function deriveStill(
  figure: unknown,
  options: StillOptions,
): Still;

/** A model part's pose for `figureSolids`: a move then a turn, in model units. */
export type FigurePose = {
  move?: [number, number, number];
  turn?: {
    about: [number, number, number];
    axis: "x" | "y" | "z";
    degrees: number;
  };
};

/** A figure body checked and prepared for drawing (shared with frames.mjs; not a public API). */
export type FigureContext = {
  ok: true;
  findings: [];
  figure: Record<string, unknown>;
  cam: unknown;
  ids: string[];
  index: Map<string, number>;
  heroIds: Set<string>;
  copiesOf: Map<string, unknown[]>;
  solidsOf: Map<string, unknown[]>;
  object: number[];
  children: Map<string, string[]>;
  carried: (id: string) => string[];
};

export declare function figureContext(
  figure: unknown,
): FigureContext | { ok: false; findings: StillFinding[] };

export declare function figureSolids(
  ctx: FigureContext,
  id: string,
  pose?: FigurePose,
): unknown[];

export declare function figureParts(
  ctx: FigureContext,
  options?: { drawn?: string[]; solidsOf?: Map<string, unknown[]> },
): { parts: unknown[]; lineTones: Record<string, string> };

export declare function drawFigure(
  ctx: FigureContext,
  parts: unknown[],
  lineTones: Record<string, string>,
  options: {
    title: string;
    hero?: string;
    source?: string | null;
    poses?: Record<string, [number, number, number]>[];
    plate?: unknown;
    heroless?: boolean;
    what: string;
  },
): Still;
