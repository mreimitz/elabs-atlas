/**
 * The pages desk's paper halo (owner 2026-10-18): like the canvas's (`dot-halo.ts`) the dots
 * are full around the sheets and fade out beyond them, but the fade's reach wanders around
 * each sheet, wider here and narrower there, so the paper does not trace the page's outline.
 * The wander is a smooth value noise over the desk, fixed per position, so the halo keeps its
 * shape through zooms and relayouts. React free: this computes an alpha mask; the view
 * paints it.
 */
import type { HaloPlan, HaloRect } from "./dot-halo";

/** Flow units beyond a sheet where the dots are gone, on average. */
export const ORGANIC_REACH = 110;
/** How much the reach wanders: from 40 % to 160 % of the average. */
const WANDER = 0.6;
/** The wander's wavelength, in flow units. */
const WAVELENGTH = 140;
const BASE_UNIT = 4;
const MAX_SIDE = 1024;

/** Flow units beyond a box where no dot is left anywhere: the widest the reach wanders. */
export const ORGANIC_FADE_END = ORGANIC_REACH * (1 + WANDER);

const PAD = ORGANIC_FADE_END + 8;

/**
 * The mask's place and resolution, or null when there is nothing to hug. `unit` is the finest
 * mask pixel in flow units (4 by default); a whiteboard, repainting while objects move, takes
 * a coarser one: the fade is soft and the dots, at least 8 units apart, sample it.
 */
export function organicPlan(
  rects: readonly HaloRect[],
  { unit: finest = BASE_UNIT }: { unit?: number } = {},
): HaloPlan | null {
  if (rects.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const rect of rects) {
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.width);
    bottom = Math.max(bottom, rect.y + rect.height);
  }
  const x = left - PAD;
  const y = top - PAD;
  const spanX = right + PAD - x;
  const spanY = bottom + PAD - y;
  const unit = Math.max(finest, Math.max(spanX, spanY) / MAX_SIDE);
  return {
    x,
    y,
    width: Math.min(MAX_SIDE, Math.ceil(spanX / unit)),
    height: Math.min(MAX_SIDE, Math.ceil(spanY / unit)),
    unit,
  };
}

/** A fixed pseudo-random value in [0, 1) for a lattice point. */
function hash(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Smooth value noise in [0, 1] at a flow position. */
export function valueNoise(x: number, y: number, seed = 1): number {
  const fx = x / WAVELENGTH;
  const fy = y / WAVELENGTH;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = smooth(fx - ix);
  const ty = smooth(fy - iy);
  const a = hash(ix, iy, seed);
  const b = hash(ix + 1, iy, seed);
  const c = hash(ix, iy + 1, seed);
  const d = hash(ix + 1, iy + 1, seed);
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/**
 * One alpha byte per mask pixel, row by row: 1 at a sheet, easing to 0 at the reach, where
 * the reach at each pixel is the average scaled by the noise there. The mask is redrawn while
 * cards glide and whiteboard objects move (`ground-painter.ts`), so each row only looks at the
 * sheets whose widest reach comes near it (review r4: a 666 x 271 mask took about 16 ms a
 * frame), each of those only at the columns its widest reach comes near (DG-534: a board of
 * hundreds of objects keeps many in every row), and a pixel past every reach is left clear
 * without its noise: the same mask, cheaply.
 */
export function organicAlpha(
  rects: readonly HaloRect[],
  plan: HaloPlan,
  seed = 1,
  /**
   * The noise's position for a mask position (a view that zooms samples in page units); none:
   * the mask position itself.
   */
  noiseAt?: (x: number, y: number) => [number, number],
): Uint8ClampedArray {
  const alpha = new Uint8ClampedArray(plan.width * plan.height);
  // Per column of the current row: the nearest sheet's squared distance and its offsets.
  const bests = new Float64Array(plan.width);
  const bestXs = new Float64Array(plan.width);
  const bestYs = new Float64Array(plan.width);
  const centre = (c: number) => plan.x + (c + 0.5) * plan.unit;
  for (let r = 0; r < plan.height; r++) {
    const y = plan.y + (r + 0.5) * plan.unit;
    const offset = r * plan.width;
    bests.fill(Infinity);
    let first = plan.width;
    let last = -1;
    for (const rect of rects) {
      // A sheet farther above or below than the widest reach leaves this row alone.
      const dy = Math.max(rect.y - y, 0, y - (rect.y + rect.height));
      if (dy >= ORGANIC_FADE_END) continue;
      const left = rect.x;
      const right = rect.x + rect.width;
      // Columns farther than the widest reach to either side are left alone too: the nearest
      // sheet of any pixel the fade reaches lies within it, so the result is unchanged.
      const c0 = Math.max(
        0,
        Math.floor((left - ORGANIC_FADE_END - plan.x) / plan.unit) - 1,
      );
      const c1 = Math.min(
        plan.width,
        Math.ceil((right + ORGANIC_FADE_END - plan.x) / plan.unit) + 1,
      );
      if (c0 < first) first = c0;
      if (c1 - 1 > last) last = c1 - 1;
      for (let c = c0; c < c1; c++) {
        const x = centre(c);
        const toLeft = left - x;
        const toRight = x - right;
        const dx = toLeft > 0 ? toLeft : toRight > 0 ? toRight : 0;
        const square = dx * dx + dy * dy;
        // The first sheet at the least distance wins, as the sheets come in order.
        if (square < bests[c]!) {
          bests[c] = square;
          bestXs[c] = dx;
          bestYs[c] = dy;
        }
      }
    }
    for (let c = first; c <= last; c++) {
      const best = bests[c]!;
      if (best === Infinity) continue;
      if (best === 0) {
        alpha[offset + c] = 255;
        continue;
      }
      const d = Math.hypot(bestXs[c]!, bestYs[c]!);
      // Past the widest reach no noise brings the dots back.
      if (d >= ORGANIC_FADE_END) continue;
      const x = centre(c);
      let noise: number;
      if (noiseAt) {
        const [nx, ny] = noiseAt(x, y);
        noise = valueNoise(nx, ny, seed);
      } else noise = valueNoise(x, y, seed);
      const wander = (noise * 2 - 1) * WANDER;
      const reach = ORGANIC_REACH * (1 + wander);
      if (d >= reach) continue;
      const t = d / reach;
      // Half strength 60 % of the way out, as the canvas's fade.
      const eased = 1 - smooth(Math.min(1, Math.max(0, t)));
      alpha[offset + c] = Math.round(255 * eased);
    }
  }
  for (const rect of rects) if (rect.clear) clearBox(alpha, plan, rect);
  return alpha;
}

/** Take the dots out of every mask pixel whose centre lies in the box, whatever else is there. */
function clearBox(
  alpha: Uint8ClampedArray,
  plan: HaloPlan,
  rect: HaloRect,
): void {
  const first = (from: number, origin: number) =>
    Math.max(0, Math.ceil((from - origin) / plan.unit - 0.5));
  const end = (to: number, origin: number, size: number) =>
    Math.min(size, Math.floor((to - origin) / plan.unit - 0.5) + 1);
  const c0 = first(rect.x, plan.x);
  const c1 = end(rect.x + rect.width, plan.x, plan.width);
  const r1 = end(rect.y + rect.height, plan.y, plan.height);
  if (c1 <= c0) return;
  for (let r = first(rect.y, plan.y); r < r1; r++)
    alpha.fill(0, r * plan.width + c0, r * plan.width + c1);
}

/**
 * The mask as an image URL (white, with the halo's alpha), for a CSS `mask-image`; null where
 * the browser cannot paint one. Used by the canvas paper and by a picture's dots.
 */
export function organicMaskUrl(
  rects: readonly HaloRect[],
  plan: HaloPlan,
): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = plan.width;
  canvas.height = plan.height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const image = context.createImageData(plan.width, plan.height);
  const alpha = organicAlpha(rects, plan);
  for (let i = 0; i < alpha.length; i++) image.data[i * 4 + 3] = alpha[i]!;
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}
