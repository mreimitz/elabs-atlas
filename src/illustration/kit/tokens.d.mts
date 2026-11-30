/** Types for tokens.mjs (the illustration contract's design constants). */
/** The seven colour roles every drawing names. */
export type PaletteToken =
  "ink" | "ink-faint" | "paper" | "wash" | "shade" | "accent" | "accent-2";
/** DG-471: the three line tones of a line figure. */
export type LineToken = "ink-edge" | "ink-mid" | "ink-mark";
/** DG-471: the side tone of a solid accent hero, one step darker than accent. */
export type SideToken = "accent-side";
export type Token = PaletteToken | LineToken | SideToken;
export declare const TOKENS: readonly Token[];
export declare const THEMES: Readonly<
  Record<"light" | "dark" | "print", Readonly<Record<PaletteToken, string>>>
>;
export declare const LINE_THEMES: Readonly<
  Record<"light" | "dark" | "print", Readonly<Record<LineToken, string>>>
>;
export declare const SIDE_THEMES: Readonly<
  Record<"light" | "dark" | "print", Readonly<Record<SideToken, string>>>
>;
export declare const STROKE: Readonly<{
  detail: 0.75;
  hairline: 1;
  emphasis: 1.5;
}>;
export declare const STROKE_WEIGHTS: readonly number[];
/** DG-471: the line profile's identifier, its thin weight and its four weights. */
export declare const LINE_PROFILE: "atlas-line/1";
export declare const THIN_STROKE: 0.5;
export declare const LINE_STROKE_WEIGHTS: readonly number[];
export declare function strokeWeightsOf(
  profile?: string | null,
): readonly number[];
/** DG-471: the profiles the kit draws and the audits know (not the hosted build enum). */
export declare const REGISTERED_PROFILES: readonly string[];
export declare const LINE_TONES: readonly (LineToken | SideToken)[];
export declare const LINE_LOOK: Readonly<{
  face: "paper";
  outline: 1;
  edge: "ink-edge";
  mark: "ink-mark";
  seam: 0.75;
  plate: readonly [number, number];
  fit: number;
  fits: readonly [number, number];
  solids: number;
  details: readonly string[];
}>;
export declare const LINE_HEROES: Readonly<
  Record<
    "accent-line" | "dark-line" | "solid-accent",
    Readonly<{ line: Token; faces?: Readonly<{ top: Token; side: Token }> }>
  >
>;
export declare const DEFAULT_HERO: "accent-line";
export declare const PLANNED_HEROES: readonly string[];
export declare const HERO_DRAWINGS: readonly string[];
export declare function weightWords(
  weights: readonly number[],
  joiner: "or" | "and",
): string;
export declare const GRID: number;
export declare const RADIUS: number;
export declare const CELL: number;
export declare const LEVEL: number;
export declare const SLAB: number;
export declare const DROP: number;
export declare const DOT_PITCH: number;
export declare const DOT_R: number;
export declare const CLEARANCE: number;
export declare const ARROW: Readonly<{
  length: number;
  half: number;
  doubleHalf: number;
}>;
export declare const DOUBLE_OFFSET: number;
export declare const FONT: Readonly<{
  family: string;
  size: number;
  small: number;
  subjectWeight: number;
  advance: number;
}>;
export declare const LIMITS: Readonly<{ bytes: number; elements: number }>;
export declare function paint(token: Token | "none" | null | undefined): string;
export declare function themeCss(theme: "light" | "dark" | "print"): string;
export declare const MOTION_MODES: readonly ["none", "reveal", "step", "loop"];
export declare const CLOCK: Readonly<{ fast: 160; step: 480; hold: 720 }>;
export declare const MOTION_LIMITS: Readonly<{ steps: 8; perStep: 2 }>;
