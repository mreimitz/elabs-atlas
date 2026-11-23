/** Types of file-palette.mjs (DG-324, DG-358). */
export { THEMES } from "./tokens.mjs";
type Palette = Readonly<
  Record<
    "ink" | "ink-faint" | "paper" | "wash" | "shade" | "accent" | "accent-2",
    string
  >
>;
export declare const PALETTE_ROLES: readonly (keyof Palette)[];
export declare function readFilePalette(value: unknown): Palette;
export declare const BRAND_PROFILE: "atlas-brand/1";
export declare const BRAND_LIGHT: Palette;
export declare const BRAND_DARK: Palette;
export declare const BRAND_SCREEN_VARIABLES: Palette;
