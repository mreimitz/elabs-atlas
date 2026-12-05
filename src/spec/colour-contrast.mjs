/**
 * DG-326: colour reading and WCAG contrast, pure and shared. The Design area's model measures
 * what the editor shows (`src/design/design-model.ts`), and the server's impact report measures a
 * theme proposal against its current version over the same code, so the two never disagree about
 * a ratio.
 */

const unit = (value) => Math.min(1, Math.max(0, value));

function hexColour(value) {
  const digits = value.slice(1);
  if (!/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(digits)) return null;
  const pairs =
    digits.length <= 4
      ? [...digits].map((digit) => digit + digit)
      : (digits.match(/../g) ?? []);
  const [r = 0, g = 0, b = 0, alpha = 255] = pairs.map(
    (pair) => parseInt(pair, 16) / 255,
  );
  return digits.length === 3 || digits.length === 6
    ? { r, g, b, alpha: 1 }
    : { r, g, b, alpha };
}

const ANGLE_DEGREES = {
  deg: 1,
  grad: 0.9,
  rad: 180 / Math.PI,
  turn: 360,
};

/** One argument of a colour function. `none` reads as zero, which is what CSS paints. */
function readTerm(text) {
  if (text.toLowerCase() === "none") return { value: 0, unit: "", none: true };
  const match =
    /^([+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?)(%|deg|rad|grad|turn)?$/i.exec(text);
  if (!match) return null;
  const value = Number(match[1]);
  // "1e999" is a legal number to the eye and Infinity to JavaScript: not a colour we can measure.
  if (!Number.isFinite(value)) return null;
  const suffix = match[2]?.toLowerCase();
  if (!suffix) return { value, unit: "", none: false };
  if (suffix === "%") return { value, unit: "%", none: false };
  return {
    value: value * (ANGLE_DEGREES[suffix] ?? 1),
    unit: "angle",
    none: false,
  };
}

/**
 * A colour function's arguments, in the two shapes CSS accepts: `a b c` or `a b c / alpha`, and
 * the legacy `a, b, c` or `a, b, c, alpha`. Anything else (a word, a mix of the two shapes, the
 * relative `from` syntax) reads as null.
 */
function readTerms(text, legacyAllowed) {
  const legacy = text.includes(",");
  let parts;
  let alphaText;
  if (legacy) {
    if (!legacyAllowed || text.includes("/")) return null;
    parts = text.split(",").map((part) => part.trim());
    if (parts.length === 4) alphaText = parts.pop();
  } else {
    const [main = "", after, extra] = text.split("/");
    if (extra !== undefined) return null;
    parts = main.trim().split(/\s+/);
    alphaText = after?.trim();
  }
  if (parts.length !== 3) return null;
  const terms = parts.map(readTerm);
  const alpha = alphaText === undefined ? null : readTerm(alphaText);
  if (terms.some((term) => !term) || (alphaText !== undefined && !alpha))
    return null;
  // Legacy syntax has no `none`.
  if (legacy && [...terms, alpha].some((term) => term?.none)) return null;
  return { terms, alpha, legacy };
}

function readAlpha(term) {
  if (!term) return 1;
  if (term.unit === "angle") return null;
  return unit(term.unit === "%" ? term.value / 100 : term.value);
}

/** Linear light to the sRGB transfer curve. */
function gammaEncode(value) {
  return value <= 0.0031308
    ? 12.92 * value
    : 1.055 * value ** (1 / 2.4) - 0.055;
}

/**
 * OKLab to sRGB, with Björn Ottosson's published matrices (the ones CSS Color 4 derives). A colour
 * outside the sRGB gamut has its channels clamped one by one: not perceptual gamut mapping, but
 * what a browser's sRGB canvas paints for the same colour, so the ratio describes those pixels.
 */
function oklabColour(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((linear) => gammaEncode(unit(linear)));
}

function hslColour(h, s, l) {
  const amount = s * Math.min(l, 1 - l);
  const at = (n) => {
    const k = (n + h / 30) % 12;
    const wrapped = k < 0 ? k + 12 : k;
    return l - amount * Math.max(-1, Math.min(wrapped - 3, 9 - wrapped, 1));
  };
  return [unit(at(0)), unit(at(8)), unit(at(4))];
}

/** Lightness in OKLab and OKLCH: a number 0 to 1, or a percentage. */
const okLightness = (term) =>
  term.unit === "%" ? unit(term.value / 100) : unit(term.value);
/** Chroma and the a and b axes: 100% is 0.4. */
const okAmount = (term) =>
  term.unit === "%" ? (term.value / 100) * 0.4 : term.value;

/**
 * Every colour form the theme schema allows except `var(--token)` (`COLOUR_PATTERN` in
 * `server/managed/theme-schema.mjs`): hex with or without alpha, `oklch`, `oklab`, `rgb(a)` and
 * `hsl(a)`. Null for anything it cannot read, never a guess: the pattern's character class also
 * lets through words, and the relative syntax (`oklch(from red l c h)`), which needs a second
 * colour this does not resolve.
 */
export function parseColour(text) {
  const value = String(text ?? "").trim();
  if (value.startsWith("#")) return hexColour(value);
  const call = /^(oklch|oklab|rgba?|hsla?)\(([^()]*)\)$/i.exec(value);
  if (!call) return null;
  const name = (call[1] ?? "").toLowerCase();
  const read = readTerms(
    call[2] ?? "",
    name.startsWith("rgb") || name.startsWith("hsl"),
  );
  if (!read) return null;
  const alpha = readAlpha(read.alpha);
  if (alpha === null) return null;
  const [one, two, three] = read.terms;
  const angleIn = (term) => term.unit === "angle";
  let channels;
  if (name === "oklab") {
    if (read.terms.some(angleIn)) return null;
    channels = oklabColour(okLightness(one), okAmount(two), okAmount(three));
  } else if (name === "oklch") {
    if (angleIn(one) || angleIn(two) || three.unit === "%") return null;
    const hue = (three.value * Math.PI) / 180;
    const chroma = Math.max(0, okAmount(two));
    channels = oklabColour(
      okLightness(one),
      chroma * Math.cos(hue),
      chroma * Math.sin(hue),
    );
  } else if (name.startsWith("rgb")) {
    if (read.terms.some(angleIn)) return null;
    // Legacy syntax takes all numbers or all percentages; the modern syntax may mix them.
    if (read.legacy && new Set(read.terms.map((term) => term.unit)).size > 1)
      return null;
    channels = read.terms.map((term) =>
      unit(term.unit === "%" ? term.value / 100 : term.value / 255),
    );
  } else {
    if (angleIn(two) || angleIn(three) || one.unit === "%") return null;
    // Legacy syntax takes percentages for saturation and lightness; modern CSS also takes numbers.
    if (read.legacy && (two.unit !== "%" || three.unit !== "%")) return null;
    channels = hslColour(
      one.value,
      unit(two.value / 100),
      unit(three.value / 100),
    );
  }
  const [r, g, b] = channels;
  return { r, g, b, alpha };
}

function channel(encoded) {
  return encoded <= 0.03928
    ? encoded / 12.92
    : ((encoded + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance({ r, g, b }) {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * WCAG 2.x relative luminance of a colour in any form `parseColour` reads. Null when it cannot be
 * read, or is translucent: a see-through colour has no luminance until it lies on something.
 */
export function luminance(value) {
  const colour = parseColour(value);
  return colour && colour.alpha === 1 ? relativeLuminance(colour) : null;
}

const isToken = (value) => /^var\(\s*--/i.test(String(value ?? "").trim());

/**
 * The ratio of an ink on its surface, or why there is none. A token follows the app's theme, so
 * it has no single value here. A translucent ink is composited on its surface, gamma-encoded as a
 * browser's source-over does and as WCAG asks. A translucent surface cannot be measured: what
 * shows through it is not known here, and treating it as opaque would invent a number.
 */
export function measureContrast(ink, surface) {
  if (isToken(ink) || isToken(surface)) return "token";
  const over = parseColour(surface);
  const top = parseColour(ink);
  if (!over || !top) return "unread";
  if (over.alpha < 1) return "translucent";
  const mix = (from, to) => from * top.alpha + to * (1 - top.alpha);
  const seen = {
    r: mix(top.r, over.r),
    g: mix(top.g, over.g),
    b: mix(top.b, over.b),
    alpha: 1,
  };
  const la = relativeLuminance(seen);
  const lb = relativeLuminance(over);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** WCAG 2.x contrast ratio, 1 to 21, of an ink on a surface; null when it cannot be measured. */
export function contrastRatio(ink, surface) {
  const measured = measureContrast(ink, surface);
  return typeof measured === "number" ? measured : null;
}

export const CONTRAST_THRESHOLD = Object.freeze({
  text: 4.5,
  large: 3,
  graphic: 3,
});

/** One surface's inks of one kind, as pairs. */
const pairs = (kind, surface, inks) =>
  inks.map((ink) => Object.freeze({ role: ink, on: surface, kind }));

/**
 * Every pair of a theme's roles that is read together, over the role keys an effective theme
 * carries (`server/managed/story-template-schema.mjs`), with the threshold that applies. The kinds are the editor's
 * (`src/design/design-fixtures.ts`): 4.5 for text, 3 for large text and graphics.
 */
export const CONTRAST_PAIRS = Object.freeze([
  ...pairs("text", "brand.surface", [
    "brand.ink",
    "brand.ink-strong",
    "brand.muted",
    "brand.accent-strong",
    "brand.accent-2-ink",
    "brand.link",
    "brand.link-visited",
  ]),
  ...pairs("graphic", "brand.surface", [
    "brand.accent",
    "brand.accent-2",
    "brand.contrast",
  ]),
  ...pairs("text", "brand.surface-dark", ["brand.ink-inverse"]),
  ...pairs("graphic", "brand.surface-dark", ["brand.highlight"]),
  ...pairs("large", "slide.surface", ["slide.ink-strong"]),
  ...pairs("text", "slide.surface", [
    "slide.ink",
    "slide.muted",
    "slide.link",
    "slide.link-visited",
  ]),
  ...pairs("graphic", "slide.surface", ["slide.accent", "slide.contrast"]),
  ...pairs("large", "slide.surface-dark", ["slide.ink-inverse"]),
  ...pairs("large", "brand.surface", [
    "document.heading-2",
    "document.heading-3",
  ]),
  ...pairs("graphic", "brand.surface", ["document.bullet"]),
  ...pairs("text", "document.sidebar-light-paper", [
    "document.sidebar-light-ink",
    "document.sidebar-light-title",
  ]),
  ...pairs("text", "document.sidebar-dark-paper", [
    "document.sidebar-dark-ink",
    "document.sidebar-dark-title",
  ]),
  ...pairs("graphic", "diagram.ground", ["diagram.hero", "diagram.other"]),
  ...pairs("text", "diagram.ground", ["diagram.typography"]),
  ...pairs("graphic", "diagram.ground", ["diagram.muted"]),
  ...pairs("text", "diagram.pill", ["diagram.pill-ink"]),
  ...pairs("graphic", "illustration.paper", [
    "illustration.ink",
    "illustration.accent",
  ]),
]);

const rounded = (value) =>
  value === null ? null : Math.round(value * 100) / 100;

/**
 * Every pair that the `after` roles of one scheme leave below its threshold and the `before` roles
 * did not: measured at or above the threshold before, or absent before. A pair already below its
 * threshold, or one that cannot be measured now (a token, a translucent surface), is not a drop.
 */
export function contrastDrops(before, after) {
  const drops = [];
  for (const { role, on, kind } of CONTRAST_PAIRS) {
    const threshold = CONTRAST_THRESHOLD[kind];
    if (after?.[role] === undefined || after?.[on] === undefined) continue;
    const proposedRatio = contrastRatio(after[role], after[on]);
    if (proposedRatio === null || proposedRatio >= threshold) continue;
    const currentRatio =
      before?.[role] === undefined || before?.[on] === undefined
        ? null
        : contrastRatio(before[role], before[on]);
    if (currentRatio !== null && currentRatio < threshold) continue;
    drops.push({
      role,
      on,
      kind,
      threshold,
      currentRatio: rounded(currentRatio),
      proposedRatio: rounded(proposedRatio),
    });
  }
  return drops;
}
