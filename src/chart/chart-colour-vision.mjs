/**
 * DG-561: colour vision, pure and shared. The chart editor's colour-vision preview
 * (chart-vision.ts, DG-555) and the chart checks (chart-checks.mjs) read the same simulation, so
 * the preview and the check never disagree about what a person with a colour-vision deficiency
 * sees. React free, no DOM: a browser, the server and MCP can all import it.
 *
 * The simulations are the full-severity matrices of Machado, Oliveira and Fernandes (2009),
 * applied in linear RGB (as the preview's SVG `feColorMatrix` applies them). How far apart two
 * colours look is the distance in Oklab (Ottosson, 2020), times 100: about 2 is the smallest
 * difference a person notices side by side.
 *
 * Exports: `VISION_MATRICES`, `SIMULATED_VISIONS`, `seenColour(text, vision?)`,
 * `colourDistance(a, b, vision?)`.
 */
import { parseColour } from "../spec/colour-contrast.mjs";

/** The 3 by 3 simulation of each deficiency, rows R, G, B, in linear RGB. */
export const VISION_MATRICES = Object.freeze({
  protanopia: Object.freeze([
    0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882,
    -0.048116, 1.051998,
  ]),
  deuteranopia: Object.freeze([
    0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182,
    0.04294, 0.968881,
  ]),
  tritanopia: Object.freeze([
    1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733,
    0.691367, 0.3039,
  ]),
});

/** The deficiencies the checks simulate, the most common first. */
export const SIMULATED_VISIONS = Object.freeze([
  "deuteranopia",
  "protanopia",
  "tritanopia",
]);

const linear = (encoded) =>
  encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;
const unit = (value) => Math.min(1, Math.max(0, value));

/** Linear RGB to Oklab. */
function oklab([r, g, b]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/**
 * A colour as a person with `vision` sees it (`normal` or one of `SIMULATED_VISIONS`), in
 * Oklab `[L, a, b]`. Null when the colour cannot be read (a `var(--token)`, a word) or is
 * translucent: what shows through it is not known here.
 */
export function seenColour(text, vision = "normal") {
  const colour = parseColour(text);
  if (!colour || colour.alpha < 1) return null;
  const rgb = [linear(colour.r), linear(colour.g), linear(colour.b)];
  const matrix = VISION_MATRICES[vision];
  if (!matrix) return vision === "normal" ? oklab(rgb) : null;
  return oklab(
    [0, 1, 2].map((row) =>
      unit(
        matrix[row * 3] * rgb[0] +
          matrix[row * 3 + 1] * rgb[1] +
          matrix[row * 3 + 2] * rgb[2],
      ),
    ),
  );
}

/**
 * How far apart two colours look to a person with `vision`: the Oklab distance times 100.
 * Null when either colour cannot be read.
 */
export function colourDistance(a, b, vision = "normal") {
  const one = seenColour(a, vision);
  const two = seenColour(b, vision);
  if (!one || !two) return null;
  return 100 * Math.hypot(one[0] - two[0], one[1] - two[1], one[2] - two[2]);
}
