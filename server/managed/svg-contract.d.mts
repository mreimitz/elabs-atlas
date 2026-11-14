/** Types of svg-contract.mjs: the SVG rules shared by uploads, illustration files and the client (DG-183). */

export declare const SVG_NAMESPACE: string;
export declare const XLINK_NAMESPACE: string;
export declare const SVG_LIMITS: Readonly<Record<string, number>>;
export declare const SVG_ELEMENTS: readonly string[];
export declare const SVG_PRESENTATION_ATTRIBUTES: readonly string[];
export declare const SVG_ATTRIBUTES: readonly string[];
export declare const SVG_NAMESPACED_ATTRIBUTES: Readonly<
  Record<string, readonly string[]>
>;
export declare const SVG_VALUE_FUNCTIONS: readonly string[];
export declare const ILLUSTRATION_TOKENS: readonly string[];
export declare const ILLUSTRATION_ATTRIBUTES: Readonly<Record<string, RegExp>>;
export declare const ILLUSTRATION_MOTIONS: readonly (
  "draw" | "flow" | "pulse"
)[];
export declare const FIGURE_LIMITS: Readonly<{
  maxChars: number;
  maxElements: number;
  maxStyleBlocks: number;
}>;
export declare const FIGURE_ANIMATION_ELEMENTS: readonly string[];
export declare const FIGURE_ANIMATION_ATTRIBUTES: readonly string[];
export declare const FIGURE_ANIMATABLE: readonly string[];
export declare const FIGURE_STYLE_PROPERTIES: readonly string[];
export declare const FIGURE_STYLE_FUNCTIONS: readonly string[];
/** Reason code → the sentence a refusal shows. */
export declare const SVG_REASONS: Readonly<Record<string, string>>;

export declare class SvgRefusal extends Error {
  constructor(reason: string);
  reason: string;
  /** Where in the text the check stopped, when known. */
  offset: number | undefined;
}

export interface SvgCheckOptions {
  /** The rules of a drawing inside an illustration file: animation and a stylesheet admitted. */
  figure?: boolean;
}

/** Throws `SvgRefusal`; returns the `data-part` ids in document order. */
export declare function assertSvgText(
  text: string,
  options?: SvgCheckOptions,
): { parts: string[] };

export type SvgCheck =
  | { ok: true; parts: string[] }
  | { ok: false; reason: string; message: string; offset: number };

export declare function checkSvgText(
  text: string,
  options?: SvgCheckOptions,
): SvgCheck;

/** `[property, value]`, the property lower-cased. */
export type StyleDeclaration = [string, string];
export interface StyleRule {
  selectors: string[];
  declarations: StyleDeclaration[];
}
export interface StyleKeyframes {
  name: string;
  frames: { stops: string[]; declarations: StyleDeclaration[] }[];
}
export interface FigureStyle {
  keyframes: StyleKeyframes[];
  rules: StyleRule[];
}

export declare function parseFigureStyle(
  text: string,
): { ok: true; sheet: FigureStyle } | { ok: false };

/** The scoped stylesheet text for one drawing, built from the parsed sheet. */
export declare function serializeFigureStyle(
  sheet: FigureStyle,
  scope: string,
): string;
