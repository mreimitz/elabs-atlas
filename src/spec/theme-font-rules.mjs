/**
 * The font files a theme's `typefaces` may name (DG-549): formats, limits, weights and styles,
 * and the checks a file's own bytes must pass. Pure and import-free, so the server, the theme
 * schema, the MCP design tool, the bundle and the resolution share one answer.
 *
 * - Formats: WOFF2, TrueType and OpenType, told apart by the file's first four bytes, never by
 *   its name or a declared type.
 * - Size: at most 8 MiB a file; one sent inline over MCP at most 512 KiB.
 * - A family holds 1 to 16 files, one per weight (100 to 900) and style (normal, italic).
 */
export const THEME_FONT_MEDIA_TYPES = Object.freeze({
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
});
export const THEME_FONT_FORMATS = Object.freeze(
  Object.keys(THEME_FONT_MEDIA_TYPES),
);
/** The most bytes of one font file. */
export const MAX_THEME_FONT_BYTES = 8 * 1024 * 1024;
/** The most bytes of a font file sent inline (base64) over MCP. */
export const INLINE_THEME_FONT_BYTES = 512 * 1024;
/** The most files one family holds, and the most families a theme's own text names. */
export const MAX_TYPEFACE_FILES = 16;
export const MAX_TYPEFACES = 16;
export const TYPEFACE_WEIGHTS = Object.freeze([
  100, 200, 300, 400, 500, 600, 700, 800, 900,
]);
export const TYPEFACE_STYLES = Object.freeze(["normal", "italic"]);
export const MAX_TYPEFACE_SOURCE = 300;
export const MAX_TYPEFACE_LICENCE = 2000;

/** A media type's format (`woff2`, `ttf`, `otf`), or null when a theme holds no such font. */
export const themeFontFormat = (mediaType) =>
  THEME_FONT_FORMATS.find(
    (format) => THEME_FONT_MEDIA_TYPES[format] === mediaType,
  ) ?? null;
/** The extension a font's media type is served under (the format's name), or null. */
export const themeFontExtension = (mediaType) => themeFontFormat(mediaType);

const u32 = (bytes, at) =>
  ((bytes[at] << 24) >>> 0) +
  (bytes[at + 1] << 16) +
  (bytes[at + 2] << 8) +
  bytes[at + 3];
const u16 = (bytes, at) => (bytes[at] << 8) + bytes[at + 1];
const startsWith = (bytes, text) =>
  bytes.length >= text.length &&
  [...text].every((char, at) => bytes[at] === char.charCodeAt(0));

/**
 * The media type `bytes` (a Uint8Array) say they are: `wOF2` is WOFF2, `OTTO` OpenType with
 * CFF outlines, `00 01 00 00` or `true` TrueType. Null for anything else.
 */
export function sniffFontType(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return null;
  if (startsWith(bytes, "wOF2")) return THEME_FONT_MEDIA_TYPES.woff2;
  if (startsWith(bytes, "OTTO")) return THEME_FONT_MEDIA_TYPES.otf;
  if (u32(bytes, 0) === 0x00010000 || startsWith(bytes, "true"))
    return THEME_FONT_MEDIA_TYPES.ttf;
  return null;
}

/** The most tables a font's directory may list before it is taken as broken. */
const MAX_SFNT_TABLES = 512;

/** How many leading bytes `fontHeaderProblem` reads: the store keeps this much at hand. */
export const FONT_HEADER_BYTES = 64;

/**
 * Null when a font file whose first bytes are `head` and whose whole length is `length` looks
 * whole for its type, else a sentence saying what is wrong. A light check of the header, not a
 * font parser: a WOFF2's length field equals the file's length; a TrueType or OpenType file
 * lists between 1 and 512 tables and its table directory fits in the file. Reads at most the
 * first `FONT_HEADER_BYTES`, so the store answers it without reading a file's body.
 */
export function fontHeaderProblem(head, length) {
  const type = sniffFontType(head);
  if (!type)
    return "The file is not a font: Atlas takes WOFF2, TrueType (.ttf) and OpenType (.otf) files.";
  if (type === THEME_FONT_MEDIA_TYPES.woff2) {
    if (length < 48 || head.length < 14 || u32(head, 8) !== length)
      return "The WOFF2 file is cut short or damaged: its header gives another length than the file has.";
    const tables = u16(head, 12);
    if (tables < 1 || tables > MAX_SFNT_TABLES)
      return "The WOFF2 file is damaged: its header lists no usable number of tables.";
    return null;
  }
  if (length < 12 || head.length < 6)
    return "The font file is cut short: it ends inside its header.";
  const tables = u16(head, 4);
  if (tables < 1 || tables > MAX_SFNT_TABLES)
    return "The font file is damaged: its header lists no usable number of tables.";
  if (12 + 16 * tables > length)
    return "The font file is cut short: its table directory runs past the end of the file.";
  return null;
}

/** `fontHeaderProblem` of a whole file's `bytes`. */
export const fontStructureProblem = (bytes) =>
  bytes instanceof Uint8Array
    ? fontHeaderProblem(bytes.subarray(0, FONT_HEADER_BYTES), bytes.length)
    : fontHeaderProblem(new Uint8Array(0), 0);

/**
 * The font `bytes` checked for a theme: `{ mediaType }`, or `{ problem }` with one plain
 * sentence (not a font, too large, damaged).
 */
export function checkFontBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 1)
    return { problem: "The font file is empty." };
  if (bytes.length > MAX_THEME_FONT_BYTES)
    return { problem: "The font file is larger than 8 MiB." };
  const mediaType = sniffFontType(bytes);
  const problem = fontStructureProblem(bytes);
  return problem ? { problem } : { mediaType };
}
