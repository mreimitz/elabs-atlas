/**
 * Cameras. `flat` is orthographic 2D on an 8 px grid; `iso` is true
 * isometric drawing (30° axes, no foreshortening) with positions in grid
 * cells `[col, row, level]`. Both map a world point to a screen point and a
 * face plane to an SVG matrix, so the same primitive code draws in either.
 *
 * World units are pixels. In `iso`, x grows with the column (screen right
 * and down), y with the row (screen left and down), z with the level (up).
 * The viewer looks along (-1, -1, -1): the +x, +y and +z faces are visible.
 */
import { CELL, GRID, LEVEL } from "./tokens.mjs";

const C30 = Math.cos(Math.PI / 6);
const S30 = 0.5;

function onStep(value, step, what) {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error(`${what} must be a number`);
  const q = value / step;
  if (Math.abs(q - Math.round(q)) > 1e-9)
    throw new Error(`${what} ${value} is not on the ${step} step`);
  return value;
}

/** Orthographic 2D camera; `at` and sizes are pixels on the 8 px grid. */
export function flat({ grid = GRID } = {}) {
  const cam = {
    kind: "flat",
    grid,
    /** A grid position `[x, y]`, checked against the grid, as world pixels. */
    place(at, what = "position") {
      if (!Array.isArray(at) || at.length < 2)
        throw new Error(`${what} must be [x, y]`);
      return [onStep(at[0], grid, what), onStep(at[1], grid, what), 0];
    },
    /** A length in pixels, checked against the grid. */
    span(value, what = "size") {
      return onStep(value, grid, what);
    },
    /** A free point (no grid check) as world pixels. */
    point(at) {
      return [at[0], at[1], at[2] ?? 0];
    },
    project([x, y, z = 0]) {
      return [x, y - z];
    },
    /** Local plane to screen; the flat camera has one plane, the page. */
    planeMatrix(_face, origin) {
      const [x, y] = cam.project(origin);
      return [1, 0, 0, 1, x, y];
    },
  };
  return Object.freeze(cam);
}

/** True isometric camera; `at` is `[col, row, level]` in cells (halves allowed). */
export function iso({ cell = CELL, level = LEVEL } = {}) {
  const cam = {
    kind: "iso",
    cell,
    level,
    /** A cell position `[col, row, level]` as world pixels. */
    place(at, what = "position") {
      if (!Array.isArray(at) || at.length < 2)
        throw new Error(`${what} must be [col, row, level]`);
      const [c, r, l = 0] = at;
      onStep(c, 0.5, `${what} column`);
      onStep(r, 0.5, `${what} row`);
      onStep(l, 0.5, `${what} level`);
      return [c * cell, r * cell, l * level];
    },
    /** A length in cells (halves allowed) as world pixels. */
    span(value, what = "size") {
      return onStep(value, 0.5, what) * cell;
    },
    /** A free cell point (fractions allowed) as world pixels. */
    point(at) {
      return [at[0] * cell, at[1] * cell, (at[2] ?? 0) * level];
    },
    project([x, y, z = 0]) {
      return [(x - y) * C30, (x + y) * S30 - z];
    },
    /**
     * The matrix from local plane coordinates (u right, v down) to screen.
     * `top`: u along +x, v along +y at the origin's height. `left`: the +y
     * face (u along +x, v down). `right`: the +x face (u along -y, v down).
     */
    planeMatrix(face, origin) {
      const [e, f] = cam.project(origin);
      if (face === "top") return [C30, S30, -C30, S30, e, f];
      if (face === "left") return [C30, S30, 0, 1, e, f];
      if (face === "right") return [C30, -S30, 0, 1, e, f];
      throw new Error(`unknown face "${face}"; use top, left or right`);
    },
  };
  return Object.freeze(cam);
}

/** The identity matrix. */
export const IDENTITY = Object.freeze([1, 0, 0, 1, 0, 0]);

/** Apply an SVG matrix [a, b, c, d, e, f] to a point. */
export function applyMatrix(m, [x, y]) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Compose two matrices: the result applies `inner` first, then `outer`. */
export function multiply(outer, inner) {
  const [a, b, c, d, e, f] = outer;
  const [A, B, C, D, E, F] = inner;
  return [
    a * A + c * B,
    b * A + d * B,
    a * C + c * D,
    b * C + d * D,
    a * E + c * F + e,
    b * E + d * F + f,
  ];
}

/**
 * Scale and offset that fit `points` (screen [x, y]) centred in a
 * `width` x `height` box with `pad` pixels kept clear on every side.
 */
export function fit(points, width, height, pad = 0) {
  if (!points.length) throw new Error("fit needs at least one point");
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const w = Math.max(maxX - minX, 1e-9);
  const h = Math.max(maxY - minY, 1e-9);
  const scale = Math.min((width - 2 * pad) / w, (height - 2 * pad) / h);
  const dx = (width - w * scale) / 2 - minX * scale;
  const dy = (height - h * scale) / 2 - minY * scale;
  return {
    scale,
    offset: [dx, dy],
    box: { minX, minY, maxX, maxY },
    matrix: [scale, 0, 0, scale, dx, dy],
  };
}
