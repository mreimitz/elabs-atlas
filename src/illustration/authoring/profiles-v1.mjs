/** Explicit opt-in profile. Source values: the brand pack's light/dark theme CSS and theme README.
 * Radius is the published 0.25rem at the canonical 16px build-time root, not a live CSS length.
 * Runtime CSS variables choose the active brand theme; standalone fallbacks use these hex values.
 */
import { parseSvg, walk } from "../kit/svg.mjs";
import { serialize } from "../kit/scene.mjs";

export const BRAND_PROFILE = "atlas-brand/1";
export const PROFILE_ATTRIBUTE = "data-illustration-profile";
export const PROFILE_RADIUS = Object.freeze({
  "atlas-legacy/1": 4,
  "atlas-brand/1": 4,
});
export const BRAND_LIGHT = Object.freeze({
  ink: "#898989",
  "ink-faint": "#999999",
  paper: "#FFFFFF",
  wash: "#FAFAFA",
  shade: "#E6E6E6",
  accent: "#006580",
  "accent-2": "#10CFC9",
});
export const BRAND_DARK = Object.freeze({
  ink: "#989898",
  "ink-faint": "#CECECE",
  paper: "#333333",
  wash: "#303030",
  shade: "#424242",
  accent: "#10CFC9",
  "accent-2": "#5DAEF1",
});
export function brandScreenTokens(dark) {
  const fallback = dark ? BRAND_DARK : BRAND_LIGHT;
  const variables = {
    ink: "border-strong",
    "ink-faint": "muted-foreground",
    paper: "card",
    wash: "surface-muted",
    shade: "muted",
    accent: "chart-1",
    "accent-2": "chart-2",
  };
  return Object.fromEntries(
    Object.entries(variables).map(([key, variable]) => [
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
