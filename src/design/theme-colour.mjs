/**
 * DG-327: the theme editor's colour field. Plain JavaScript (types in theme-colour.d.mts) so
 * design-model.ts still loads in Node's own test runner.
 *
 * A colour is what schema/theme.v1.json (`$defs/colour`) lets a theme store: hex in three, four,
 * six or eight digits, an oklch/oklab/rgb/rgba/hsl/hsla function, or a `var(--name)` reference.
 * The field accepts a function name in any case and writes it lower case, as the schema stores it.
 */

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION =
  /^(oklch|oklab|rgb|rgba|hsl|hsla)\(([0-9A-Za-z .,%/+-]{1,80})\)$/i;
const VARIABLE = /^var\(--[a-z0-9-]{1,80}\)$/;
const MAX_LENGTH = 120;

/** Whether `value` (surrounding space ignored) is a colour a theme may store. */
export function isColour(value) {
  const text = value.trim();
  if (text.length === 0 || text.length > MAX_LENGTH) return false;
  return HEX.test(text) || FUNCTION.test(text) || VARIABLE.test(text);
}

/**
 * The canonical form of a colour: hex upper case with short forms written long (`#abc` becomes
 * `#AABBCC`, `#abcd` becomes `#AABBCCDD`), a function's name lower case with its arguments kept,
 * a variable kept exactly. Anything else comes back trimmed and otherwise untouched.
 */
export function normalizeColour(value) {
  const text = value.trim();
  if (HEX.test(text)) {
    const hex = text.toUpperCase();
    return hex.length === 4 || hex.length === 5
      ? `#${[...hex.slice(1)].map((digit) => digit + digit).join("")}`
      : hex;
  }
  const call = FUNCTION.exec(text);
  if (call) return `${call[1].toLowerCase()}(${call[2]})`;
  return text;
}
