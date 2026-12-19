/**
 * DG-476: a live figure's frame and print sizes. Pure numbers (no engine, no three, no DOM), so
 * code and tests outside the live folder can use them without the mount module, which loads the
 * engine; `mount.mjs` imports and re-exports them.
 */

/** DG-476: the print frame's resolution: placed width at 300 dpi (CSS px are 96 to the inch). */
export const PRINT_DPI = 300;
/** DG-476: a print frame's longest side never exceeds this (and the GPU's renderbuffer limit). */
export const PRINT_MAX_SIDE = 8192;
/** DG-476: a print frame above this many bytes (as PNG) is reported; it is never reduced. */
export const PRINT_BUDGET_BYTES = 50 * 1024 * 1024;

/**
 * DG-476: the print frame's scale for a plate of `width` by `height` CSS px: 300 dpi
 * (`PRINT_DPI / 96`), held so the longest side stays within `maxSide`
 * (min(`PRINT_MAX_SIDE`, the GPU's renderbuffer limit)).
 */
export function printScale(width, height, maxSide = PRINT_MAX_SIDE) {
  return frameScale(width, height, PRINT_DPI / 96, maxSide);
}

/**
 * DG-476 slice 2: a frame's scale for a plate of `width` by `height` CSS px at `density` device
 * px per CSS px (a screen's pixel ratio, or 300/96 for paper), held so the longest side stays
 * within `maxSide` (min(`PRINT_MAX_SIDE`, the GPU's renderbuffer limit)). A density that is no
 * positive number is 1.
 */
export function frameScale(width, height, density, maxSide = PRINT_MAX_SIDE) {
  const want = Number.isFinite(density) && density > 0 ? density : 1;
  const side = Math.max(width, height);
  if (!(side > 0)) return want;
  return Math.min(want, Math.min(maxSide, PRINT_MAX_SIDE) / side);
}
