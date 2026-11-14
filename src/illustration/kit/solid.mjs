/**
 * DG-182: solid modelling for the iso camera. A solid is a closed set of planar faces with
 * outward normals; drawing it fills each face the viewer sees in the tone its orientation gives
 * (top `paper`, faces turned screen-left `wash`, screen-right `shade`), strokes the faces in
 * their own fill so the strips of a curved side merge, and outlines only the edges where the
 * shape turns: silhouettes (one neighbour hidden) and creases (two faces of different smooth
 * groups). Details (`decals`) are drawn flat onto a face in that face's projection.
 *
 * World units are pixels, z up; the viewer looks along (-1, -1, -1) as in `camera.mjs`.
 * Nothing here names a raw colour: fills and strokes are tokens, painted by `paint`.
 */
import { iconElementFrom } from "./icon-core.mjs";
import { STROKE, FONT, paint } from "./tokens.mjs";

const EPS = 1e-6;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const VIEW = [1, 1, 1];

/** Default face tones, by orientation. */
export const FACE_TONES = Object.freeze({
  top: "paper",
  left: "wash",
  right: "shade",
});

/** Does the viewer see a face with normal `n`? */
export const facesViewer = (n) => dot(n, VIEW) > EPS;

/** The orientation class of a normal: `top`, `bottom`, `left` (+y) or `right` (+x). */
export function orientation(n) {
  if (n[2] > 0.5) return "top";
  if (n[2] < -0.5) return "bottom";
  return n[1] >= n[0] ? "left" : "right";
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
  return finish(faces, o, { convex: convex2d(pts) });
}

/** A ring of `seg` points around (cx, cy). */
export function circleProfile(cx, cy, r, seg = 40) {
  return Array.from({ length: seg }, (_, i) => {
    const a = (i / seg) * Math.PI * 2;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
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
  return out;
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
  return finish(faces, o, { convex: true });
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

const toneOf = (solid, f) => {
  const o = orientation(f.n);
  return solid.tones[o === "bottom" ? "top" : o];
};
const depth = (pts) =>
  pts.reduce((s, p) => s + p[0] + p[1] + p[2], 0) / pts.length;

/** Edges of a solid worth an outline: silhouettes and creases between smooth groups. */
function outlineEdges(solid) {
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
    const seen = e.faces.filter((f) => facesViewer(f.n));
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
 * The SVG nodes for `solids` in the iso camera `cam`, back to front within this list (the
 * caller depth-sorts parts). `icons` resolves an icon decal (as in `primitives.mjs`).
 */
export function drawSolids(cam, solids, { icons } = {}) {
  if (cam.kind !== "iso") throw new Error("solids need the iso camera");
  const out = [];
  for (const solid of orderSolids(solids))
    out.push(...drawSolid(cam, solid, icons));
  return out;
}

function drawSolid(cam, solid, icons) {
  const out = [];
  const seen = solid.faces
    .filter((f) => facesViewer(f.n))
    .sort((a, b) => depth(a.pts) - depth(b.pts));
  const edges = outlineEdges(solid);
  const P = (p) => cam.project(p);
  const edgePath = (list) =>
    list.map((e) => linePath([P(e.a), P(e.b)])).join("");
  if (solid.convex) {
    // One path per run of faces in the same tone, then all outlines.
    let run = null;
    for (const f of seen) {
      const tone = toneOf(solid, f);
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
      const tone = toneOf(solid, f);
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
  for (const { where, shapes } of solid.decals)
    out.push(...decalNodes(cam, faceFrame(solid.box, where), shapes, icons));
  return out;
}

/** Order solids back to front by their world boxes (a separating axis, else the centre sum). */
export function orderSolids(solids) {
  const left = [...solids];
  const out = [];
  const before = (a, b) => {
    for (let i = 0; i < 3; i += 1) {
      if (a.box[i + 3] <= b.box[i] + EPS) return true;
      if (b.box[i + 3] <= a.box[i] + EPS) return false;
    }
    const c = (x) =>
      x.box[0] + x.box[3] + x.box[1] + x.box[4] + x.box[2] + x.box[5];
    return c(a) <= c(b);
  };
  while (left.length) {
    let i = left.findIndex((a) => left.every((b) => a === b || !before(b, a)));
    if (i < 0) i = 0;
    out.push(...left.splice(i, 1));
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
export function decalNodes(cam, frame, shapes, icons) {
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
      d: (closed ? ringPath : linePath)(pts.map(([u, v]) => at(u, v))),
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
