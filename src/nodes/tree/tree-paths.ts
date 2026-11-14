import type {
  TreeCrossRoute,
  TreeLinkRoute,
  TreePoint,
} from "../../spec/flow-spec/tree-layout";
import { cubicAt } from "../../layout/families/tree-model";
import { routePoints } from "../../layout/route-geometry";
import { BEND, roundedPolyline } from "../../edges/rounded-path";

/**
 * DG-96 T1 — pure path helpers for the tree edges, React-free so a unit test can pin them. Route
 * points are printed as the family gave them; only points computed here (the arrowhead and the
 * cut cubic) are rounded to 0.01 px. Line widths are the flow default
 * (`FLOW_EDGE_DEFAULTS.strokeWidth`), set by the edge views.
 */

/** A cross link's dash (the architecture `dashed` line style). */
export const CROSS_DASH = "6 4";
/** The cross link's arrowhead: length and half width, flow px (the architecture marker is 8 px). */
export const CROSS_HEAD = { length: 8, halfWidth: 4 } as const;
/** Corner radius of a tidy link's elbows: the shared orthogonal bend. */
export const LINK_BEND = BEND;

const r2 = (n: number) => Math.round(n * 100) / 100;
const pt = (p: TreePoint) => `${p.x} ${p.y}`;
const rpt = (p: TreePoint) => `${r2(p.x)} ${r2(p.y)}`;

/**
 * A `tree/link` route as an SVG path: a tidy orthogonal polyline with its elbows rounded by the
 * shared `roundedPolyline` (radius `BEND`, never more than half a segment, so the sibling fork on
 * a parent's bus reads as one smooth T), or a radial cubic `M p0 C p1 p2 p3`. Undefined when the
 * route cannot be drawn (read through `routePoints`).
 */
export function treeLinkPath(
  route: Pick<TreeLinkRoute, "points" | "curve"> | undefined,
): string | undefined {
  const points = routePoints(route);
  if (!points) return undefined;
  if (route!.curve) {
    if (points.length !== 4) return undefined;
    return `M${pt(points[0]!)} C${pt(points[1]!)} ${pt(points[2]!)} ${pt(points[3]!)}`;
  }
  return roundedPolyline(points);
}

type Cubic = [TreePoint, TreePoint, TreePoint, TreePoint];

const lerp = (a: TreePoint, b: TreePoint, t: number): TreePoint => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

/** The part of a cubic from 0 to `t` (de Casteljau): the same curve, cut short. */
export function cubicHead([a, b, c, d]: Cubic, t: number): Cubic {
  const ab = lerp(a, b, t);
  const bc = lerp(b, c, t);
  const cd = lerp(c, d, t);
  const abc = lerp(ab, bc, t);
  const bcd = lerp(bc, cd, t);
  return [a, ab, abc, lerp(abc, bcd, t)];
}

const dist = (a: TreePoint, b: TreePoint) => Math.hypot(a.x - b.x, a.y - b.y);

/** Samples per cubic when looking for the arrowhead's base from the tip backwards. */
const BASE_SAMPLES = 64;

export interface CrossPath {
  /** The dashed line, `M p0 C … C …`, ending at the arrowhead's base. */
  path: string;
  /** The head's three vertices (barb, tip, barb); absent when the route is a single point. */
  head: [TreePoint, TreePoint, TreePoint] | undefined;
}

/**
 * A `tree/cross` route (`1 + 3k` points, a cubic spline) as a path ending at its arrowhead's base,
 * and the arrowhead at the target end. The line stops at the last point on the spline (walking
 * back from the tip) whose straight distance to the tip is the head's length; the cubic it falls
 * on is cut there (de Casteljau) and any later cubic is dropped, so the line keeps the authored
 * shape up to the head. The head runs along the chord from that cut point to the tip: its base IS
 * the line's end and its tip the route's last point, whatever the spline does in between (a small
 * corner or a tight bend inside the head's length). A spline shorter than the head shrinks the
 * head. Undefined when the route cannot be drawn.
 */
export function crossPath(
  route: Pick<TreeCrossRoute, "points"> | undefined,
  head: { length: number; halfWidth: number } = CROSS_HEAD,
): CrossPath | undefined {
  const points = routePoints(route, 4);
  if (!points || (points.length - 1) % 3 !== 0) return undefined;
  const cubics: Cubic[] = [];
  for (let i = 0; i + 3 < points.length; i += 3)
    cubics.push([points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!]);
  const tip = points[points.length - 1]!;
  // Walk back to the first cubic whose start is at least a head's length from the tip.
  let k = cubics.length - 1;
  while (k > 0 && dist(cubics[k]![0], tip) < head.length) k--;
  const cubic = cubics[k]!;
  const reach = Math.min(head.length, dist(cubic[0], tip));
  let path = `M${pt(points[0]!)}`;
  for (const [, b, c, d] of cubics.slice(0, k))
    path += ` C${pt(b)} ${pt(c)} ${pt(d)}`;
  if (reach <= 0) return { path: `${path} L${pt(tip)}`, head: undefined };
  // From the tip backwards, the first sample at least `reach` away, then bisect to it.
  let hi = 1;
  let lo = 0;
  for (let s = BASE_SAMPLES - 1; s >= 0; s--) {
    const t = s / BASE_SAMPLES;
    if (dist(cubicAt(cubic, t), tip) >= reach) {
      lo = t;
      break;
    }
    hi = t;
  }
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (dist(cubicAt(cubic, mid), tip) >= reach) lo = mid;
    else hi = mid;
  }
  const cut = cubicHead(cubic, lo);
  const base = { x: r2(cut[3].x), y: r2(cut[3].y) };
  path += ` C${rpt(cut[1])} ${rpt(cut[2])} ${pt(base)}`;
  const size = dist(base, tip);
  if (size === 0) return { path, head: undefined };
  const ux = (tip.x - base.x) / size;
  const uy = (tip.y - base.y) / size;
  const half = (head.halfWidth * size) / head.length;
  return {
    path,
    head: [
      { x: r2(base.x - uy * half), y: r2(base.y + ux * half) },
      tip,
      { x: r2(base.x + uy * half), y: r2(base.y - ux * half) },
    ],
  };
}
