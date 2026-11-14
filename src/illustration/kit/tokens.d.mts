/** Types for tokens.mjs (the illustration contract's design constants). */
export type Token =
  "ink" | "ink-faint" | "paper" | "wash" | "shade" | "accent" | "accent-2";
export declare const TOKENS: readonly Token[];
export declare const THEMES: Readonly<
  Record<"light" | "dark" | "print", Readonly<Record<Token, string>>>
>;
export declare const STROKE: Readonly<{
  detail: 0.75;
  hairline: 1;
  emphasis: 1.5;
}>;
export declare const STROKE_WEIGHTS: readonly number[];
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
