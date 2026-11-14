/**
 * DG-175 — the isometric projection's numbers (docs/dialect-v2.md §15). Under `projection: iso`
 * every `at` is a cell `[col, row, level]` (a cell is 32 px across, a level 16 px high) and every
 * size is whole cells or levels, so a figure is written without arithmetic. The level of an
 * element is the height of the surface it stands on: a slab's top is at its level, so what
 * stands on it shares that level. Shared by the normalizer and the renderer. React-free.
 */
import type { IllustrationElementType } from "./illustration-types";

/** A cell across, a level high and a slab's thickness in pixels (the kit's CELL, LEVEL, SLAB). */
export const ISO_CELL_PX = 32;
export const ISO_LEVEL_PX = 16;
export const ISO_SLAB_PX = 8;

/** The furthest column or row from the origin. */
export const ISO_MAX_CELL = 64;
/** The highest (and lowest) level. */
export const ISO_MAX_LEVEL = 64;
/** The longest side, radius or band of an element, in cells. */
export const ISO_MAX_SPAN = 24;
/** The tallest element (a screen's or cylinder's height), in levels. */
export const ISO_MAX_HEIGHT = 64;
/** The largest stack gap, in levels. */
export const ISO_MAX_GAP = 16;

/** Footprint sizes `[w, d]` in cells (a screen: `[w cells, h levels]`) when `size` is not written. */
export const ISO_DEFAULT_SIZE: Readonly<
  Partial<Record<IllustrationElementType, readonly [number, number]>>
> = {
  tile: [1, 1],
  slab: [4, 3],
  stack: [4, 4],
  card: [2, 2],
  screen: [2, 3],
  // DG-182: a block `[w, d]` cells; a panel `[w cells, h levels]`.
  block: [1, 1],
  panel: [2, 2],
};

/** Other defaults, in cells and levels. */
export const ISO_DEFAULTS = {
  cube: 1,
  cylinderHeight: 2,
  ringThickness: 1,
  discCount: 3,
  /** From one stack layer's top to the next, in levels. */
  stackGap: 2,
  radius: {
    cylinder: 1,
    "disc-stack": 1,
    hexagon: 2,
    ring: 3,
    cone: 1,
  } as Readonly<Partial<Record<IllustrationElementType, number>>>,
  /** DG-182: a block's height in levels. */
  blockHeight: 1,
  /** DG-182: a cone's height in levels. */
  coneHeight: 2,
  /** DG-182: the corner radius in pixels of a block written `rounded: true`. */
  roundedRadius: 8,
  /** DG-182: a scene plinth's height in levels. */
  plinthHeight: 1,
  /** DG-182: how many cells a fitted plinth reaches past the elements. */
  plinthMargin: 1,
  /** DG-182: how many cells the floor grid reaches past the plinth (or the elements). */
  gridMargin: 3,
} as const;

/** DG-182: at most this many cells in a pipe's `path`. */
export const ISO_MAX_PIPE_POINTS = 16;
/** DG-182: at most this many details on one face. */
export const ISO_MAX_DETAILS = 24;

/** Element types with no isometric meaning: refused (`bad-element`) and not drawn. */
export const ISO_REFUSED: Readonly<
  Partial<Record<IllustrationElementType, string>>
> = {
  region:
    "A region is a flat frame; under projection: iso draw the area as a slab.",
};

/** The nearest whole number of `v`, at least `min`. */
export const isoWhole = (v: number, min = -Infinity) =>
  Math.max(min, Math.round(v));
