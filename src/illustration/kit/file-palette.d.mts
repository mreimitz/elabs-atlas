/** Types of file-palette.mjs (DG-324, DG-358, DG-471). */
export { THEMES } from "./tokens.mjs";
type Palette = Readonly<
  Record<
    "ink" | "ink-faint" | "paper" | "wash" | "shade" | "accent" | "accent-2",
    string
  >
>;
type LineRole = "ink-edge" | "ink-mid" | "ink-mark";
type LinePalette = Readonly<Record<LineRole, string>>;
export declare const PALETTE_ROLES: readonly (keyof Palette)[];
export declare const LINE_ROLES: readonly LineRole[];
export declare const LINE_SCREEN_VARIABLES: LinePalette;
export declare const LINE_THEMES: Readonly<
  Record<"light" | "dark" | "print", LinePalette>
>;
export declare const SIDE_ROLE: "accent-side";
export declare const SIDE_MIX: number;
export declare const SIDE_CSS: string;
export declare function sideTone(accent: string): string;
export declare const SIDE_THEMES: Readonly<
  Record<"light" | "dark" | "print", Readonly<Record<"accent-side", string>>>
>;
export declare function readFilePalette(
  value: unknown,
): Palette & Partial<LinePalette>;
export declare const BRAND_PROFILE: "atlas-brand/1";
export declare const BRAND_LIGHT: Palette;
export declare const BRAND_DARK: Palette;
export declare const BRAND_SCREEN_VARIABLES: Palette;
