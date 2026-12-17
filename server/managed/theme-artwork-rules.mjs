/**
 * The pictures a theme's artwork may hold (DG-328, widened by DG-551): formats, kinds and size
 * limits. Pure and import-free, so the server, the theme schema, the MCP design tool, the
 * Design area and the artwork splice (src/spec/artwork-splice.mjs) share one answer.
 *
 * - Formats: SVG and PNG, since DG-551 also JPEG and WebP.
 * - Kinds (`artwork.<slug>.kind`): what a piece is for. A logo, an icon or an element is at most
 *   512 KiB; a background or a photo at most 8 MiB. A piece without a kind is an element, which
 *   is what every piece stored before DG-551 is. An SVG is at most 512 KiB whatever its kind.
 *   The kind is not `family` (the DG-178 word for a piece's look: streak, swoosh).
 * - Counts: a theme's own text holds at most 400 pieces; a theme with everything it inherits
 *   resolves at most 600.
 */
export const THEME_ARTWORK_MEDIA_TYPES = Object.freeze({
  svg: "image/svg+xml",
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
});
export const THEME_ARTWORK_FORMATS = Object.freeze(
  Object.keys(THEME_ARTWORK_MEDIA_TYPES),
);
/** The file extension a piece's picture is served under, by format. */
export const THEME_ARTWORK_EXTENSIONS = Object.freeze({
  svg: "svg",
  png: "png",
  jpeg: "jpg",
  webp: "webp",
});

/** A media type's format, or null when a theme holds no such picture. */
export const themeArtworkFormat = (mediaType) =>
  THEME_ARTWORK_FORMATS.find(
    (format) => THEME_ARTWORK_MEDIA_TYPES[format] === mediaType,
  ) ?? null;
/** The extension a media type is served under, or null for another type. */
export const themeArtworkExtension = (mediaType) =>
  THEME_ARTWORK_EXTENSIONS[themeArtworkFormat(mediaType)] ?? null;

export const THEME_ARTWORK_KINDS = Object.freeze([
  "logo",
  "icon",
  "element",
  "background",
  "photo",
]);
/** The kind of a piece that names none. */
export const DEFAULT_THEME_ARTWORK_KIND = "element";

/** The most bytes of an SVG of any kind, and of a logo, an icon or an element. */
export const SMALL_THEME_ARTWORK_BYTES = 512 * 1024;
/** The most bytes of any stored picture: a background or a photo. */
export const MAX_THEME_ARTWORK_BYTES = 8 * 1024 * 1024;
const LARGE_KINDS = new Set(["background", "photo"]);

/** The most bytes a picture of `format` may have as a piece of `kind`. */
export const themeArtworkLimit = (format, kind = DEFAULT_THEME_ARTWORK_KIND) =>
  format !== "svg" && LARGE_KINDS.has(kind)
    ? MAX_THEME_ARTWORK_BYTES
    : SMALL_THEME_ARTWORK_BYTES;

/** The most pieces a theme's own text holds. */
export const MAX_THEME_ARTWORK_PIECES = 400;
/** The most pieces a theme resolves to with everything it inherits. */
export const MAX_EFFECTIVE_ARTWORK_PIECES = 600;
