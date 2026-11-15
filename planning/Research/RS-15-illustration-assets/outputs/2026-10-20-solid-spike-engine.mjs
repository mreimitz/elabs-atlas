// Spike: a tiny solid-modelling iso renderer. World px; z up. Viewer at (+1,+1,+1).
const C = Math.cos(Math.PI / 6);
export const proj = ([x, y, z]) => [(x - y) * C, (x + y) * 0.5 - z];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l); };
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => a.map((c) => c * k);

export const PALETTE = {
  ink: "#54565A", faint: "#A9B3B6", paper: "#FFFFFF", wash: "#F1F4F3", shade: "#E3E8E7",
  accent: "#009845", detail: "#C9D0D2",
};

// A face: points (3D, counter-clockwise seen from outside), smooth group, fill override.
function face(pts, o = {}) {
  const n = norm(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])));
  return { pts, n, smooth: o.smooth ?? null, fill: o.fill ?? null, decals: [] };
}
const visible = (f) => f.n[0] + f.n[1] + f.n[2] > 1e-6;
function tone(f) {
  if (f.fill) return f.fill;
  if (f.n[2] > 0.7) return "paper";
  return f.n[1] >= f.n[0] ? "wash" : "shade"; // +y faces screen-left (light), +x screen-right
}

/** Prism: extrude a CCW (seen from +z) footprint from z0 to z1. `round` = footprint is smooth. */
export function prism(foot, z0, z1, o = {}) {
  const sid = o.round || o.smoothAll ? Symbol("side") : null;
  const faces = [face(foot.map(([x, y]) => [x, y, z1]), { fill: o.top })];
  faces[0].role = "top";
  faces.push(face([...foot].reverse().map(([x, y]) => [x, y, z0])));
  for (let i = 0; i < foot.length; i++) {
    const [ax, ay] = foot[i], [bx, by] = foot[(i + 1) % foot.length];
    const f = face([[ax, ay, z0], [bx, by, z0], [bx, by, z1], [ax, ay, z1]], { smooth: o.smoothAll ? sid : (o.roundIdx?.(i) ? sid : null), fill: o.side });
    f.role = "side"; f.i = i;
    faces.push(f);
  }
  return { faces, box: bbox(foot, z0, z1), lines: [], ...o.meta };
}
function bbox(foot, z0, z1) {
  const xs = foot.map((p) => p[0]), ys = foot.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), z0, Math.max(...xs), Math.max(...ys), z1];
}
export const rect = (x, y, w, d) => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
export function roundRect(x, y, w, d, r, seg = 6) {
  const out = [];
  const corners = [[x + w - r, y + r, -90], [x + w - r, y + d - r, 0], [x + r, y + d - r, 90], [x + r, y + r, 180]];
  for (const [cx, cy, a0] of corners)
    for (let s = 0; s <= seg; s++) {
      const a = ((a0 + (90 * s) / seg) * Math.PI) / 180;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  return out;
}
export function circle(cx, cy, r, seg = 36) {
  return Array.from({ length: seg }, (_, i) => {
    const a = (i / seg) * Math.PI * 2;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
}
export const box = (x, y, z, w, d, h, o = {}) => prism(rect(x, y, w, d), z, z + h, o);
export const rbox = (x, y, z, w, d, h, r, o = {}) => prism(roundRect(x, y, w, d, r), z, z + h, { ...o, smoothAll: true });
export const cyl = (cx, cy, z, r, h, o = {}) => prism(circle(cx, cy, r), z, z + h, { ...o, smoothAll: true });

/** Decal on a solid's face: `side` 'top' | '+x' | '+y'; draw(fn) gets a mapper (u,v)->world. */
export function decal(solid, where, shapes) {
  solid.decals ??= [];
  solid.decals.push({ where, shapes });
  return solid;
}
function faceFrame(solid, where) {
  const [x0, y0, z0, x1, y1, z1] = solid.box;
  if (where === "top") return { o: [x0, y0, z1], u: [1, 0, 0], v: [0, 1, 0], w: x1 - x0, h: y1 - y0 };
  if (where === "+y") return { o: [x0, y1, z1], u: [1, 0, 0], v: [0, 0, -1], w: x1 - x0, h: z1 - z0 }; // screen-left face
  if (where === "+x") return { o: [x1, y1, z1], u: [0, -1, 0], v: [0, 0, -1], w: y1 - y0, h: z1 - z0 }; // screen-right face
}

const f2 = (n) => Math.round(n * 10) / 10;
const pathOf = (pts2, close) => "M" + pts2.map(([a, b]) => `${f2(a)},${f2(b)}`).join(" L") + (close ? " Z" : "");

/** Painter order for solids by world boxes (separating-axis test), then render. */
function behind(a, b) {
  const [ax0, ay0, az0, ax1, ay1, az1] = a.box, [bx0, by0, bz0, bx1, by1, bz1] = b.box;
  if (ax1 <= bx0 + 1e-6) return true; if (bx1 <= ax0 + 1e-6) return false;
  if (ay1 <= by0 + 1e-6) return true; if (by1 <= ay0 + 1e-6) return false;
  if (az1 <= bz0 + 1e-6) return true; if (bz1 <= az0 + 1e-6) return false;
  return ax0 + ay0 + az0 < bx0 + by0 + bz0;
}
function order(solids) {
  const out = [], left = [...solids];
  while (left.length) {
    const i = left.findIndex((a) => left.every((b) => a === b || !behind(b, a)));
    out.push(...left.splice(i < 0 ? 0 : i, 1));
  }
  return out;
}

export function render(solids, { pad = 40, P = PALETTE, outline = 1.5, title = "Illustration" } = {}) {
  const els = [];
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  const grow = (p) => { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); };
  for (const s of order(solids)) {
    const vis = s.faces.filter(visible);
    // faces: fill, plus a same-colour hairline stroke to close seams between coplanar strips
    for (const f of vis) {
      const t = tone(f), pts = f.pts.map(proj); pts.forEach(grow);
      els.push(`<path d="${pathOf(pts, true)}" fill="${P[t]}" stroke="${P[t]}" stroke-width="0.6" stroke-linejoin="round"/>`);
    }
    // edges: silhouette (one side visible) or crease (both visible, different smooth group)
    const key = (p) => p.map(f2).join(",");
    const edges = new Map();
    s.faces.forEach((f) => f.pts.forEach((p, i) => {
      const q = f.pts[(i + 1) % f.pts.length], k = [key(p), key(q)].sort().join("|");
      (edges.get(k) ?? edges.set(k, { a: p, b: q, fs: [] }).get(k)).fs.push(f);
    }));
    const lines = [];
    for (const { a, b, fs } of edges.values()) {
      const v = fs.filter(visible);
      if (!v.length) continue;
      const draw = fs.length === 1 || v.length === 1 || (fs[0].smooth == null || fs[0].smooth !== fs[1].smooth);
      if (draw) lines.push(`M${proj(a).map(f2)} L${proj(b).map(f2)}`);
    }
    els.push(`<path d="${lines.join(" ")}" fill="none" stroke="${P[s.stroke ?? "ink"]}" stroke-width="${outline}" stroke-linecap="round" stroke-linejoin="round"/>`);
    for (const { where, shapes } of s.decals ?? []) {
      const fr = faceFrame(s, where);
      const at = (u, v) => proj(add(add(fr.o, mul(fr.u, u)), mul(fr.v, v)));
      for (const sh of shapes) {
        const pts = sh.pts ?? (sh.circle ? circle(sh.circle[0], sh.circle[1], sh.circle[2], 24) : sh.rect ? roundRect(sh.rect[0], sh.rect[1], sh.rect[2], sh.rect[3], sh.r ?? 0.01, sh.r ? 4 : 1) : null);
        const p2 = pts.map(([u, v]) => at(u, v));
        els.push(`<path d="${pathOf(p2, !sh.open)}" fill="${sh.fill ? P[sh.fill] : "none"}" stroke="${sh.stroke ? P[sh.stroke] : "none"}" stroke-width="${sh.w ?? 1}" stroke-linecap="round" stroke-linejoin="round"/>`);
      }
    }
  }
  const vb = [minX - pad, minY - pad, maxX - minX + 2 * pad, maxY - minY + 2 * pad].map(f2);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.join(" ")}" width="${vb[2]}" height="${vb[3]}" role="img" aria-label="${title}"><title>${title}</title>${els.join("\n")}</svg>`;
}
