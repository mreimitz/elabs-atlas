/**
 * Cameras. `flat` is orthographic 2D on an 8 px grid; `iso` is true
 * isometric drawing (30° axes, no foreshortening) with positions in grid
 * cells `[col, row, level]`. Both map a world point to a screen point and a
 * face plane to an SVG matrix, so the same primitive code draws in either.
 *
 * World units are pixels. x grows with the column, y with the row, z with
 * the level (up). DG-470: a 3D camera is an `orthographic` camera given by
 * its azimuth and elevation (degrees); `iso` is the fixed case azimuth 45°,
 * elevation atan(1/√2) ≈ 35.26°, where x runs screen right and down, y
 * screen left and down and the viewer looks along (-1, -1, -1), so the +x,
 * +y and +z faces are visible. The camera carries its view direction
 * (`view`, pointing at the viewer), which the solid module and the renderer
 * read for face visibility and depth order. `dimetric` is the 2:1 view: azimuth 45°, sine of
 * the elevation 0.5, ground axes at about 26.57°.
 */
import { CELL, GRID, LEVEL } from "./tokens.mjs";

const C30 = Math.cos(Math.PI / 6);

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

/**
 * Exact values a computed camera coefficient snaps to when it lies within 1e-12 of one (with
 * either sign): 0, 1/2, √2/2, √3/2 (as the kit has always drawn it, `Math.cos(π / 6)`) and 1.
 * So a camera at whole angles draws with the same numbers as its closed form, and `iso()` is
 * byte for byte the isometric drawing the kit made before cameras took angles.
 */
const EXACT = [0, 0.5, Math.SQRT1_2, C30, 1];
function exact(value) {
  for (const e of EXACT)
    if (Math.abs(Math.abs(value) - e) < 1e-12)
      return e === 0 ? 0 : value < 0 ? -e : e;
  return value;
}

/** A direction scaled so its largest component is ±1, each component snapped (`exact`). */
function direction(vector) {
  const m = Math.max(...vector.map(Math.abs));
  return Object.freeze(vector.map((v) => exact(v / m)));
}

function finite(value, what) {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error(`${what} must be a number`);
  return value;
}

/** The elevation of the isometric view in degrees: atan(1/√2) ≈ 35.26°. */
export const ISO_ELEVATION = (Math.atan(Math.SQRT1_2) * 180) / Math.PI;

/**
 * An orthographic 3D camera; `at` is `[col, row, level]` in cells (halves allowed).
 * `azimuth` (degrees) turns the viewer about the z axis: at 45 it stands on the +x, +y side.
 * `elevation` (degrees, above 0 and at most 90) raises it above the ground. `scale` is screen
 * pixels per world pixel across the view. The camera carries:
 * - `view`: the direction from the scene to the viewer, largest component ±1. A face whose
 *   normal has a positive dot product with it is seen; a point with a larger dot product is
 *   nearer.
 * - `right`: the ground direction that runs screen right, largest component ±1 (z is 0).
 * - `axes`: the screen images of the world unit vectors `{ x, y, z }`.
 */
export function orthographic({
  azimuth,
  elevation,
  scale = 1,
  cell = CELL,
  level = LEVEL,
  kind = "orthographic",
} = {}) {
  finite(azimuth, "azimuth");
  finite(elevation, "elevation");
  finite(scale, "scale");
  if (!(elevation > 0 && elevation <= 90))
    throw new Error(`elevation ${elevation} must be above 0 and at most 90`);
  if (!(scale > 0)) throw new Error(`scale ${scale} must be positive`);
  const a = (azimuth * Math.PI) / 180;
  const el = (elevation * Math.PI) / 180;
  const [sinA, cosA] = [Math.sin(a), Math.cos(a)];
  // The elevation's sine and cosine and the ground factor snap (`exact`), so a camera given as
  // "sine of the elevation 0.5" draws with exactly 0.5 and its ground axes at exactly 1 : 2.
  const [sinE, cosE] = [exact(Math.sin(el)), exact(Math.cos(el))];
  const h = exact(Math.max(Math.abs(sinA), Math.abs(cosA)));
  // Screen x = (x r0 + y r1) kx; screen y = (x w0 + y w1) ky - z kz.
  const [r0, r1] = direction([sinA, -cosA]);
  const [w0, w1] = direction([cosA, sinA]);
  const kx = exact(scale * h);
  const ky = exact(scale * h * sinE);
  const kz = exact(scale * cosE);
  const X = Object.freeze([exact(r0 * kx), exact(w0 * ky)]);
  const Y = Object.freeze([exact(r1 * kx), exact(w1 * ky)]);
  const Z = Object.freeze([0, exact(-kz)]);
  const cam = {
    kind,
    cell,
    level,
    azimuth,
    elevation,
    scale,
    view: direction([cosE * cosA, cosE * sinA, sinE]),
    right: Object.freeze([r0, r1, 0]),
    axes: Object.freeze({ x: X, y: Y, z: Z }),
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
      return [(x * r0 + y * r1) * kx, (x * w0 + y * w1) * ky - z * kz];
    },
    /**
     * The matrix from local plane coordinates (u right, v down) to screen.
     * `top`: u along +x, v along +y at the origin's height. `left`: the +y
     * face (u along +x, v down). `right`: the +x face (u along -y, v down).
     */
    planeMatrix(face, origin) {
      const [e, f] = cam.project(origin);
      if (face === "top") return [X[0], X[1], Y[0], Y[1], e, f];
      if (face === "left") return [X[0], X[1], 0, kz, e, f];
      if (face === "right") return [-Y[0], -Y[1], 0, kz, e, f];
      throw new Error(`unknown face "${face}"; use top, left or right`);
    },
  };
  return Object.freeze(cam);
}

/**
 * True isometric camera; `at` is `[col, row, level]` in cells (halves allowed). The fixed
 * case of `orthographic`: azimuth 45°, elevation `ISO_ELEVATION`, scale √(3/2), so the ground
 * axes run at 30° and every axis keeps its length.
 */
export function iso({ cell = CELL, level = LEVEL } = {}) {
  return orthographic({
    kind: "iso",
    azimuth: 45,
    elevation: ISO_ELEVATION,
    scale: Math.sqrt(1.5),
    cell,
    level,
  });
}

/** The elevation of the 2:1 view in degrees: its sine is 0.5. */
export const DIMETRIC_ELEVATION = 30;

/**
 * The 2:1 dimetric camera; `at` is `[col, row, level]` in cells (halves allowed). The fixed
 * case of `orthographic`: azimuth 45°, sine of the elevation 0.5, scale 1. Screen
 * `x = (x - y) cos 45°`, `y = (x + y) sin 45° / 2 - z cos 30°`, so the ground axes fall at
 * atan(1/2) ≈ 26.57° (two across for one down). It sees the +x, +y and +z faces, as `iso`
 * does, with +y on the left and +x on the right.
 */
export function dimetric({ cell = CELL, level = LEVEL } = {}) {
  return orthographic({
    kind: "dimetric",
    azimuth: 45,
    elevation: DIMETRIC_ELEVATION,
    scale: 1,
    cell,
    level,
  });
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
