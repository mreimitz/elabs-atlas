/**
 * DG-324: the colours an illustration asset file carries for itself, as the `var()` fallback a
 * file needs to be self-contained outside Atlas (docs/illustration-standard.md). Data of the file
 * format, not a theme: on a page a drawing paints with its theme's `illustration` roles
 * (`src/illustration/inline/tokens.ts`). The values equal the corporate theme's roles
 * (`src/themes/corporate/corporate-theme.mjs`), which a test pins.
 *
 * The palette is the owner-approved illustration palette (2026-10-18). Light and print share one
 * set; dark mirrors it. The file's `var()` fallback may not call a function, so every value is
 * sRGB hex.
 */
const LIGHT = Object.freeze({
  ink: "#54565A",
  "ink-faint": "#A9B3B6",
  paper: "#FFFFFF",
  wash: "#EEF2F1",
  shade: "#E3E8E7",
  accent: "#009845",
  "accent-2": "#0A8F8B",
});

/** Token values per theme. The file's fallback is the light value. */
export const THEMES = Object.freeze({
  light: LIGHT,
  dark: Object.freeze({
    ink: "#D5D8DA",
    "ink-faint": "#6C767B",
    paper: "#14181C",
    wash: "#1F262B",
    shade: "#2A3339",
    accent: "#2BB463",
    "accent-2": "#10CFC9",
  }),
  print: LIGHT,
});
