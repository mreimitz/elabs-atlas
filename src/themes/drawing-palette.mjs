/**
 * DG-358: the seven backup colours a drawing file carries (`var(--role, #RRGGBB)`), taken from the
 * theme in use instead of the drawing toolkit's own defaults. The toolkit is pure and never reads a
 * pack or a theme (its pinned closure, `src/illustration/authoring/provenance-v1.mjs`), so every
 * caller that builds or repaints a drawing file asks this module and passes the result as data.
 *
 * - The standard profile takes the theme's `illustration` roles (`illustrationRoles`).
 * - The brand profile (`atlas-brand/1`) paints the screen tokens `brandScreenTokens` names, so its
 *   backups are those tokens' values in the base theme.
 *
 * A role that names a variable follows it through the base token table; any colour form
 * `parseColour` reads becomes six-digit upper-case hex. A hex role is kept as written (upper-cased,
 * a three-digit one expanded), so a pack whose roles are hex builds the same bytes it always did.
 * A role that cannot be read (a translucent colour, a relative colour, a broken chain) keeps the
 * toolkit's own default for that role, never a guess.
 */
import { parseColour } from "../spec/colour-contrast.mjs";
import { SHIPPED_BASE } from "../spec/theme-resolution.mjs";
import { illustrationRoles } from "./content-root.mjs";
import {
  BRAND_DARK,
  BRAND_LIGHT,
  BRAND_PROFILE,
  BRAND_SCREEN_VARIABLES,
  LINE_ROLES,
  LINE_SCREEN_VARIABLES,
  LINE_THEMES,
  PALETTE_ROLES,
  sideTone,
  THEMES,
} from "../illustration/kit/file-palette.mjs";

/**
 * DG-471: the line profile (`LINE_PROFILE` in `src/illustration/kit/tokens.mjs`), named here so this
 * module keeps the hosted build's short import list (it reads only the file palette's data).
 */
const LINE_PROFILE = "atlas-line/1";

const HEX6 = /^#[0-9A-F]{6}$/;
const VARIABLE = /^var\(\s*(--[A-Za-z0-9-]+)\s*(?:,\s*(.+))?\)$/;
const MAX_HOPS = 8;
/** The pack's palettes (no theme given, or the brand profile, which reads only the base). */
const cache = new Map();

const byte = (unit) =>
  Math.round(Math.min(1, Math.max(0, unit)) * 255)
    .toString(16)
    .padStart(2, "0");

/** A colour as `#RRGGBB`, or null when it is not one opaque colour. */
export function hexColour(text) {
  const value = String(text ?? "").trim();
  if (/^#[0-9A-Fa-f]{6}$/.test(value)) return value.toUpperCase();
  if (/^#[0-9A-Fa-f]{3}$/.test(value))
    return `#${[...value.slice(1)].map((c) => c + c).join("")}`.toUpperCase();
  const colour = parseColour(value);
  if (!colour || colour.alpha !== 1) return null;
  return `#${byte(colour.r)}${byte(colour.g)}${byte(colour.b)}`.toUpperCase();
}

/** `value` with every `var()` followed through the base token table of `scheme`. */
function followVariables(value, scheme) {
  const tokens = SHIPPED_BASE.tokens[scheme];
  const atlas = SHIPPED_BASE.atlas[scheme];
  let current = String(value ?? "").trim();
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const match = VARIABLE.exec(current);
    if (!match) return current;
    const next = tokens[match[1]] ?? atlas[match[1]] ?? match[2];
    if (typeof next !== "string") return null;
    current = next.trim();
  }
  return null;
}

/** The value of `role` as hex, or `fallback` when it cannot be read. */
const roleHex = (value, scheme, fallback) =>
  hexColour(followVariables(value, scheme)) ?? fallback;

/**
 * The seven backup colours for a drawing file: `{ ink, "ink-faint", paper, wash, shade, accent,
 * "accent-2" }`, each `#RRGGBB`. `theme` is any theme `illustrationRoles` reads (absent: the pack's
 * content theme), `scheme` "light" (a file's backup is its light look) or "dark", `profile` the
 * drawing's theme profile.
 */
export function drawingPalette({ theme, scheme = "light", profile } = {}) {
  const mode = scheme === "dark" ? "dark" : "light";
  const key = `${profile === BRAND_PROFILE ? BRAND_PROFILE : ""}|${mode}`;
  const packDefault = theme == null || profile === BRAND_PROFILE;
  if (packDefault && cache.has(key)) return cache.get(key);
  const out = {};
  if (profile === BRAND_PROFILE) {
    const defaults = mode === "dark" ? BRAND_DARK : BRAND_LIGHT;
    for (const [role, variable] of Object.entries(BRAND_SCREEN_VARIABLES))
      out[role] = roleHex(`var(--${variable})`, mode, defaults[role]);
  } else {
    const roles = illustrationRoles(mode, theme);
    for (const role of Object.keys(THEMES[mode]))
      out[role] = roleHex(roles[role], mode, THEMES[mode][role]);
  }
  for (const value of Object.values(out))
    if (!HEX6.test(value)) throw new Error(`not a backup colour: ${value}`);
  const palette = Object.freeze(out);
  if (packDefault) cache.set(key, palette);
  return palette;
}

/**
 * DG-471: the three line tones of a line figure as backup colours, `{ "ink-edge", "ink-mid",
 * "ink-mark" }`, each `#RRGGBB`, with the same options as `drawingPalette`. Apart from it, so the
 * seven-role palette every existing caller and sidecar records stays what it was. The standard
 * profile takes the theme's `illustration` roles; the brand profile the screen tokens they default
 * to (`LINE_SCREEN_VARIABLES`) in the base theme.
 */
export function drawingLinePalette({ theme, scheme = "light", profile } = {}) {
  const mode = scheme === "dark" ? "dark" : "light";
  const key = `line|${profile === BRAND_PROFILE ? BRAND_PROFILE : ""}|${mode}`;
  const packDefault = theme == null || profile === BRAND_PROFILE;
  if (packDefault && cache.has(key)) return cache.get(key);
  const defaults = LINE_THEMES[mode];
  const roles =
    profile === BRAND_PROFILE ? null : illustrationRoles(mode, theme);
  const out = {};
  for (const role of LINE_ROLES)
    out[role] = roleHex(
      roles ? roles[role] : `var(--${LINE_SCREEN_VARIABLES[role]})`,
      mode,
      defaults[role],
    );
  for (const value of Object.values(out))
    if (!HEX6.test(value)) throw new Error(`not a backup colour: ${value}`);
  const palette = Object.freeze(out);
  if (packDefault) cache.set(key, palette);
  return palette;
}

/**
 * DG-471: the whole file palette a build of `profile` carries: the seven roles of `drawingPalette`,
 * and, under the line profile (`atlas-line/1`) alone, the three line tones of `drawingLinePalette`
 * after them, from the same theme and scheme. Every other profile gets exactly `drawingPalette`, so
 * its builds and sidecars stay what they were.
 */
export function drawingFilePalette(options = {}) {
  const roles = drawingPalette(options);
  if (options.profile !== LINE_PROFILE) return roles;
  return Object.freeze({ ...roles, ...drawingLinePalette(options) });
}

/** Both schemes of `drawingPalette`, for a caller that writes light and dark fallbacks. */
export function drawingPalettes(options = {}) {
  return Object.freeze({
    light: drawingPalette({ ...options, scheme: "light" }),
    dark: drawingPalette({ ...options, scheme: "dark" }),
  });
}

/** A backup colour behind one of the role tokens or line tones: `var(--role, #RRGGBB)`. */
const FALLBACK =
  /var\(--(ink-faint|ink-edge|ink-mid|ink-mark|ink|paper|wash|shade|accent-2|accent-side|accent),(\s*)#[0-9A-Fa-f]{6}\)/g;

/**
 * `svgText` with every role token's backup colour (`var(--role, #RRGGBB)`) set to `palette`'s,
 * and nothing else touched: a ready-made drawing file shipped in the toolkit's defaults takes the
 * theme's colours where it is served. A palette equal to the file's colours returns the same text.
 */
export function repaintDrawingFallbacks(svgText, palette) {
  for (const role of PALETTE_ROLES)
    if (!HEX6.test(palette?.[role] ?? ""))
      throw new Error(`not a backup colour for ${role}: ${palette?.[role]}`);
  // DG-471: a line tone is repainted when the palette carries all three, else left as written.
  const lines = LINE_ROLES.every((role) => HEX6.test(palette?.[role] ?? ""));
  // The hero's side tone (DG-471) is always the palette accent's, computed (`sideTone`).
  return String(svgText).replace(FALLBACK, (match, role, space) =>
    role === "accent-side"
      ? `var(--${role},${space}${sideTone(palette.accent)})`
      : !lines && LINE_ROLES.includes(role)
        ? match
        : `var(--${role},${space}${palette[role]})`,
  );
}
