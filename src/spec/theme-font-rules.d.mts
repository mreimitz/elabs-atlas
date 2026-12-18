/** Types of theme-font-rules.mjs (DG-549): the font files a theme's typefaces may name. */
export type ThemeFontFormat = "woff2" | "ttf" | "otf";
export type ThemeFontMediaType = "font/woff2" | "font/ttf" | "font/otf";
export type TypefaceWeight =
  100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;
export type TypefaceStyle = "normal" | "italic";

export declare const THEME_FONT_MEDIA_TYPES: Readonly<
  Record<ThemeFontFormat, ThemeFontMediaType>
>;
export declare const THEME_FONT_FORMATS: readonly ThemeFontFormat[];
export declare const MAX_THEME_FONT_BYTES: number;
export declare const INLINE_THEME_FONT_BYTES: number;
export declare const MAX_TYPEFACE_FILES: number;
export declare const MAX_TYPEFACES: number;
export declare const TYPEFACE_WEIGHTS: readonly TypefaceWeight[];
export declare const TYPEFACE_STYLES: readonly TypefaceStyle[];
export declare const MAX_TYPEFACE_SOURCE: number;
export declare const MAX_TYPEFACE_LICENCE: number;
export declare function themeFontFormat(
  mediaType: unknown,
): ThemeFontFormat | null;
export declare function themeFontExtension(
  mediaType: unknown,
): ThemeFontFormat | null;
export declare function sniffFontType(
  bytes: unknown,
): ThemeFontMediaType | null;
export declare const FONT_HEADER_BYTES: number;
export declare function fontHeaderProblem(
  head: Uint8Array,
  length: number,
): string | null;
export declare function fontStructureProblem(bytes: Uint8Array): string | null;
export declare function checkFontBytes(
  bytes: unknown,
):
  | { mediaType: ThemeFontMediaType; problem?: undefined }
  | { problem: string; mediaType?: undefined };
