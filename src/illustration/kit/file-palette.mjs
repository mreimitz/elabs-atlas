/**
 * DG-324, DG-358: the colours an illustration asset file carries for itself, as the `var()`
 * fallback a file needs to be self-contained outside Atlas (docs/illustration-standard.md). Data
 * of the file format, not a theme: on a page a drawing paints with its theme's `illustration`
 * roles (`src/illustration/inline/tokens.ts`).
 *
 * Toolkit 1.1.0: these are only the defaults a build falls back to when its caller passes no
 * palette. Every Atlas caller passes the theme in use (`src/themes/drawing-palette.mjs`), so an
 * organization pack's files carry its own colours. The defaults are the neutral default component
 * theme's `illustration` roles as six-digit hex (the neutral pack's content theme), which a test
 * pins, so no organization colour lives in the toolkit.
 *
 * Light and print share one set. The file's `var()` fallback may not call a function, so every
 * value is sRGB hex.
 */
const LIGHT = Object.freeze({
  ink: "#414853",
  "ink-faint": "#9CA1A5",
  paper: "#FFFFFF",
  wash: "#F0F2F4",
  shade: "#D6D7DA",
  accent: "#4F5A00",
  "accent-2": "#006696",
});

/** The seven colour roles a file palette names, in file order. */
export const PALETTE_ROLES = Object.freeze(Object.keys(LIGHT));

/** Token values per theme. The file's fallback is the light value. */
export const THEMES = Object.freeze({
  light: LIGHT,
  dark: Object.freeze({
    ink: "#EDEFF1",
    "ink-faint": "#A1A5AB",
    paper: "#15191E",
    wash: "#25292F",
    shade: "#23272C",
    accent: "#D0E268",
    "accent-2": "#4EB8F4",
  }),
  print: LIGHT,
});

/**
 * DG-471 (owner decision 2026-11-29): the three line tones of a line figure, in file order:
 * `ink-edge` the silhouette, `ink-mid` an inner line or crease, `ink-mark` a flat mark, a
 * background part or a dashed guide. Apart from the seven roles above, so a file and a palette
 * that name only those seven are what they always were.
 */
export const LINE_ROLES = Object.freeze(["ink-edge", "ink-mid", "ink-mark"]);

/**
 * The screen token each line tone takes in the theme in use (the theme's `illustration` roles
 * default to the same tokens, `theme.extensionDefaults`): chosen for their contrast on the ground,
 * 5 to 8, 3 to 4.5 and 2 to 2.5, measured on rendered pixels in every registered theme.
 */
export const LINE_SCREEN_VARIABLES = Object.freeze({
  "ink-edge": "muted-foreground",
  "ink-mid": "border-strong",
  "ink-mark": "rule-strong",
});

const LINE_LIGHT = Object.freeze({
  "ink-edge": "#5F646A",
  "ink-mid": "#8C8F94",
  "ink-mark": "#A8ABAF",
});

/** The line tones' file defaults per theme: the neutral default component theme's values. */
export const LINE_THEMES = Object.freeze({
  light: LINE_LIGHT,
  dark: Object.freeze({
    "ink-edge": "#A1A5AB",
    "ink-mid": "#6A6F77",
    "ink-mark": "#51565C",
  }),
  print: LINE_LIGHT,
});

/**
 * DG-471 (milestone 4, owner decision 2026-11-29): the side tone of a solid accent hero,
 * `accent-side`, is computed from the accent in use, never written by a theme. One fixed step:
 * the accent mixed with black in OKLab, `SIDE_MIX` of the accent. That keeps the accent's hue,
 * lowers its OKLCH lightness and chroma both to `SIDE_MIX` of theirs, and never leaves the sRGB
 * gamut: scaling an OKLab colour by k scales its linear sRGB channels by k^3, so no clamp is
 * needed. On a page it is the CSS `SIDE_CSS` on the drawing's root (it follows `--accent`, an
 * authored accent choice included); in a file's backup and in every hex palette it is
 * `sideTone(accent)`, the same colour to the rounding of a byte.
 */
export const SIDE_ROLE = "accent-side";
export const SIDE_MIX = 0.85;
export const SIDE_CSS = `color-mix(in oklab, var(--accent) ${SIDE_MIX * 100}%, black)`;

const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c) =>
  c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;

/** The side tone of an accent `#RRGGBB`, as `#RRGGBB`. */
export function sideTone(accent) {
  if (typeof accent !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(accent))
    throw new Error(`side tone: "${accent}" is not #RRGGBB`);
  const k = SIDE_MIX ** 3;
  const bytes = [1, 3, 5].map((at) => {
    const value = gamma(
      linear(parseInt(accent.slice(at, at + 2), 16) / 255) * k,
    );
    return Math.round(Math.min(1, Math.max(0, value)) * 255)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${bytes.join("")}`.toUpperCase();
}

/** The side tone's file defaults per theme, from each theme's accent. */
export const SIDE_THEMES = Object.freeze({
  light: Object.freeze({ [SIDE_ROLE]: sideTone(THEMES.light.accent) }),
  dark: Object.freeze({ [SIDE_ROLE]: sideTone(THEMES.dark.accent) }),
  print: Object.freeze({ [SIDE_ROLE]: sideTone(THEMES.print.accent) }),
});

/** The theme profile whose drawings paint with the screen tokens of the theme in use. */
export const BRAND_PROFILE = "atlas-brand/1";

/**
 * The brand profile's defaults, used when a build is given no palette: the neutral default
 * component theme's values of the screen tokens `BRAND_SCREEN_VARIABLES` names.
 */
export const BRAND_LIGHT = Object.freeze({
  ink: "#8C8F94",
  "ink-faint": "#5F646A",
  paper: "#FFFFFF",
  wash: "#F0F2F4",
  shade: "#F3F4F6",
  accent: "#D0E268",
  "accent-2": "#73AAD3",
});
export const BRAND_DARK = Object.freeze({
  ink: "#6A6F77",
  "ink-faint": "#A1A5AB",
  paper: "#1D2228",
  wash: "#25292F",
  shade: "#23272C",
  accent: "#D0E268",
  "accent-2": "#73AAD3",
});
/** The screen token each role of the brand profile paints with. */
export const BRAND_SCREEN_VARIABLES = Object.freeze({
  ink: "border-strong",
  "ink-faint": "muted-foreground",
  paper: "card",
  wash: "surface-muted",
  shade: "muted",
  accent: "chart-1",
  "accent-2": "chart-2",
});

const HEX6 = /^#[0-9A-F]{6}$/;

/**
 * A caller's file palette, checked and copied: exactly the seven roles, or the seven and the three
 * line tones (`LINE_ROLES`, all of them or none), each `#RRGGBB` in upper case. Throws on anything
 * else, so a build never writes a fallback the audit would refuse.
 */
export function readFilePalette(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("a file palette is an object of the seven colour roles");
  const keys = Object.keys(value);
  const lines = LINE_ROLES.some((role) => Object.hasOwn(value, role));
  const roles = lines ? [...PALETTE_ROLES, ...LINE_ROLES] : PALETTE_ROLES;
  if (
    keys.length !== roles.length ||
    !roles.every((role) => Object.hasOwn(value, role))
  )
    throw new Error(
      `a file palette names exactly ${PALETTE_ROLES.join(", ")}, or those and ${LINE_ROLES.join(", ")}`,
    );
  const out = {};
  for (const role of roles) {
    const colour = value[role];
    if (typeof colour !== "string" || !HEX6.test(colour))
      throw new Error(`file palette ${role}: "${colour}" is not #RRGGBB`);
    out[role] = colour;
  }
  return Object.freeze(out);
}
