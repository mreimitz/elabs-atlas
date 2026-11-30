/**
 * DG-182: solid modelling for the iso camera. A solid is a closed set of planar faces with
 * outward normals; drawing it fills each face the viewer sees in the tone its orientation gives
 * (top `paper`, faces turned screen-left `wash`, screen-right `shade`), strokes the faces in
 * their own fill so the strips of a curved side merge, and outlines only the edges where the
 * shape turns: silhouettes (one neighbour hidden) and creases (two faces of different smooth
 * groups). Details (`decals`) are drawn flat onto a face in that face's projection.
 *
 * World units are pixels, z up. DG-470: which faces are seen, which way a side turns and what
 * is nearer all come from the camera (`view`, `right` in `camera.mjs`); the helpers that take no
 * camera use the iso camera's.
 * DG-470: `drawSolids(cam, solids, { arcs: true })` writes circular footprints, rounded corners
 * and circular face details as exact elliptical arc commands, with the silhouette lines of a
 * curved side at the arcs' tangent points. The option is off by default: without it every path
 * is the polyline the kit has always written, byte for byte.
 * DG-471: a solid built with `crease: <inset px>` carries one crease ring, its top outline inset
 * by that distance, which `drawSolids` paints at the thin weight in `ink-mid` with the solid, in
 * its depth order, and only under the line profile (see `CREASE`). A solid without it draws as
 * before.
 * DG-472: `turnSolid(solid, { axis, about, degrees })` turns a built solid about a line parallel
 * to x, y or z; its faces, crease, details and exact curves turn with it. An unturned solid
 * carries no `turned` record and draws as before.
 * Nothing here names a raw colour: fills and strokes are tokens, painted by `paint`.
 */
import { iso } from "./camera.mjs";
import { iconElementFrom } from "./icon-core.mjs";
import {
  FONT,
  LINE_LOOK,
  LINE_PROFILE,
  STROKE,
  THIN_STROKE,
  paint,
  strokeWeightsOf,
} from "./tokens.mjs";

const EPS = 1e-6;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const ISO = iso();

/**
 * DG-470: the exact curves behind sampled outlines, for the arc option. A profile made by
 * `circleProfile` or `roundRectProfile` maps to its pieces in the profile plane (`arc`: centre
 * `c`, radius `r`, parameters `t0` to `t1`; `line`: `p0` to `p1`); a curved solid maps to the
 * pieces of its side (radius `[low, high]`), its axis, its two levels `a` and its side slope.
 * Weak maps keep the polylines and solids exactly the plain data they have always been.
 * The curves are keyed on the profile array itself, so treat a profile as immutable: a profile
 * moved or edited in place keeps its old curves and would draw arcs at the old position.
 */
const CURVES = new WeakMap();
const SOLID_CURVES = new WeakMap();

/** Default face tones, by orientation. */
export const FACE_TONES = Object.freeze({
  top: "paper",
  left: "wash",
  right: "shade",
});

/** Does the viewer of camera `cam` (default iso) see a face with normal `n`? */
export const facesViewer = (n, cam = ISO) => dot(n, cam.view) > EPS;

/**
 * The orientation class of a normal in camera `cam` (default iso): `top`, `bottom`, or the
 * screen side a side face turns to, `left` (in iso the +y face) or `right` (the +x face).
 */
export function orientation(n, cam = ISO) {
  if (n[2] > 0.5) return "top";
  if (n[2] < -0.5) return "bottom";
  return dot(n, cam.right) <= 0 ? "left" : "right";
}

function face(pts, n, smooth) {
  return { pts, n: unit(n), smooth: smooth ?? null };
}

function boxOf(points) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of points)
    for (let i = 0; i < 3; i += 1) {
      b[i] = Math.min(b[i], p[i]);
      b[i + 3] = Math.max(b[i + 3], p[i]);
    }
  return b;
}

/** Signed area of a 2D polygon (positive when counter-clockwise). */
export function area2d(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

function convex2d(pts) {
  let sign = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const c = pts[(i + 2) % pts.length];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < EPS) continue;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

/** World point from profile coordinates (p, q) and a position `a` along the axis. */
function axisPoint(axis, p, q, a) {
  if (axis === "z") return [p, q, a];
  if (axis === "x") return [a, p, q];
  if (axis === "y") return [p, a, q];
  throw new Error(`unknown axis "${axis}"; use x, y or z`);
}
const axisVector = (axis, p, q, a) => axisPoint(axis, p, q, a);

/**
 * Extrude a simple polygon `profile` (2D points; for axis z they are world x, y; for x they are
 * y, z; for y they are x, z) from `a0` to `a1` along `axis`. `smooth: true` makes the sides one
 * smooth surface (a cylinder, a rounded box): no seam lines between its strips.
 */
export function extrudeSolid(profile, axis, a0, a1, o = {}) {
  if (profile.length < 3) throw new Error("a profile needs three points");
  if (!(a1 > a0)) throw new Error("an extrusion needs a positive length");
  const pts = area2d(profile) < 0 ? [...profile].reverse() : profile;
  const group = o.smooth ? Symbol("sides") : null;
  const faces = [];
  const ring = (a) => pts.map(([p, q]) => axisPoint(axis, p, q, a));
  const low = ring(a0);
  const high = ring(a1);
  faces.push(face(high, axisVector(axis, 0, 0, 1), null));
  faces.push(face([...low].reverse(), axisVector(axis, 0, 0, -1), null));
  for (let i = 0; i < pts.length; i += 1) {
    const j = (i + 1) % pts.length;
    const [p0, q0] = pts[i];
    const [p1, q1] = pts[j];
    // Outward in the profile plane for a counter-clockwise polygon.
    const n = axisVector(axis, q1 - q0, -(p1 - p0), 0);
    faces.push(face([low[i], low[j], high[j], high[i]], n, group));
  }
  const solid = finish(faces, o, { convex: convex2d(pts) });
  // A smooth side over a known curve (not reversed, so its pieces run as its points do).
  const pieces = pts === profile && o.smooth ? CURVES.get(profile) : null;
  if (pieces)
    SOLID_CURVES.set(solid, {
      axis,
      a: [a0, a1],
      slope: 0,
      pieces: pieces.map((p) =>
        p.kind === "arc" ? { ...p, r: [p.r, p.r] } : p,
      ),
    });
  if (o.repeated) solid.repeated = true;
  if (o.crease != null) {
    if (axis !== "z")
      throw new Error(
        `a crease rings a solid's top; this solid runs along ${axis}, and only an upright (z) solid has a top`,
      );
    const top = [solid.box[3] - solid.box[0], solid.box[4] - solid.box[1]];
    const d = creaseInset(o, top);
    solid.crease = {
      inset: d,
      top,
      z: a1,
      ring: insetRing(pts, pts === profile, d, solid.convex),
    };
  }
  return solid;
}

/** A ring of `seg` points around (cx, cy). */
export function circleProfile(cx, cy, r, seg = 40) {
  const out = Array.from({ length: seg }, (_, i) => {
    const a = (i / seg) * Math.PI * 2;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
  CURVES.set(out, [{ kind: "arc", c: [cx, cy], r, t0: 0, t1: Math.PI * 2 }]);
  return frozen(out);
}

/** A rectangle with corners rounded by `r` (`seg` points per corner). */
export function roundRectProfile(x, y, w, d, r, seg = 6) {
  const rr = Math.max(0, Math.min(r, w / 2, d / 2));
  if (rr < EPS)
    return [
      [x, y],
      [x + w, y],
      [x + w, y + d],
      [x, y + d],
    ];
  const out = [];
  const corners = [
    [x + w - rr, y + rr, -90],
    [x + w - rr, y + d - rr, 0],
    [x + rr, y + d - rr, 90],
    [x + rr, y + rr, 180],
  ];
  for (const [cx, cy, a0] of corners)
    for (let s = 0; s <= seg; s += 1) {
      const a = ((a0 + (90 * s) / seg) * Math.PI) / 180;
      out.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
    }
  const pieces = [];
  corners.forEach(([cx, cy, a0], i) => {
    const t0 = (a0 * Math.PI) / 180;
    pieces.push({ kind: "arc", c: [cx, cy], r: rr, t0, t1: t0 + Math.PI / 2 });
    const [nx, ny, n0] = corners[(i + 1) % 4];
    const p0 = [
      cx + rr * Math.cos(t0 + Math.PI / 2),
      cy + rr * Math.sin(t0 + Math.PI / 2),
    ];
    const p1 = [
      nx + rr * Math.cos((n0 * Math.PI) / 180),
      ny + rr * Math.sin((n0 * Math.PI) / 180),
    ];
    if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > EPS)
      pieces.push({ kind: "line", p0, p1 });
  });
  CURVES.set(out, pieces);
  return frozen(out);
}

/**
 * DG-471: a profile whose exact curves are known is frozen, points and all: its curves are keyed
 * on the array, so an edit after the fact would draw arcs that no longer match its points.
 */
function frozen(profile) {
  for (const p of profile) Object.freeze(p);
  return Object.freeze(profile);
}

/** A box solid from its world box `[x0, y0, z0, x1, y1, z1]`; `radius` rounds the upright edges. */
export function boxSolid(box, o = {}) {
  const [x0, y0, z0, x1, y1, z1] = box;
  const r = o.radius ?? 0;
  const profile = roundRectProfile(x0, y0, x1 - x0, y1 - y0, r);
  return extrudeSolid(profile, "z", z0, z1, { ...o, smooth: r > 0 });
}

/** A cylinder along `axis` (default z) with centre (c0, c1) in the profile plane. */
export function cylinderSolid(centre, r, a0, a1, o = {}) {
  const axis = o.axis ?? "z";
  const profile = circleProfile(centre[0], centre[1], r, o.segments ?? 40);
  return extrudeSolid(profile, axis, a0, a1, { ...o, smooth: true });
}

/**
 * An upright frustum (a cone when `r1` is 0) centred at (cx, cy) from z0 (radius r0) to z1
 * (radius r1). Its side is one smooth surface.
 */
export function frustumSolid(cx, cy, z0, z1, r0, r1, o = {}) {
  if (!(z1 > z0)) throw new Error("a cone needs a positive height");
  const seg = o.segments ?? 40;
  const group = Symbol("side");
  const low = circleProfile(cx, cy, r0, seg).map(([x, y]) => [x, y, z0]);
  const high = circleProfile(cx, cy, r1, seg).map(([x, y]) => [x, y, z1]);
  const faces = [face([...low].reverse(), [0, 0, -1], null)];
  if (r1 > EPS) faces.push(face(high, [0, 0, 1], null));
  const slope = (r0 - r1) / (z1 - z0);
  for (let i = 0; i < seg; i += 1) {
    const j = (i + 1) % seg;
    const a = ((i + 0.5) / seg) * Math.PI * 2;
    const n = [Math.cos(a), Math.sin(a), slope];
    const pts =
      r1 > EPS ? [low[i], low[j], high[j], high[i]] : [low[i], low[j], high[i]];
    faces.push(face(pts, n, group));
  }
  const solid = finish(faces, o, { convex: true });
  SOLID_CURVES.set(solid, {
    axis: "z",
    a: [z0, z1],
    slope,
    pieces: [{ kind: "arc", c: [cx, cy], r: [r0, r1], t0: 0, t1: Math.PI * 2 }],
  });
  if (o.repeated) solid.repeated = true;
  if (o.crease != null) {
    if (!(r1 > EPS))
      throw new Error("a cone has no top, so it carries no crease");
    const d = creaseInset(o, [2 * r1, 2 * r1]);
    solid.crease = {
      inset: d,
      top: [2 * r1, 2 * r1],
      z: z1,
      ring: circleProfile(cx, cy, r1 - d, seg),
    };
  }
  return solid;
}

/**
 * DG-471: the crease rule of the line profile (`atlas-line/1`, RS-15 line look, rule 4). A solid
 * may carry one crease ring, its top outline inset by `crease` world pixels, drawn at the thin
 * weight in `ink-mid`. The inset is `share` (1 to 2.5 %) of the object's width and under half the
 * solid's shorter top side; a solid marked `repeated` (keys, slats, fins: the dense rule) and a
 * solid whose shorter top side is drawn under `thin` pixels carry none. A crease that breaks a
 * rule is refused with an error, never dropped, so the author sees the mistake.
 */
export const CREASE = Object.freeze({
  tone: "ink-mid",
  share: Object.freeze([0.01, 0.025]),
  thin: 4,
});

/** The checked inset of `o.crease` on a solid whose top is `top` [w, d] world pixels. */
function creaseInset(o, top) {
  const d = o.crease;
  if (typeof d !== "number" || !Number.isFinite(d) || !(d > 0))
    throw new Error(
      `crease must be a positive inset in world pixels, not ${JSON.stringify(d)}`,
    );
  if (o.repeated)
    throw new Error(
      "a repeated solid carries no crease (the dense rule: keys, slats and fins keep their top outline alone)",
    );
  const side = Math.min(top[0], top[1]);
  if (!(d < side / 2))
    throw new Error(
      `crease ${d} must be under half the solid's shorter top side (${r2(side)} px): under ${r2(side / 2)}`,
    );
  return d;
}

/**
 * The top outline `pts` (counter-clockwise) inset by `d`, as a new profile: a circle or rounded
 * rectangle the kit made (`exact`, so its curves are known) gives the same shape smaller, with
 * its own curves for the arc option; any other convex outline has each side moved in by `d`.
 * The solid's own profile is never changed (its curves are keyed on it).
 */
function insetRing(pts, exact, d, convex) {
  const pieces = exact ? CURVES.get(pts) : null;
  const arcs = pieces?.filter((p) => p.kind === "arc") ?? [];
  if (pieces && pieces.length === 1 && arcs.length === 1) {
    const [{ c, r }] = arcs;
    return circleProfile(c[0], c[1], r - d, pts.length);
  }
  if (pieces && arcs.length === 4) {
    const r = arcs[0].r;
    const xs = arcs.map((a) => a.c[0]);
    const ys = arcs.map((a) => a.c[1]);
    const x0 = Math.min(...xs) - r;
    const y0 = Math.min(...ys) - r;
    const x1 = Math.max(...xs) + r;
    const y1 = Math.max(...ys) + r;
    return roundRectProfile(
      x0 + d,
      y0 + d,
      x1 - x0 - 2 * d,
      y1 - y0 - 2 * d,
      Math.max(0, r - d),
      pts.length / 4 - 1,
    );
  }
  if (!convex) throw new Error("a crease needs a convex top outline");
  const n = pts.length;
  const inward = (i) => {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l < EPS)
      throw new Error("a crease needs a top outline without repeated points");
    return [-(q[1] - p[1]) / l, (q[0] - p[0]) / l];
  };
  const out = pts.map((p, i) => {
    const a = inward((i - 1 + n) % n);
    const b = inward(i);
    const k = d / (1 + a[0] * b[0] + a[1] * b[1]);
    return [p[0] + (a[0] + b[0]) * k, p[1] + (a[1] + b[1]) * k];
  });
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const e = sub2(pts[j], pts[i]);
    const f = sub2(out[j], out[i]);
    if (!(e[0] * f[0] + e[1] * f[1] > EPS))
      throw new Error(`crease ${d} is too deep for this top outline`);
  }
  return out;
}

/**
 * DG-472: `solid` turned by `degrees` (the right-hand rule) about the line through `about`
 * (`[x, y, z]`, world pixels) parallel to `axis` (`x`, `y` or `z`): a figure model's `turn`. A new
 * solid; `solid` itself, its profile and its curves are not touched. Its faces, normals, box,
 * crease ring, face details and exact curves all turn with it, so a turned solid is drawn with
 * the faces this camera sees, in their depth order, and under the arc option with exact
 * elliptical arcs: a turn about the solid's own axis keeps its circles and rounded corners
 * circular in their plane, a turn off it draws them as the ellipses they project to. Smooth
 * groups stay. A turned solid may be turned again (the turns compose). A turn of a whole number
 * of full turns (0 degrees among them) returns a copy with the same placement as `solid` (an
 * unturned solid gives an unturned copy, drawn byte for byte as `solid`; an already turned one
 * gives a copy of the turned solid).
 * The crease's thin rule is measured at rest (a turn does not make a solid thinner), and a crease
 * or face detail whose face is turned away from the camera is not drawn.
 */
export function turnSolid(solid, turn) {
  if (turn === null || typeof turn !== "object" || Array.isArray(turn))
    throw new Error(
      "turnSolid: give the turn as { axis, about: [x, y, z], degrees }",
    );
  const { axis, about, degrees } = turn;
  if (!["x", "y", "z"].includes(axis))
    throw new Error(
      `turnSolid: axis must be x, y or z, not ${JSON.stringify(axis)}`,
    );
  if (
    !Array.isArray(about) ||
    about.length !== 3 ||
    !about.every(Number.isFinite)
  )
    throw new Error(
      `turnSolid: about must be a point [x, y, z], not ${JSON.stringify(about)}`,
    );
  if (!Number.isFinite(degrees))
    throw new Error(
      `turnSolid: degrees must be a finite number, not ${JSON.stringify(degrees)}`,
    );
  const out = { ...solid, decals: solid.decals.map((d) => ({ ...d })) };
  if (SOLID_CURVES.has(solid)) SOLID_CURVES.set(out, SOLID_CURVES.get(solid));
  if (degrees % 360 === 0) return out;
  const t = (degrees * Math.PI) / 180;
  const [c, s] = [Math.cos(t), Math.sin(t)];
  const r =
    axis === "x"
      ? [1, 0, 0, 0, c, -s, 0, s, c]
      : axis === "y"
        ? [c, 0, s, 0, 1, 0, -s, 0, c]
        : [c, -s, 0, s, c, 0, 0, 0, 1];
  // This turn after any earlier one: p -> r (m p + t0 - about) + about.
  const prev = solid.turned ?? {
    m: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    t: [0, 0, 0],
    box: solid.box,
  };
  const m = [0, 1, 2].flatMap((i) =>
    [0, 1, 2].map((j) =>
      [0, 1, 2].reduce((v, k) => v + r[i * 3 + k] * prev.m[k * 3 + j], 0),
    ),
  );
  const moved = mulVec(
    r,
    prev.t.map((v, i) => v - about[i]),
  );
  const turned = {
    m,
    t: moved.map((v, i) => v + about[i]),
    box: prev.box,
  };
  const around = (p) =>
    mulVec(
      r,
      p.map((v, i) => v - about[i]),
    ).map((v, i) => v + about[i]);
  out.faces = solid.faces.map((f) => ({
    pts: f.pts.map(around),
    n: mulVec(r, f.n),
    smooth: f.smooth,
  }));
  out.box = boxOf(out.faces.flatMap((f) => f.pts));
  out.turned = turned;
  if (solid.crease) out.crease = { ...solid.crease };
  return out;
}

/** The 3 x 3 matrix `m` (row major) times `v`. */
function mulVec(m, v) {
  return [0, 1, 2].map(
    (i) => m[i * 3] * v[0] + m[i * 3 + 1] * v[1] + m[i * 3 + 2] * v[2],
  );
}

/** World point `p` under a turn record `{ m, t }`: m p + t. */
function applyTurn({ m, t }, p) {
  const q = mulVec(m, p);
  return [q[0] + t[0], q[1] + t[1], q[2] + t[2]];
}

/** The rest-to-drawn map of a solid (identity for an unturned one) and its normal map. */
function turnOf(solid) {
  const tr = solid.turned;
  if (!tr) return { point: (p) => p, vector: (v) => v };
  return { point: (p) => applyTurn(tr, p), vector: (v) => mulVec(tr.m, v) };
}

/** The outward normal of a face of a world box, as `faceFrame` names it. */
const FRAME_NORMAL = Object.freeze({
  top: [0, 0, 1],
  left: [0, 1, 0],
  right: [1, 0, 0],
});

/**
 * The face frame a detail on `solid`'s face `where` is drawn in: `faceFrame` of its box, or for a
 * turned solid the frame of its box at rest, turned with it (null when that face is turned away
 * from camera `cam`).
 */
function frameOf(solid, where, cam) {
  if (!solid.turned) return faceFrame(solid.box, where);
  const { point, vector } = turnOf(solid);
  if (!facesViewer(vector(FRAME_NORMAL[where]), cam)) return null;
  const f = faceFrame(solid.turned.box, where);
  return { ...f, o: point(f.o), u: vector(f.u), v: vector(f.v) };
}

function finish(faces, o, { convex }) {
  return {
    faces,
    box: boxOf(faces.flatMap((f) => f.pts)),
    convex,
    tones: { ...FACE_TONES, ...(o.faces ?? {}) },
    line: {
      stroke: o.stroke ?? "ink",
      weight: o.weight ?? STROKE.emphasis,
    },
    decals: [],
  };
}

/**
 * Details on a face of `solid`: `where` is `top`, `left` (the +y face) or `right` (the +x
 * face) of the solid's world box; `shapes` are in that face's plane, in pixels from its back
 * top corner (u to the right, v down; on the top, u along +x and v along +y). See `decalNodes`.
 */
export function decal(solid, where, shapes) {
  if (!["top", "left", "right"].includes(where))
    throw new Error(`unknown face "${where}"; use top, left or right`);
  solid.decals.push({ where, shapes });
  return solid;
}

/** The face frame of a world box: origin, u and v directions and the face's size. */
export function faceFrame(box, where) {
  const [x0, y0, z0, x1, y1, z1] = box;
  if (where === "top")
    return {
      o: [x0, y0, z1],
      u: [1, 0, 0],
      v: [0, 1, 0],
      w: x1 - x0,
      h: y1 - y0,
    };
  if (where === "left")
    return {
      o: [x0, y1, z1],
      u: [1, 0, 0],
      v: [0, 0, -1],
      w: x1 - x0,
      h: z1 - z0,
    };
  return {
    o: [x1, y1, z1],
    u: [0, -1, 0],
    v: [0, 0, -1],
    w: y1 - y0,
    h: z1 - z0,
  };
}

// ----------------------------------------------------------------- drawing

const node = (name, attrs, children = []) => {
  const clean = {};
  for (const [k, v] of Object.entries(attrs)) if (v != null) clean[k] = v;
  return { name, attrs: clean, children, text: "" };
};

function stroke(token, weight) {
  return {
    stroke: paint(token),
    "stroke-width": weight,
    "vector-effect": "non-scaling-stroke",
    "stroke-linejoin": "round",
    "stroke-linecap": "round",
  };
}

const r2 = (v) => Math.round(v * 100) / 100;
const pointText = ([x, y]) => `${r2(x)} ${r2(y)}`;
const ringPath = (pts) => `M${pts.map(pointText).join("L")}Z`;
const linePath = (pts) => `M${pts.map(pointText).join("L")}`;

const toneOf = (solid, f, cam) => {
  const o = orientation(f.n, cam);
  return solid.tones[o === "bottom" ? "top" : o];
};
/** Mean nearness of `pts` along the view direction `v` (larger is nearer). */
const depth = (pts, v) =>
  pts.reduce((s, p) => s + p[0] * v[0] + p[1] * v[1] + p[2] * v[2], 0) /
  pts.length;

/** Edges of a solid worth an outline: silhouettes and creases between smooth groups. */
function outlineEdges(solid, cam) {
  const key = (p) => p.map((v) => v.toFixed(3)).join(",");
  const edges = new Map();
  solid.faces.forEach((f) =>
    f.pts.forEach((p, i) => {
      const q = f.pts[(i + 1) % f.pts.length];
      const k = [key(p), key(q)].sort().join("|");
      let e = edges.get(k);
      if (!e) edges.set(k, (e = { a: p, b: q, faces: [] }));
      e.faces.push(f);
    }),
  );
  const out = [];
  for (const e of edges.values()) {
    const seen = e.faces.filter((f) => facesViewer(f.n, cam));
    if (!seen.length) continue;
    const [f, g] = e.faces;
    const turn =
      e.faces.length === 1 ||
      seen.length === 1 ||
      f.smooth == null ||
      f.smooth !== g.smooth;
    if (turn) out.push(e);
  }
  return out;
}

/**
 * The SVG nodes for `solids` in the 3D camera `cam` (`iso`), back to front within this list
 * (the caller depth-sorts parts). `icons` resolves an icon decal (as in `primitives.mjs`).
 */
export function drawSolids(
  cam,
  solids,
  { icons, arcs = false, profile, object, scale = 1 } = {},
) {
  if (cam.kind === "flat" || !cam.view)
    throw new Error("solids need a 3D camera such as iso");
  const creased = solids.filter((s) => s.crease);
  const crease = creased.length
    ? creaseLine(cam, creased, profile, object, scale)
    : null;
  const out = [];
  for (const solid of orderSolids(solids, cam))
    out.push(...drawSolid(cam, solid, icons, arcs, crease));
  return out;
}

/**
 * DG-471: check the creases of one `drawSolids` call against the line profile's rules and
 * return the stroke they are drawn with. `profile` must be `LINE_PROFILE` (the thin weight
 * exists nowhere else) and `object` the whole object's world box, whose width (its larger
 * ground extent) bounds the inset; each solid's shorter top side is measured as this camera
 * draws it.
 */
function creaseLine(cam, creased, profile, object, scale) {
  if (profile !== LINE_PROFILE)
    throw new Error(
      `a crease is drawn only under the line profile: pass profile "${LINE_PROFILE}"${profile == null ? "" : `, not "${profile}"`}`,
    );
  const weight = strokeWeightsOf(profile).find((w) => w === THIN_STROKE);
  if (weight == null)
    throw new Error(
      `the thin weight ${THIN_STROKE} is not allowed under ${profile}`,
    );
  if (!facesViewer([0, 0, 1], cam))
    throw new Error(
      "a crease rings a solid's top; this camera does not see tops",
    );
  if (
    !Array.isArray(object) ||
    object.length !== 6 ||
    !object.every(Number.isFinite)
  )
    throw new Error(
      "a crease needs the object's world box (object: [x0, y0, z0, x1, y1, z1]) for its inset bound",
    );
  for (const { box } of creased)
    if (!box.every((v, i) => (i < 3 ? v >= object[i] : v <= object[i])))
      throw new Error(
        `a creased solid must lie inside its object's box: box [${box.map(r2).join(", ")}] is not inside object [${object.map(r2).join(", ")}]`,
      );
  const width = Math.max(object[3] - object[0], object[4] - object[1]);
  const [lo, hi] = CREASE.share;
  const o = cam.project([0, 0, 0]);
  // DG-471: `scale` is drawn pixels per world pixel (1, or the plate's after `render`'s fit).
  if (!(Number.isFinite(scale) && scale > 0))
    throw new Error(
      `scale must be a positive number, not ${JSON.stringify(scale)}`,
    );
  const drawn = (v) => Math.hypot(...sub2(cam.project(v), o)) * scale;
  for (const { crease: c } of creased) {
    const share = c.inset / width;
    if (!(share >= lo - 1e-9 && share <= hi + 1e-9))
      throw new Error(
        `crease ${c.inset} is ${r2(share * 100)} % of the object's width (${r2(width)} px); it must be ${lo * 100} to ${hi * 100} %: ${r2(lo * width)} to ${r2(hi * width)}`,
      );
    const side = Math.min(drawn([c.top[0], 0, 0]), drawn([0, c.top[1], 0]));
    if (side < CREASE.thin)
      throw new Error(
        `a thin solid carries no crease: its shorter top side is drawn ${r2(side)} px, under ${CREASE.thin}`,
      );
  }
  return stroke(CREASE.tone, weight);
}

/**
 * DG-471: `solid` in the line look (RS-15 line look, rules 1 to 3): every face filled `paper`, the
 * outline at 1 px in `line`, and flat marks on its faces in `ink-mark` at the thin weight unless a
 * mark names its own stroke or weight. A new solid: `solid` itself, its profile and its curves are
 * not touched (curves are keyed on the profile and the solid, so the copy shares them). A face
 * detail a line figure does not carry (`LINE_LOOK.details`) is refused. `faces` (`{ top, side }`)
 * fills a solid accent hero's tops and sides instead of `paper`.
 */
export function lineSolid(solid, line, { crease = true, faces } = {}) {
  // DG-471: a filled hero (`LINE_HEROES[...].faces`) takes its top and side tones instead.
  const top = faces?.top ?? LINE_LOOK.face;
  const side = faces?.side ?? LINE_LOOK.face;
  const out = {
    ...solid,
    tones: { top, left: side, right: side },
    line: { stroke: line, weight: LINE_LOOK.outline },
    decals: solid.decals.map(({ where, shapes }) => ({
      where,
      shapes: shapes.map((shape) => {
        const kind = LINE_LOOK.details.find((k) => Object.hasOwn(shape, k));
        if (kind)
          throw new Error(
            `a line figure carries no "${kind}" face detail: it stays wordless and its faces plain`,
          );
        if (shape.icon || shape.led) return shape;
        return {
          ...shape,
          stroke: shape.stroke ?? (shape.fill ? undefined : LINE_LOOK.mark),
          weight: shape.weight ?? THIN_STROKE,
        };
      }),
    })),
  };
  if (!crease) delete out.crease;
  if (SOLID_CURVES.has(solid)) SOLID_CURVES.set(out, SOLID_CURVES.get(solid));
  return out;
}

/**
 * DG-471: the solids a part is drawn from, kept beside the part, never on it, so a part stays the
 * plain data it has always been; `render` redraws them under the line profile.
 */
const PART_SOLIDS = new WeakMap();

/**
 * Record `made`'s solids (`{ solids, options, after }`, plus `drawn`, the elements drawn then as
 * JSON text, when they were drawn at once); the primitives call it.
 */
export function recordSolids(made, record) {
  PART_SOLIDS.set(made, record);
}

/** The solids record of a part (`{ solids, options, after, drawn? }`), or null when it has none. */
export function solidsOf(made) {
  return PART_SOLIDS.get(made) ?? null;
}

/**
 * DG-471: what a stage built without the line profile added unasked (`"grid"`, its floor grid, or
 * `"float"`, its floating group), kept beside the part like its solids; a line figure stands on
 * nothing and floats only when asked, so `render` refuses it under the line profile.
 */
const STAGE_DEFAULTS = new WeakMap();

/** Record that a stage added `made` unasked (`"grid"` or `"float"`); `stage` calls it. */
export function recordStageDefault(made, what) {
  STAGE_DEFAULTS.set(made, what);
}

/** What a stage added unasked in `made` (`"grid"` or `"float"`), or null. */
export function stageDefaultOf(made) {
  return STAGE_DEFAULTS.get(made) ?? null;
}

/**
 * DG-471: a solid's shape as text, its points relative to its box's low corner (2 decimals), with
 * its crease and face details: two solids with the same text are the same part moved.
 */
export function solidShape(solid) {
  const [x0, y0, z0] = solid.box;
  return JSON.stringify([
    solid.faces.map((f) =>
      f.pts.map(([x, y, z]) => [r2(x - x0), r2(y - y0), r2(z - z0)]),
    ),
    solid.crease ? r2(solid.crease.inset) : null,
    solid.decals,
  ]);
}

/** The crease ring of a solid as one path in camera `cam`, exact arcs where its curves are known. */
function creaseNode(cam, { ring, z }, line, arcs, point = (p) => p) {
  const proj = ([p, q]) => cam.project(point([p, q, z]));
  return node("path", {
    d:
      arcs && CURVES.has(ring)
        ? curvePath(CURVES.get(ring), proj)
        : ringPath(ring.map(proj)),
    fill: "none",
    ...line,
  });
}

function drawSolid(cam, solid, icons, arcs, crease) {
  if (arcs && SOLID_CURVES.has(solid))
    return drawCurvedSolid(cam, solid, SOLID_CURVES.get(solid), icons, crease);
  const out = [];
  const seen = solid.faces
    .filter((f) => facesViewer(f.n, cam))
    .sort((a, b) => depth(a.pts, cam.view) - depth(b.pts, cam.view));
  const edges = outlineEdges(solid, cam);
  const P = (p) => cam.project(p);
  const edgePath = (list) =>
    list.map((e) => linePath([P(e.a), P(e.b)])).join("");
  if (solid.convex) {
    // One path per run of faces in the same tone, then all outlines.
    let run = null;
    for (const f of seen) {
      const tone = toneOf(solid, f, cam);
      if (!run || run.tone !== tone) out.push((run = { tone, d: [] }));
      run.d.push(ringPath(f.pts.map(P)));
    }
    for (let i = 0; i < out.length; i += 1) {
      const { tone, d } = out[i];
      out[i] = node("path", {
        d: d.join(""),
        fill: paint(tone),
        ...stroke(tone, STROKE.detail),
      });
    }
    if (edges.length)
      out.push(
        node("path", {
          d: edgePath(edges),
          fill: "none",
          ...stroke(solid.line.stroke, solid.line.weight),
        }),
      );
  } else {
    // A concave solid can hide its own edges: each face with its outline, back to front.
    for (const f of seen) {
      const tone = toneOf(solid, f, cam);
      out.push(
        node("path", {
          d: ringPath(f.pts.map(P)),
          fill: paint(tone),
          ...stroke(tone, STROKE.detail),
        }),
      );
      const own = edges.filter((e) => e.faces.includes(f));
      if (own.length)
        out.push(
          node("path", {
            d: edgePath(own),
            fill: "none",
            ...stroke(solid.line.stroke, solid.line.weight),
          }),
        );
    }
  }
  if (crease && solid.crease && creaseSeen(cam, solid))
    out.push(creaseNode(cam, solid.crease, crease, arcs, turnOf(solid).point));
  for (const { where, shapes } of solid.decals) {
    const frame = frameOf(solid, where, cam);
    if (frame)
      out.push(
        ...decalNodes(cam, frame, shapes, icons, arcs ? { arcs } : undefined),
      );
  }
  return out;
}

/**
 * DG-472: is the top face, the one the crease rings, turned toward the camera? Always so for an
 * unturned solid (`creaseLine` checks).
 */
function creaseSeen(cam, solid) {
  return !solid.turned || facesViewer(turnOf(solid).vector([0, 0, 1]), cam);
}

/**
 * Order solids back to front for camera `cam` (default iso) by their world boxes: a separating
 * axis the view runs along, else the centre's nearness along the view.
 */
export function orderSolids(solids, cam = ISO) {
  const v = cam.view;
  const left = [...solids];
  const out = [];
  const before = (a, b) => {
    for (let i = 0; i < 3; i += 1) {
      if (v[i] === 0) continue;
      // Wholly lower on an axis is farther when the viewer is on its + side.
      if (a.box[i + 3] <= b.box[i] + EPS) return v[i] > 0;
      if (b.box[i + 3] <= a.box[i] + EPS) return v[i] < 0;
    }
    const c = (x) =>
      x.box[0] * v[0] +
      x.box[3] * v[0] +
      x.box[1] * v[1] +
      x.box[4] * v[1] +
      x.box[2] * v[2] +
      x.box[5] * v[2];
    return c(a) <= c(b);
  };
  while (left.length) {
    let i = left.findIndex((a) => left.every((b) => a === b || !before(b, a)));
    if (i < 0) i = 0;
    out.push(...left.splice(i, 1));
  }
  return out;
}

// -------------------------------------------------------------- exact arcs

const QUARTER = Math.PI / 2;

/**
 * Path commands along the ellipse `centre + a cos t + b sin t` (screen) from parameter `t0` to
 * `t1`: one arc command per quarter turn or less, so no command spans a half turn, where a
 * rounded radius would move the centre a reader computes. An ellipse seen edge on is a segment
 * and is written as lines.
 */
function arcCommands(centre, a, b, t0, t1) {
  const at = (t) => [
    centre[0] + a[0] * Math.cos(t) + b[0] * Math.sin(t),
    centre[1] + a[1] * Math.cos(t) + b[1] * Math.sin(t),
  ];
  // The principal radii and rotation from the conjugate half diameters a and b.
  const qxx = a[0] * a[0] + b[0] * b[0];
  const qyy = a[1] * a[1] + b[1] * b[1];
  const qxy = a[0] * a[1] + b[0] * b[1];
  const mean = (qxx + qyy) / 2;
  const spread = Math.hypot((qxx - qyy) / 2, qxy);
  const rx = Math.sqrt(mean + spread);
  const ry = Math.sqrt(Math.max(0, mean - spread));
  const n = Math.max(1, Math.ceil(Math.abs(t1 - t0) / QUARTER - 1e-9));
  let out = "";
  if (rx < EPS) return out;
  if (ry < 1e-3) {
    for (let s = 1; s <= n * 4; s += 1)
      out += `L${pointText(at(t0 + ((t1 - t0) * s) / (n * 4)))}`;
    return out;
  }
  const phi = (Math.atan2(2 * qxy, qxx - qyy) * 90) / Math.PI;
  // Rising t turns the positive way on screen (y down) when a turns to b positively.
  const cross = a[0] * b[1] - a[1] * b[0];
  const sweep = cross > 0 === t1 > t0 ? 1 : 0;
  for (let s = 1; s <= n; s += 1)
    out += `A${r2(rx)} ${r2(ry)} ${r2(phi)} 0 ${sweep} ${pointText(at(t0 + ((t1 - t0) * s) / n))}`;
  return out;
}

const segStart = (s) =>
  s.kind === "line"
    ? s.p0
    : [s.c[0] + s.r * Math.cos(s.t0), s.c[1] + s.r * Math.sin(s.t0)];

/** Commands (no move) along pieces of a plane drawn by the affine map `proj`. */
function chainCommands(segs, proj) {
  let out = "";
  for (const s of segs) {
    if (s.kind === "line") {
      out += `L${pointText(proj(s.p1))}`;
      continue;
    }
    if (s.r < EPS) continue;
    const c = proj(s.c);
    const a = sub2(proj([s.c[0] + s.r, s.c[1]]), c);
    const b = sub2(proj([s.c[0], s.c[1] + s.r]), c);
    out += arcCommands(c, a, b, s.t0, s.t1);
  }
  return out;
}

/** A closed path along pieces of a plane; a last straight piece is the close itself. */
function curvePath(segs, proj) {
  const body = segs.at(-1)?.kind === "line" ? segs.slice(0, -1) : segs;
  return `M${pointText(proj(segStart(segs[0])))}${chainCommands(body, proj)}Z`;
}

/** Roots of `f` on [t0, t1] (sign changes on a half-degree grid, then bisection). */
function roots(f, t0, t1) {
  const n = Math.max(4, Math.ceil((t1 - t0) / (Math.PI / 360)));
  const out = [];
  let prev = f(t0);
  for (let k = 1; k <= n; k += 1) {
    const t = t0 + ((t1 - t0) * k) / n;
    const v = f(t);
    if (v === 0 && k < n) out.push(t);
    else if (prev !== 0 && Math.sign(prev) * Math.sign(v) < 0) {
      let lo = t0 + ((t1 - t0) * (k - 1)) / n;
      let hi = t;
      for (let i = 0; i < 60; i += 1) {
        const mid = (lo + hi) / 2;
        if (Math.sign(f(mid)) === Math.sign(prev)) lo = mid;
        else hi = mid;
      }
      out.push((lo + hi) / 2);
    }
    prev = v;
  }
  return out;
}

/**
 * A curved convex solid (`SOLID_CURVES`) drawn with exact arcs: its caps as closed curves, the
 * seen part of its side as one region per tone between its two rings, outlined along the seen
 * caps, the rings below the seen side and the silhouette lines where the side turns away (the
 * tangent points, found from the camera's view).
 */
function drawCurvedSolid(cam, solid, curve, icons, crease) {
  const { axis, a, slope, pieces } = curve;
  const right = cam.right ?? ISO.right;
  // DG-472: a turned solid's curves are drawn through its turn (the identity for an unturned one).
  const turn = turnOf(solid);
  const proj = (k) => (p) =>
    cam.project(turn.point(axisPoint(axis, p[0], p[1], a[k])));
  const P = [proj(0), proj(1)];
  const world = (k, p) => turn.point(axisPoint(axis, p[0], p[1], a[k]));
  const pointOf = (piece, k, t) =>
    piece.kind === "line"
      ? [
          piece.p0[0] + (piece.p1[0] - piece.p0[0]) * t,
          piece.p0[1] + (piece.p1[1] - piece.p0[1]) * t,
        ]
      : [
          piece.c[0] + piece.r[k] * Math.cos(t),
          piece.c[1] + piece.r[k] * Math.sin(t),
        ];
  const normalOf = (piece, t) =>
    turn.vector(
      piece.kind === "line"
        ? unit(
            axisVector(
              axis,
              piece.p1[1] - piece.p0[1],
              -(piece.p1[0] - piece.p0[0]),
              0,
            ),
          )
        : unit(axisVector(axis, Math.cos(t), Math.sin(t), slope)),
    );
  // The side split where it turns away, changes screen side or tips past top or bottom.
  const spans = [];
  for (const piece of pieces) {
    const [t0, t1] = piece.kind === "line" ? [0, 1] : [piece.t0, piece.t1];
    let cuts = [t0, t1];
    if (piece.kind === "arc") {
      const n = (t) => normalOf(piece, t);
      cuts = [
        t0,
        ...[
          (t) => dot(n(t), cam.view),
          (t) => dot(n(t), right),
          (t) => n(t)[2] - 0.5,
          (t) => n(t)[2] + 0.5,
        ]
          .flatMap((f) => roots(f, t0, t1))
          .filter((t) => t > t0 + 1e-9 && t < t1 - 1e-9)
          .sort((x, y) => x - y),
        t1,
      ];
    }
    for (let i = 0; i + 1 < cuts.length; i += 1) {
      if (cuts[i + 1] - cuts[i] < 1e-9) continue;
      const n = normalOf(piece, (cuts[i] + cuts[i + 1]) / 2);
      spans.push({
        piece,
        from: cuts[i],
        to: cuts[i + 1],
        seen: facesViewer(n, cam),
        tone: toneOf(solid, { n }, cam),
      });
    }
  }
  const seg = (s, k, back = false) => {
    const [from, to] = back ? [s.to, s.from] : [s.from, s.to];
    if (s.piece.kind === "line")
      return {
        kind: "line",
        p0: pointOf(s.piece, k, from),
        p1: pointOf(s.piece, k, to),
      };
    return { kind: "arc", c: s.piece.c, r: s.piece.r[k], t0: from, t1: to };
  };
  const forward = (list, k) =>
    chainCommands(
      list.map((s) => seg(s, k)),
      P[k],
    );
  const backward = (list, k) =>
    chainCommands(
      [...list].reverse().map((s) => seg(s, k, true)),
      P[k],
    );
  const startOf = (s, k) => P[k](pointOf(s.piece, k, s.from));
  const endOf = (s, k) => P[k](pointOf(s.piece, k, s.to));
  // Runs of seen spans, in order around the side.
  const allSeen = spans.every((s) => s.seen);
  const runs = [];
  if (allSeen) runs.push(spans);
  else {
    const first = spans.findIndex((s) => !s.seen);
    let run = null;
    for (let i = 1; i <= spans.length; i += 1) {
      const s = spans[(first + i) % spans.length];
      if (!s.seen) run = null;
      else {
        if (!run) runs.push((run = []));
        run.push(s);
      }
    }
  }
  const nearness = (pts) => depth(pts, cam.view);
  const fills = [];
  for (const run of runs) {
    let group = null;
    const groups = [];
    for (const s of run) {
      if (!group || group.tone !== s.tone)
        groups.push((group = { tone: s.tone, spans: [] }));
      group.spans.push(s);
    }
    for (const g of groups) {
      const f = g.spans[0];
      const l = g.spans.at(-1);
      fills.push({
        tone: g.tone,
        d: `M${pointText(startOf(f, 0))}${forward(g.spans, 0)}L${pointText(endOf(l, 1))}${backward(g.spans, 1)}Z`,
        depth: nearness(
          g.spans.flatMap((s) =>
            [0, 1].flatMap((k) => [
              world(k, pointOf(s.piece, k, s.from)),
              world(k, pointOf(s.piece, k, s.to)),
            ]),
          ),
        ),
      });
    }
  }
  // The caps: a level whose ring has a size, facing its own way along the axis.
  const caps = [0, 1].map((k) => {
    const exists = pieces.some((p) => p.kind === "line" || p.r[k] > EPS);
    const n = turn.vector(axisVector(axis, 0, 0, k ? 1 : -1));
    return { k, exists, n, seen: exists && facesViewer(n, cam) };
  });
  const ringSegs = (k) => spans.map((s) => seg(s, k));
  for (const cap of caps)
    if (cap.seen)
      fills.push({
        tone: toneOf(solid, cap, cam),
        d: curvePath(ringSegs(cap.k), P[cap.k]),
        depth: nearness(
          spans.map((s) => world(cap.k, pointOf(s.piece, cap.k, s.from))),
        ),
      });
  fills.sort((x, y) => x.depth - y.depth);
  const out = [];
  let merged = null;
  for (const f of fills) {
    if (!merged || merged.tone !== f.tone)
      out.push((merged = { tone: f.tone, d: [] }));
    merged.d.push(f.d);
  }
  for (let i = 0; i < out.length; i += 1) {
    const { tone, d } = out[i];
    out[i] = node("path", {
      d: d.join(""),
      fill: paint(tone),
      ...stroke(tone, STROKE.detail),
    });
  }
  // Outlines: the seen caps whole; for each run, its silhouette lines and the rings of the caps
  // not seen along it.
  let line = "";
  const [low, high] = caps;
  if (!allSeen)
    for (const run of runs) {
      const f = run[0];
      const l = run.at(-1);
      line += `M${pointText(startOf(f, 1))}L${pointText(startOf(f, 0))}`;
      line += low.seen ? `M${pointText(endOf(l, 0))}` : forward(run, 0);
      line += `L${pointText(endOf(l, 1))}`;
      if (!high.seen) line += backward(run, 1);
    }
  for (const cap of caps)
    if (cap.seen || (allSeen && cap.exists))
      line += curvePath(ringSegs(cap.k), P[cap.k]);
  if (line)
    out.push(
      node("path", {
        d: line,
        fill: "none",
        ...stroke(solid.line.stroke, solid.line.weight),
      }),
    );
  if (crease && solid.crease && creaseSeen(cam, solid))
    out.push(creaseNode(cam, solid.crease, crease, true, turn.point));
  for (const { where, shapes } of solid.decals) {
    const frame = frameOf(solid, where, cam);
    if (frame)
      out.push(...decalNodes(cam, frame, shapes, icons, { arcs: true }));
  }
  return out;
}

// ------------------------------------------------------------------ decals

const DETAIL_TOKENS = new Set([
  "ink",
  "ink-faint",
  "paper",
  "wash",
  "shade",
  "accent",
  "accent-2",
  "ink-edge",
  "ink-mid",
  "ink-mark",
  "accent-side",
]);
function token(value, fallback) {
  const t = value ?? fallback;
  if (t !== "none" && !DETAIL_TOKENS.has(t))
    throw new Error(`unknown colour token "${t}" in a detail`);
  return t;
}

function localRoundRect(u, v, w, h, r) {
  return roundRectProfile(u, v, w, h, r ?? 0, 4);
}

/**
 * The nodes of face details. Every shape is in face pixels (u right, v down) and takes `fill`,
 * `stroke` and `weight` (0.75, 1 or 1.5):
 * - `{ rect: [u, v, w, h], r }`, `{ circle: [u, v, r] }`, `{ line: [[u, v], ...], dash }`,
 *   `{ polygon: [[u, v], ...] }`: plain shapes.
 * - `{ text: [u, v, w], lines: 3, gap: 7 }`: sketched text, a dark heading bar then light bars.
 * - `{ bars: [u, v, w, h], values: [0..1, ...], accent: index }`: a bar chart standing on v + h.
 * - `{ spark: [u, v, w, h], values: [0..1, ...] }`: a line chart.
 * - `{ grille: [u, v, w, h], pitch: 4 }`: upright vent slots.
 * - `{ ports: [u, v], count: 3, pitch: 10, r: 3 }`: a row of round ports.
 * - `{ led: [u, v], r: 3 }`: one accent dot.
 * - `{ screen: [u, v, w, h] }`: an inset display.
 * - `{ icon: "name", at: [u, v], size: 24 }`: an illustration icon (needs `icons`).
 */
export function decalNodes(cam, frame, shapes, icons, { arcs = false } = {}) {
  const at = (u, v) =>
    cam.project([
      frame.o[0] + frame.u[0] * u + frame.v[0] * v,
      frame.o[1] + frame.u[1] * u + frame.v[1] * v,
      frame.o[2] + frame.u[2] * u + frame.v[2] * v,
    ]);
  const out = [];
  const shape = (
    pts,
    {
      closed = true,
      fill = "none",
      line = "none",
      weight = STROKE.detail,
      dash,
    } = {},
  ) =>
    node("path", {
      d:
        arcs && closed && CURVES.has(pts)
          ? curvePath(CURVES.get(pts), ([u, v]) => at(u, v))
          : (closed ? ringPath : linePath)(pts.map(([u, v]) => at(u, v))),
      fill: paint(fill),
      ...(line === "none" ? {} : stroke(line, weight)),
      "stroke-dasharray": dash,
    });
  for (const s of shapes) {
    const weight = s.weight ?? STROKE.detail;
    if (s.rect) {
      const [u, v, w, h] = s.rect;
      out.push(
        shape(localRoundRect(u, v, w, h, s.r), {
          fill: token(s.fill, "none"),
          line: token(s.stroke, s.fill ? "none" : "ink"),
          weight,
        }),
      );
    } else if (s.circle) {
      const [u, v, r] = s.circle;
      out.push(
        shape(circleProfile(u, v, r, 24), {
          fill: token(s.fill, "none"),
          line: token(s.stroke, s.fill ? "none" : "ink"),
          weight,
        }),
      );
    } else if (s.line) {
      out.push(
        shape(s.line, {
          closed: false,
          line: token(s.stroke, "ink"),
          weight,
          dash: s.dash,
        }),
      );
    } else if (s.polygon) {
      out.push(
        shape(s.polygon, {
          fill: token(s.fill, "none"),
          line: token(s.stroke, s.fill ? "none" : "ink"),
          weight,
        }),
      );
    } else if (s.label) {
      const [u, v] = s.at ?? [0, 0];
      const p = at(u, v),
        a = at(u + 1, v),
        b = at(u, v + 1);
      out.push({
        name: "text",
        attrs: {
          x: 0,
          y: 0,
          transform: `matrix(${a[0] - p[0]} ${a[1] - p[1]} ${b[0] - p[0]} ${b[1] - p[1]} ${p[0]} ${p[1]})`,
          fill: paint(token(s.fill, "ink")),
          "font-family": FONT.family,
          "font-size": s.size ?? 12,
        },
        children: [],
        text: s.label,
      });
    } else if (s.text) {
      const [u, v, w] = s.text;
      const count = s.lines ?? 3;
      const gap = s.gap ?? 7;
      const widths = [0.55, 1, 0.8, 0.9, 0.7];
      for (let i = 0; i < count; i += 1) {
        const width = w * widths[i % widths.length];
        out.push(
          shape(localRoundRect(u, v + i * gap, width, 3, 1.5), {
            fill: i === 0 ? token(s.fill, "ink") : "ink-faint",
          }),
        );
      }
    } else if (s.bars) {
      const [u, v, w, h] = s.bars;
      const values = s.values ?? [0.4, 0.7, 0.55, 1];
      const step = w / values.length;
      const bw = step * 0.6;
      values.forEach((value, i) => {
        const bh = Math.max(2, h * Math.min(1, Math.max(0, value)));
        out.push(
          shape(
            localRoundRect(
              u + i * step + (step - bw) / 2,
              v + h - bh,
              bw,
              bh,
              0,
            ),
            {
              fill: i === s.accent ? "accent" : token(s.fill, "ink-faint"),
            },
          ),
        );
      });
    } else if (s.spark) {
      const [u, v, w, h] = s.spark;
      const values = s.values ?? [0.2, 0.5, 0.35, 0.8, 0.6, 1];
      const pts = values.map((value, i) => [
        u + (w * i) / Math.max(1, values.length - 1),
        v + h - h * Math.min(1, Math.max(0, value)),
      ]);
      out.push(
        shape(pts, {
          closed: false,
          line: token(s.stroke, "ink"),
          weight: s.weight ?? STROKE.hairline,
        }),
      );
    } else if (s.grille) {
      const [u, v, w, h] = s.grille;
      const pitch = s.pitch ?? 4;
      const d = [];
      for (let x = u; x <= u + w + EPS; x += pitch)
        d.push(linePath([at(x, v), at(x, v + h)]));
      out.push(
        node("path", {
          d: d.join(""),
          fill: "none",
          ...stroke(token(s.stroke, "ink-faint"), weight),
        }),
      );
    } else if (s.ports) {
      const [u, v] = s.ports;
      const count = s.count ?? 3;
      const pitch = s.pitch ?? 10;
      const r = s.r ?? 3;
      for (let i = 0; i < count; i += 1)
        out.push(
          shape(circleProfile(u + i * pitch, v, r, 20), {
            fill: "none",
            line: token(s.stroke, "ink"),
            weight: s.weight ?? STROKE.hairline,
          }),
        );
    } else if (s.led) {
      const [u, v] = s.led;
      out.push(
        shape(circleProfile(u, v, s.r ?? 3, 20), {
          fill: token(s.fill, "accent"),
        }),
      );
    } else if (s.screen) {
      const [u, v, w, h] = s.screen;
      out.push(
        shape(localRoundRect(u, v, w, h, s.r ?? 2), {
          fill: token(s.fill, "wash"),
          line: token(s.stroke, "ink"),
          weight: s.weight ?? STROKE.hairline,
        }),
      );
    } else if (s.icon) {
      if (typeof icons !== "function")
        throw new Error(`icon ${s.icon}: no icon source was given (icons)`);
      const [u, v] = s.at ?? [0, 0];
      const size = s.size ?? 24;
      const [ox, oy] = at(u, v);
      const [ux, uy] = sub2(at(u + 1, v), [ox, oy]);
      const [vx, vy] = sub2(at(u, v + 1), [ox, oy]);
      const matrix = [ux * size, uy * size, vx * size, vy * size, ox, oy];
      out.push(iconElementFrom(icons(s.icon, {}), matrix));
    } else {
      throw new Error(`unknown detail ${JSON.stringify(Object.keys(s))}`);
    }
  }
  return out;
}

const sub2 = (a, b) => [a[0] - b[0], a[1] - b[1]];
