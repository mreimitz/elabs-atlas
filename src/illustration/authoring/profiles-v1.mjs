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
  sideTone,
  LINE_SCREEN_VARIABLES,
  LINE_THEMES,
  readFilePalette,
} from "../kit/file-palette.mjs";

// The brand palette is data of the file format and lives with it (no imports there), so a theme
// module can read it without the renderer (DG-358).
export { BRAND_DARK, BRAND_LIGHT, BRAND_PROFILE, BRAND_SCREEN_VARIABLES };

export const PROFILE_ATTRIBUTE = "data-illustration-profile";
export const PROFILE_RADIUS = Object.freeze({
  "atlas-legacy/1": 4,
  "atlas-brand/1": 4,
  "atlas-line/1": 4,
});
export function brandScreenTokens(dark) {
  const fallback = dark ? BRAND_DARK : BRAND_LIGHT;
  // DG-471: the line tones paint the screen tokens their theme roles default to.
  const lines = dark ? LINE_THEMES.dark : LINE_THEMES.light;
  return Object.fromEntries([
    ...Object.entries(BRAND_SCREEN_VARIABLES).map(([key, variable]) => [
      key,
      `var(--${variable}, ${fallback[key]})`,
    ]),
    ...Object.entries(LINE_SCREEN_VARIABLES).map(([key, variable]) => [
      key,
      `var(--${variable}, ${lines[key]})`,
    ]),
  ]);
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
        /^var\(--(ink-faint|ink-edge|ink-mid|ink-mark|accent-2|ink|paper|wash|shade|accent-side|accent), #[0-9A-Fa-f]{6}\)$/,
        // A line tone (DG-471) follows the same screen token in either profile.
        (_, token) =>
          `var(--${token}, ${BRAND_LIGHT[token] ?? LINE_THEMES.light[token] ?? sideTone(BRAND_LIGHT.accent)})`,
      );
    }
  });
  return `${serialize(root)}\n`;
}

const FALLBACK =
  /(\s(?:fill|stroke|color)=")var\(--(ink-faint|ink-edge|ink-mid|ink-mark|accent-2|ink|paper|wash|shade|accent-side|accent), #[0-9A-Fa-f]{6}\)"/g;

/**
 * DG-358 (toolkit 1.1.0): `svg` with every token fallback (`var(--role, #RRGGBB)` in a fill,
 * stroke or color) set to `palette`'s value for that role. A text replacement after the native
 * renderer and the profile, so every other byte stays as built: the palette the file already
 * carries gives back the same text.
 */
export function applyFilePalette(svg, palette) {
  const colours = readFilePalette(palette);
  // A palette of the seven roles leaves a line tone's backup (DG-471) as built; the hero's side
  // tone is always the palette accent's (`sideTone`), as no palette names it.
  return svg.replace(FALLBACK, (match, attribute, token) =>
    token === "accent-side"
      ? `${attribute}var(--${token}, ${sideTone(colours.accent)})"`
      : Object.hasOwn(colours, token)
        ? `${attribute}var(--${token}, ${colours[token]})"`
        : match,
  );
}
