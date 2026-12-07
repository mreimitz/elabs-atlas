/**
 * Steady dots (owner 2026-12-06, DG-534): the paper's dots keep one on-screen size at every
 * zoom, and their spacing steps through powers of two of the 16-unit grid instead of growing
 * and shrinking with the camera. Between two steps the in-between dots fade in or out with the
 * zoom, so a step never pops. Every dot sits on the grid from the plane's origin, so a dot
 * under a box's corner stays put while zooming about any point. React free: `ground-painter.ts`
 * draws what this computes.
 */

/** The grid every level is a power-of-two multiple of, in flow units (a paper may name its own). */
export const DOT_GAP = 16;
/** The dot's diameter on screen in CSS pixels, at every zoom: the paper's 1.25 at 100 %. */
export const DOT_SIZE = 1.25;
/** The finest level, 16 x 2^-1 = 8 units: the arrow-key step. */
export const FINEST_LEVEL = -1;
/**
 * In-between dots show from `FADE_FROM` px of on-screen spacing and are full at `FADE_TO`: a
 * dot that shows is never nearer than 12 px to the next, and the fully drawn level is 16 to
 * 32 px apart.
 */
const FADE_FROM = 12;
const FADE_TO = 16;

/**
 * One level of dots. The first level of `dotLevels` draws a dot at every multiple of its gap;
 * a second draws only its multiples that the first leaves out, at its own opacity.
 */
export interface DotLevel {
  /** Flow units between two dots of this level. */
  gap: number;
  /** 0 to 1, rounded to three decimals. */
  opacity: number;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * The levels drawn at a zoom, coarsest first. The base level's on-screen spacing is 16 to
 * 32 px (32 at the finest level's limit, zoom 4); the next finer level fades in from 12 to
 * 16 px, eased on the zoom's logarithm, and becomes the base where it reaches 16.
 */
export function dotLevels(zoom: number, grid = DOT_GAP): DotLevel[] {
  const z = Math.max(zoom, 1e-6);
  // The base exponent n: 16 x 2^n x zoom in [16, 32), so 2^n x zoom in [1, 2).
  const n = Math.max(FINEST_LEVEL, Math.ceil(Math.log2(FADE_TO / (grid * z))));
  const levels: DotLevel[] = [{ gap: grid * 2 ** n, opacity: 1 }];
  if (n - 1 < FINEST_LEVEL) return levels;
  const gap = grid * 2 ** (n - 1);
  const t = Math.log2((gap * z) / FADE_FROM) / Math.log2(FADE_TO / FADE_FROM);
  const opacity = Math.round(smooth(Math.min(1, Math.max(0, t))) * 1000) / 1000;
  if (opacity > 0) levels.push({ gap, opacity });
  return levels;
}

const on = (value: number, gap: number) => Math.abs(value % gap) < 1e-9;

/**
 * The opacity of the dot at a flow position at a zoom: 0 where no level draws one (also off
 * the 8-unit grid).
 */
export function dotOpacity(
  x: number,
  y: number,
  zoom: number,
  grid = DOT_GAP,
): number {
  const [base, fine] = dotLevels(zoom, grid);
  if (on(x, base!.gap) && on(y, base!.gap)) return 1;
  if (fine && on(x, fine.gap) && on(y, fine.gap)) return fine.opacity;
  return 0;
}

/** One SVG pattern tile in screen pixels, for one level at one camera. */
export interface DotTile {
  gap: number;
  opacity: number;
  /** The tile's side. */
  size: number;
  /** The pattern's origin. */
  x: number;
  y: number;
  /** Dot centres inside the tile. */
  dots: readonly (readonly [number, number])[];
}

const wrap = (value: number, size: number) => ((value % size) + size) % size;

/**
 * The pattern tiles for a camera (`x`, `y`: where the flow origin is on screen; `zoom`). The
 * base level's tile is one gap with its dot in the middle; a finer level's tile is two of its
 * gaps with the coarse dot a quarter in, so its three in-between dots sit inside the tile
 * rather than on a clipped edge.
 */
export function dotTiles(
  x: number,
  y: number,
  zoom: number,
  grid = DOT_GAP,
): DotTile[] {
  return dotLevels(zoom, grid).map(({ gap, opacity }, index) => {
    if (index === 0) {
      const size = gap * zoom;
      const half = size / 2;
      return {
        gap,
        opacity,
        size,
        x: wrap(x - half, size),
        y: wrap(y - half, size),
        dots: [[half, half]],
      };
    }
    const size = 2 * gap * zoom;
    const near = size / 4;
    const far = (3 * size) / 4;
    return {
      gap,
      opacity,
      size,
      x: wrap(x - near, size),
      y: wrap(y - near, size),
      dots: [
        [far, near],
        [near, far],
        [far, far],
      ],
    };
  });
}
