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
 * A caller's file palette, checked and copied: exactly the seven roles, each `#RRGGBB` in upper
 * case. Throws on anything else, so a build never writes a fallback the audit would refuse.
 */
export function readFilePalette(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("a file palette is an object of the seven colour roles");
  const keys = Object.keys(value);
  if (
    keys.length !== PALETTE_ROLES.length ||
    !PALETTE_ROLES.every((role) => Object.hasOwn(value, role))
  )
    throw new Error(`a file palette names exactly ${PALETTE_ROLES.join(", ")}`);
  const out = {};
  for (const role of PALETTE_ROLES) {
    const colour = value[role];
    if (typeof colour !== "string" || !HEX6.test(colour))
      throw new Error(`file palette ${role}: "${colour}" is not #RRGGBB`);
    out[role] = colour;
  }
  return Object.freeze(out);
}
