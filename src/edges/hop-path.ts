/**
 * DG-235 — an orthogonal route drawn with its crossing hops (`route.hops`, computed by
 * `layout/route-hops.ts`): the same rounded path as `roundedOrthogonalPath`, with a semicircle
 * `HOP_WIDTH` px wide wherever the route bridges another. A horizontal segment hops up, a
 * vertical one to the left, whichever way it runs. A hop that no longer lies on a straight
 * stretch of the drawn route (an end snapped after the layout) is left out. With no hop the
 * path is exactly `roundedOrthogonalPath`'s, so a route that crosses nothing draws as before.
 * Pure geometry; `DataFlowEdge` calls it, so the canvas, the viewer and exports draw it alike.
 */
import type { RoutePoint } from "./data-flow-edge-data";
import { HOP_WIDTH } from "../layout/route-hops";
import { simplify } from "./route-path";

const EPSILON = 1;
const round = (n: number) => Math.round(n * 100) / 100;

/** The hop commands for the drawn stretch `from` → `to` of one straight segment. */
function hopsOn(
  from: RoutePoint,
  to: RoutePoint,
  hops: readonly RoutePoint[],
): string {
  const flat = Math.abs(from.y - to.y) < EPSILON;
  const upright = Math.abs(from.x - to.x) < EPSILON;
  if (flat === upright) return "";
  const r = HOP_WIDTH / 2;
  const ux = flat ? Math.sign(to.x - from.x) : 0;
  const uy = upright ? Math.sign(to.y - from.y) : 0;
  const along = (p: RoutePoint) =>
    flat ? (p.x - from.x) * ux : (p.y - from.y) * uy;
  const length = along(to);
  const on = hops
    .filter((p) =>
      flat
        ? Math.abs(p.y - from.y) < EPSILON
        : Math.abs(p.x - from.x) < EPSILON,
    )
    .filter((p) => along(p) >= r && along(p) <= length - r)
    .sort((a, b) => along(a) - along(b));
  // sweep 1 bulges toward (uy, -ux); a hop bulges up (-y) or to the left (-x).
  const sweep = flat ? (ux > 0 ? 1 : 0) : uy > 0 ? 0 : 1;
  let d = "";
  let last = -Infinity;
  for (const p of on) {
    const at = along(p);
    if (at - last < HOP_WIDTH) continue; // overlapping hops: keep the first
    last = at;
    d += ` L ${round(p.x - r * ux)} ${round(p.y - r * uy)} A ${r} ${r} 0 0 ${sweep} ${round(p.x + r * ux)} ${round(p.y + r * uy)}`;
  }
  return d;
}

/** `roundedOrthogonalPath(points, radius)` with a hop at each of `hops` on the route. */
export function hoppedOrthogonalPath(
  points: readonly RoutePoint[],
  radius: number,
  hops: readonly RoutePoint[],
): string {
  const pts = simplify(points);
  const start = pts[0]!;
  let d = `M ${round(start.x)} ${round(start.y)}`;
  let from: RoutePoint = start;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const c = pts[i + 1]!;
    const r = Math.min(
      radius,
      Math.hypot(a.x - b.x, a.y - b.y) / 2,
      Math.hypot(b.x - c.x, b.y - c.y) / 2,
    );
    const inX = b.x + (Math.sign(a.x - b.x) * r || 0);
    const inY = b.y + (Math.sign(a.y - b.y) * r || 0);
    const outX = b.x + (Math.sign(c.x - b.x) * r || 0);
    const outY = b.y + (Math.sign(c.y - b.y) * r || 0);
    d += hopsOn(from, { x: inX, y: inY }, hops);
    d += ` L ${round(inX)} ${round(inY)} Q ${round(b.x)} ${round(b.y)} ${round(outX)} ${round(outY)}`;
    from = { x: outX, y: outY };
  }
  const end = pts[pts.length - 1]!;
  d += hopsOn(from, end, hops);
  return `${d} L ${round(end.x)} ${round(end.y)}`;
}
