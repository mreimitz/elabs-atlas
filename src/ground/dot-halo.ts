/**
 * The canvas paper's halo: the dot grid is full around the drawing and fades out within
 * `HALO_REACH` of its outermost boxes and zones, so the dots keep the diagram's own outline.
 * React free: this computes a small alpha mask in flow units; `dot-ground.tsx` paints it.
 */

/** A box the halo hugs, in flow units. */
export interface HaloRect {
  x: number;
  y: number;
  width: number;
  height: number;
  /** No dot behind this box, only around it: what stands in it has no ground of its own. */
  clear?: true;
}

/** Where the mask sits on the flow plane and how coarse its pixels are. */
export interface HaloPlan {
  /** Flow position of the mask's top-left corner. */
  x: number;
  y: number;
  /** Mask size in pixels. */
  width: number;
  height: number;
  /** Flow units per mask pixel. */
  unit: number;
}

/** What `haloRects` reads from React Flow's internal nodes. */
export interface PlacedNode {
  parentId?: string;
  hidden?: boolean;
  internals: { positionAbsolute: { x: number; y: number } };
  measured?: { width?: number; height?: number };
}

/** Flow units beyond the outer shape where the dots are gone (owner: about 100 px at 100 %). */
export const HALO_REACH = 100;
/** Half strength 60 % of the way out; the fall-off is a Gaussian edge around it. */
const HALO_MID = HALO_REACH * 0.6;
const HALO_SIGMA = HALO_REACH / 6;
/** Past this the mask is below one 8-bit step. */
const HALO_PAD = HALO_MID + 3 * HALO_SIGMA;
/** The fade is soft, so a coarse mask upscales cleanly: 4 flow units a pixel, at most 1024. */
const BASE_UNIT = 4;
const MAX_SIDE = 1024;

/**
 * Top-level, shown, measured nodes: children already sit inside their zone's box. `nested`
 * takes children too, at their absolute place: a whiteboard frame's members may lie outside it.
 */
export function haloRects(
  nodes: Iterable<PlacedNode>,
  { nested = false }: { nested?: boolean } = {},
): HaloRect[] {
  const rects: HaloRect[] = [];
  for (const node of nodes) {
    const width = node.measured?.width;
    const height = node.measured?.height;
    if ((node.parentId && !nested) || node.hidden || !width || !height)
      continue;
    const { x, y } = node.internals.positionAbsolute;
    rects.push({ x, y, width, height });
  }
  return rects;
}

/** The mask's place and resolution, or null when there is nothing to hug. */
export function haloPlan(rects: readonly HaloRect[]): HaloPlan | null {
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
  const x = left - HALO_PAD;
  const y = top - HALO_PAD;
  const spanX = right + HALO_PAD - x;
  const spanY = bottom + HALO_PAD - y;
  const unit = Math.max(BASE_UNIT, Math.max(spanX, spanY) / MAX_SIDE);
  return {
    x,
    y,
    width: Math.min(MAX_SIDE, Math.ceil(spanX / unit)),
    height: Math.min(MAX_SIDE, Math.ceil(spanY / unit)),
    unit,
  };
}

/**
 * One alpha byte per mask pixel, row by row. Each box is a Gaussian-blurred rectangle
 * (separable, so exact per axis) and boxes join by their maximum, which keeps the union's
 * outline instead of brightening where halos overlap.
 */
export function haloAlpha(
  rects: readonly HaloRect[],
  plan: HaloPlan,
): Uint8ClampedArray {
  const alpha = new Uint8ClampedArray(plan.width * plan.height);
  const columns = new Float64Array(plan.width);
  const rows = new Float64Array(plan.height);
  for (const rect of rects) {
    const [c0, c1] = span(rect.x, rect.width, plan.x, plan.unit, plan.width);
    const [r0, r1] = span(rect.y, rect.height, plan.y, plan.unit, plan.height);
    for (let c = c0; c < c1; c++)
      columns[c] = spread(
        plan.x + (c + 0.5) * plan.unit,
        rect.x,
        rect.x + rect.width,
      );
    for (let r = r0; r < r1; r++)
      rows[r] = spread(
        plan.y + (r + 0.5) * plan.unit,
        rect.y,
        rect.y + rect.height,
      );
    for (let r = r0; r < r1; r++) {
      const offset = r * plan.width;
      for (let c = c0; c < c1; c++) {
        const value = Math.round(255 * rows[r]! * columns[c]!);
        if (value > alpha[offset + c]!) alpha[offset + c] = value;
      }
    }
  }
  return alpha;
}

/** The mask pixels one box can touch along an axis. */
function span(
  start: number,
  size: number,
  origin: number,
  unit: number,
  count: number,
): [number, number] {
  const first = Math.floor((start - HALO_PAD - origin) / unit);
  const last = Math.ceil((start + size + HALO_PAD - origin) / unit);
  return [Math.max(0, first), Math.min(count, last)];
}

/** A box's strength along one axis: 1 inside, half at `HALO_MID` out, 0 by `HALO_PAD`. */
function spread(at: number, start: number, end: number): number {
  return (
    normal((at - start + HALO_MID) / HALO_SIGMA) -
    normal((at - end - HALO_MID) / HALO_SIGMA)
  );
}

/** Standard normal CDF (Abramowitz and Stegun 7.1.26, error below 1.5e-7). */
function normal(z: number): number {
  const t = 1 / (1 + (0.3275911 * Math.abs(z)) / Math.SQRT2);
  const erf =
    1 -
    t *
      (0.254829592 +
        t *
          (-0.284496736 +
            t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
      Math.exp((-z * z) / 2);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}
