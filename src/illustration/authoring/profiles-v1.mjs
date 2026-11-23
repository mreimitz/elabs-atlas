/** Explicit opt-in profile: the drawing paints with the screen tokens of the theme in use
 * (`BRAND_SCREEN_VARIABLES`). Radius is the published 0.25rem at the canonical 16px build-time
 * root, not a live CSS length. Runtime CSS variables choose the active theme; a standalone file
 * falls back to the hex values its build was given (DG-358, toolkit 1.1.0: the caller passes the
 * theme's values, `src/themes/drawing-palette.mjs`). `BRAND_LIGHT` and `BRAND_DARK` are only the
 * defaults without one: the neutral default component theme's values of those tokens.
 */
import { parseSvg, walk } from "../kit/svg.mjs";
import { serialize } from "../kit/scene.mjs";
import {
  BRAND_DARK,
  BRAND_LIGHT,
  BRAND_PROFILE,
  BRAND_SCREEN_VARIABLES,
  readFilePalette,
} from "../kit/file-palette.mjs";

// The brand palette is data of the file format and lives with it (no imports there), so a theme
// module can read it without the renderer (DG-358).
export { BRAND_DARK, BRAND_LIGHT, BRAND_PROFILE, BRAND_SCREEN_VARIABLES };

export const PROFILE_ATTRIBUTE = "data-illustration-profile";
export const PROFILE_RADIUS = Object.freeze({
  "atlas-legacy/1": 4,
  "atlas-brand/1": 4,
});
export function brandScreenTokens(dark) {
  const fallback = dark ? BRAND_DARK : BRAND_LIGHT;
  return Object.fromEntries(
    Object.entries(BRAND_SCREEN_VARIABLES).map(([key, variable]) => [
      key,
      `var(--${variable}, ${fallback[key]})`,
    ]),
  );
}
/** Profile serialization adjusts only fallbacks/closed marker after the native renderer. */
export function applyBuildProfile(svg, profile) {
  if (profile !== BRAND_PROFILE) return svg;
  const root = parseSvg(svg);
  root.attrs[PROFILE_ATTRIBUTE] = BRAND_PROFILE;
  walk(root, (node) => {
    for (const key of ["fill", "stroke", "color"]) {
      const value = node.attrs[key];
      if (typeof value !== "string") continue;
      node.attrs[key] = value.replace(
        /^var\(--(ink-faint|accent-2|ink|paper|wash|shade|accent), #[0-9A-Fa-f]{6}\)$/,
        (_, token) => `var(--${token}, ${BRAND_LIGHT[token]})`,
      );
    }
  });
  return `${serialize(root)}\n`;
}

const FALLBACK =
  /(\s(?:fill|stroke|color)=")var\(--(ink-faint|accent-2|ink|paper|wash|shade|accent), #[0-9A-Fa-f]{6}\)"/g;

/**
 * DG-358 (toolkit 1.1.0): `svg` with every token fallback (`var(--role, #RRGGBB)` in a fill,
 * stroke or color) set to `palette`'s value for that role. A text replacement after the native
 * renderer and the profile, so every other byte stays as built: the palette the file already
 * carries gives back the same text.
 */
export function applyFilePalette(svg, palette) {
  const colours = readFilePalette(palette);
  return svg.replace(
    FALLBACK,
    (_, attribute, token) => `${attribute}var(--${token}, ${colours[token]})"`,
  );
}
