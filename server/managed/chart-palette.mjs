/**
 * DG-561: the categorical chart colours the server checks a chart's colours with, as the chart
 * editor reads them (src/chart/chart-editor-checks.tsx `themePalette`): `--chart-1` to
 * `--chart-12` in order, up to the first one missing, each followed through its `var()` chain.
 * The editor reads them from the application's theme, whose tokens are the shipped base theme's
 * (src/spec/theme-resolution.mjs `mergeThemeLayers([])`), so the server and the editor check a
 * chart against the same colours.
 */
import { mergeThemeLayers } from "../../src/spec/theme-resolution.mjs";

const PALETTE = Array.from({ length: 12 }, (_, at) => `--chart-${at + 1}`);
/** The longest `var()` chain followed; a longer one, or a loop, is a missing colour. */
const MAX_DEPTH = 8;
const VAR = /^var\(\s*(--[A-Za-z0-9-]+)\s*(?:,\s*(.+))?\)$/s;

/** `value` with its `var()` references followed through `tokens`; null when one is missing. */
export function resolveToken(tokens, value, depth = 0) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const reference = VAR.exec(text);
  if (!reference) return text || null;
  if (depth >= MAX_DEPTH) return null;
  const [, name, fallback] = reference;
  if (Object.hasOwn(tokens, name))
    return resolveToken(tokens, tokens[name], depth + 1);
  return fallback === undefined
    ? null
    : resolveToken(tokens, fallback, depth + 1);
}

/** The palette `tokens` (a scheme's `tokens` of an effective theme) draws in. */
export function chartPalette(tokens) {
  const out = [];
  for (const name of PALETTE) {
    const colour = resolveToken(tokens ?? {}, tokens?.[name]);
    if (!colour) break;
    out.push(colour);
  }
  return out;
}

let shipped;
/** The shipped base theme's palette in `scheme` (`light` or `dark`). */
export function basePalette(scheme = "light") {
  shipped ??= mergeThemeLayers([]);
  return chartPalette(shipped[scheme === "dark" ? "dark" : "light"].tokens);
}
