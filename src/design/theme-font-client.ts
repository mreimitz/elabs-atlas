/**
 * DG-549: where a theme's stored font files are read from.
 *
 * A theme names each font file by its content (`file: sha256:<hash>`); the store answers the
 * file's bytes at `/api/catalog/design-font/<hash>.<ext>`, an immutable address a surface's
 * `@font-face` can cite (drawing them is part 2 of DG-549). The extension follows the stored
 * file's media type, so a caller that does not know it yet asks `GET /api/v1/theme-fonts`.
 */
import { themeFontExtension } from "../spec/theme-font-rules.mjs";

const FONT_REF = /^sha256:([a-f0-9]{64})$/;

/**
 * The drawing address of a stored font file, for `@font-face`'s `src`; null when `font` is no
 * `sha256:<hash>` or `mediaType` is no WOFF2, TrueType or OpenType type.
 */
export function themeFontSrc(font: string, mediaType: string): string | null {
  const hash = FONT_REF.exec(font)?.[1];
  const extension = themeFontExtension(mediaType);
  return hash && extension
    ? `/api/catalog/design-font/${hash}.${extension}`
    : null;
}

/** The `format()` hint `@font-face` takes for a stored font's media type; null when unknown. */
export function themeFontFaceFormat(mediaType: string): string | null {
  const extension = themeFontExtension(mediaType);
  if (extension === "woff2") return "woff2";
  if (extension === "ttf") return "truetype";
  if (extension === "otf") return "opentype";
  return null;
}

/** Where a stored font file is read with a session (`GET /api/v1/theme-fonts`). */
export function themeFontReadPath(font: string): string {
  return `/api/v1/theme-fonts?font=${encodeURIComponent(font)}`;
}
