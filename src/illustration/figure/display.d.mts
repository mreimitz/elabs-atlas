/** Types for display.mjs (DG-476 M1: a figure model's style and hero drawing). */
export type FigureStyle = "line" | "accent" | "dots" | "pencil" | "walls";
export type FigureHero = "accent-line" | "dark-line";
export interface FigureDisplay {
  style: FigureStyle;
  hero: FigureHero;
}
export declare const FIGURE_STYLES: readonly FigureStyle[];
export declare const SHADER_STYLES: readonly ("dots" | "pencil" | "walls")[];
export declare const FIGURE_HEROES: readonly FigureHero[];
export declare const DEFAULT_FIGURE_STYLE: "line";
export declare const DEFAULT_FIGURE_HERO: "accent-line";
export declare const ACCENT_HERO: "solid-accent";
export declare const DEFAULT_DISPLAY: Readonly<FigureDisplay>;
export declare function isFigureStyle(style: unknown): style is FigureStyle;
export declare function isFigureHero(hero: unknown): hero is FigureHero;
export declare function isShaderStyle(
  style: unknown,
): style is "dots" | "pencil" | "walls";
export declare function resolveDisplay(
  file?: Partial<Record<"style" | "hero", unknown>> | null,
  override?: Partial<Record<"style" | "hero", unknown>> | null,
): FigureDisplay;
export declare function stillHero(
  display?: Partial<Record<"style" | "hero", unknown>> | null,
): "dark-line" | "solid-accent" | undefined;
