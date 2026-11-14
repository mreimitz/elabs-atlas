/**
 * DG-327: the id a new theme takes from its name. Stories, documents and diagrams name a theme
 * by this id (`theme: <id>`), so it follows the theme schema's rule: a lower-case letter first,
 * then lower-case letters, digits and dashes, at most 64 characters. The server checks it again
 * and refuses an id another theme already uses.
 */
export const THEME_ID_MAX = 64;
export const THEME_NAME_MAX = 80;
export const THEME_ID_PATTERN = /^[a-z][a-z0-9-]*$/;

/** "Acme Brand 2026" -> "acme-brand-2026"; "Café" -> "cafe"; "2026" -> "" (no letter to start). */
export function themeIdFromName(name: string): string {
  const id = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, THEME_ID_MAX)
    .replace(/-+$/, "");
  return THEME_ID_PATTERN.test(id) ? id : "";
}
