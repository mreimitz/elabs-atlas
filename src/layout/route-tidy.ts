/**
 * Route tidying: detours ELK (or the repair router) leaves in an orthogonal route are
 * shortened where the shorter path is clear.
 *
 * The case that prompted it: a flow that crosses two zone borders (`apps -> re` in the QTC
 * example) leaves its zone through a border port ELK ordered next to a neighbour's, so the
 * route climbs to that port, runs along the gap and comes back down — an up-and-down bump
 * where one step would do. The same shape appears wherever ELK's layer-gap routing puts a
 * hyperedge segment far from both ends.
 *
 * `tidyRoutes` looks at every window of up to four consecutive points of a route and replaces
 * it with the straight segment (when the window's ends line up) or one of the two L shapes
 * between its ends, when that path is clear of boxes, zone headers, foreign zones and the
 * labels of other flows, and does not run along another route's segment. Shortest windows
 * first, repeated until nothing changes. Routes keep their ends, stay orthogonal and never
 * get longer. A route's own label box is dropped when its segment went (the deferred label
 * placement puts it back against the tidied route; an ELK centre label is kept only while
 * its segment stays).
 */
import type { Edge, Node } from "../compat/flow";
import type {
  DataFlowEdgeRoute,
  RoutePoint,
} from "../edges/data-flow-edge-data";
import { routeObstacles, segmentClear } from "./disclosure-routing";

type Box = { x: number; y: number; width: number; height: number };
const EPS = 0.5;

const same = (a: number, b: number) => Math.abs(a - b) <= EPS;
const isHorizontal = (a: RoutePoint, b: RoutePoint) => same(a.y, b.y);
const isVertical = (a: RoutePoint, b: RoutePoint) => same(a.x, b.x);

/** Whether the segment a→b runs along (overlaps collinearly with) any segment of `others`. */
function runsAlong(
  a: RoutePoint,
  b: RoutePoint,
  others: readonly RoutePoint[][],
): boolean {
  const horizontal = isHorizontal(a, b);
  const lo = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
  const hi = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
  const at = horizontal ? a.y : a.x;
  for (const points of others)
    for (let i = 1; i < points.length; i++) {
      const p = points[i - 1]!,
        q = points[i]!;
      if (horizontal ? !isHorizontal(p, q) : !isVertical(p, q)) continue;
      const level = horizontal ? p.y : p.x;
      if (Math.abs(level - at) > 2) continue;
      const l = horizontal ? Math.min(p.x, q.x) : Math.min(p.y, q.y);
      const h = horizontal ? Math.max(p.x, q.x) : Math.max(p.y, q.y);
      if (Math.min(hi, h) - Math.max(lo, l) > 2) return true;
    }
  return false;
}

/** Points with zero-length segments and straightened bends removed. */
function simplify(points: readonly RoutePoint[]): RoutePoint[] {
  const out: RoutePoint[] = [];
  for (const q of points) {
    const last = out.at(-1);
    if (last && same(q.x, last.x) && same(q.y, last.y)) continue;
    const before = out.at(-2);
    if (
      last &&
      before &&
      ((isVertical(before, last) && isVertical(last, q)) ||
        (isHorizontal(before, last) && isHorizontal(last, q)))
    )
      out.pop();
    out.push(q);
  }
  return out;
}

const length = (points: readonly RoutePoint[]) =>
  points.reduce(
    (sum, p, i) =>
      i === 0
        ? 0
        : sum +
          Math.abs(p.x - points[i - 1]!.x) +
          Math.abs(p.y - points[i - 1]!.y),
    0,
  );

/** Whether `label` (a box) sits on one of the segments of `points`. */
function labelOn(label: Box, points: readonly RoutePoint[]): boolean {
  const cx = label.x + label.width / 2,
    cy = label.y + label.height / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!;
    if (
      cx >= Math.min(a.x, b.x) - EPS &&
      cx <= Math.max(a.x, b.x) + EPS &&
      cy >= Math.min(a.y, b.y) - EPS &&
      cy <= Math.max(a.y, b.y) + EPS
    )
      return true;
  }
  return false;
}

export function tidyRoutes(
  nodes: readonly Node[],
  edges: readonly Edge[],
  routes: ReadonlyMap<string, DataFlowEdgeRoute>,
): { routes: Map<string, DataFlowEdgeRoute>; tidied: string[] } {
  const current = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map<string, DataFlowEdgeRoute>(routes);
  const tidied: string[] = [];
  for (const edge of edges) {
    const route = out.get(edge.id);
    if (!route || route.via || route.points.length < 4) continue;
    const obstacles = [
      ...routeObstacles(edge, current, 0),
      ...[...out]
        .filter(([id, r]) => id !== edge.id && r.label)
        .map(([, r]) => r.label!),
    ];
    const others = [...out]
      .filter(([id]) => id !== edge.id)
      .map(([, r]) => r.points);
    let points = simplify(route.points);
    let changed = false;
    for (let guard = 0; guard < 64; guard++) {
      let found = false;
      // Shortest windows first: a window of 3 points (two segments) up to 5 (four segments).
      for (let span = 2; span <= 4 && !found; span++)
        for (let i = 0; i + span < points.length && !found; i++) {
          const a = points[i]!,
            b = points[i + span]!;
          // The window's own path; a candidate must be shorter and clear.
          const window = points.slice(i, i + span + 1);
          const candidates: RoutePoint[][] = [];
          if (isHorizontal(a, b) || isVertical(a, b)) candidates.push([a, b]);
          else
            candidates.push(
              [a, { x: b.x, y: a.y }, b],
              [a, { x: a.x, y: b.y }, b],
            );
          for (const candidate of candidates) {
            if (length(candidate) >= length(window) - EPS) continue;
            // The first and last segment keep the direction they leave the ends in, so a
            // handle's stub (the short segment out of a node) is not turned.
            if (i === 0 && points.length > 1) {
              const first = points[1]!;
              if (
                isHorizontal(points[0]!, first) !==
                isHorizontal(candidate[0]!, candidate[1]!)
              )
                continue;
            }
            if (i + span === points.length - 1) {
              const last = points.at(-2)!;
              if (isHorizontal(last, b) !== isHorizontal(candidate.at(-2)!, b))
                continue;
            }
            const ok = candidate
              .slice(1)
              .every(
                (q, k) =>
                  segmentClear(candidate[k]!, q, obstacles) &&
                  !runsAlong(candidate[k]!, q, others),
              );
            if (!ok) continue;
            points = simplify([
              ...points.slice(0, i),
              ...candidate,
              ...points.slice(i + span + 1),
            ]);
            found = true;
            changed = true;
            break;
          }
        }
      if (!found) break;
    }
    if (!changed) continue;
    tidied.push(edge.id);
    const label =
      route.label && labelOn(route.label, points) ? route.label : undefined;
    const { label: _old, ...rest } = route;
    out.set(edge.id, { ...rest, points, ...(label ? { label } : {}) });
  }
  return { routes: out, tidied };
}
