/** Types of theme-artwork-rules.mjs (DG-551): the pictures a theme's artwork may hold. */
export type ThemeArtworkFormat = "svg" | "png" | "jpeg" | "webp";
export type ThemeArtworkMediaType =
  "image/svg+xml" | "image/png" | "image/jpeg" | "image/webp";
export type ThemeArtworkKind =
  "logo" | "icon" | "element" | "background" | "photo";

export declare const THEME_ARTWORK_MEDIA_TYPES: Readonly<
  Record<ThemeArtworkFormat, ThemeArtworkMediaType>
>;
export declare const THEME_ARTWORK_FORMATS: readonly ThemeArtworkFormat[];
export declare const THEME_ARTWORK_EXTENSIONS: Readonly<
  Record<ThemeArtworkFormat, string>
>;
export declare function themeArtworkFormat(
  mediaType: unknown,
): ThemeArtworkFormat | null;
export declare function themeArtworkExtension(
  mediaType: unknown,
): string | null;
export declare const THEME_ARTWORK_KINDS: readonly ThemeArtworkKind[];
export declare const DEFAULT_THEME_ARTWORK_KIND: "element";
export declare const SMALL_THEME_ARTWORK_BYTES: number;
export declare const MAX_THEME_ARTWORK_BYTES: number;
export declare function themeArtworkLimit(
  format: ThemeArtworkFormat | null | undefined,
  kind?: ThemeArtworkKind,
): number;
export declare const MAX_THEME_ARTWORK_PIECES: number;
export declare const MAX_EFFECTIVE_ARTWORK_PIECES: number;
