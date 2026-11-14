/**
 * DG-235 (RS-19 rule 6) — crossing hops: where two orthogonal routes cross, the less important
 * one is drawn with a small bridge (a semicircle `HOP_WIDTH` px wide) over the other, so a
 * reader can tell a crossing from a junction.
 *
 * Which route hops (`hopRank`, lower hops):
 *   0  a `control` or `access` flow, or a dashed or dotted one (control is dotted by default)
 *   1  any other (solid data, request and network flows)
 * On a tie a `layoutRole: secondary` flow hops over a primary one; still tied, the flow written
 * later hops. Only architecture flows (`arch/flow`) take part.
 *
 * A crossing counts when a horizontal segment of one route meets a vertical segment of another
 * strictly inside both: at least `HOP_CLEARANCE` px from either end of the hopping segment (room
 * for the hop beside a rounded corner) and at least half a hop from either end of the crossed
 * one (a route that bends exactly there does not cross). A hop closer than `HOP_SPACING` px to
 * the previous one on the same route is left out, so two hops never merge into one bump. Two
 * flows with an end in common (a fan-out from one node, a fan-in to one) do not hop over each
 * other: where they meet reads as the junction it is.
 *
 * Computed on the final routes (after the repair router, route tidy, compaction and label
 * placement) and stored on the route (`route.hops`), so the canvas, the viewer and every export
 * draw the same hops from the same layout. Pure and deterministic: no DOM, no React. Route
 * points are never moved; only the drawing gains the bridge.
 */
import type { Edge } from "../compat/flow";
import type {
  DataFlowEdgeData,
  DataFlowEdgeRoute,
  RoutePoint,
} from "../edges/data-flow-edge-data";

/** Width of one hop, px (a semicircle of radius `HOP_WIDTH / 2`). */
export const HOP_WIDTH = 8;
/** Least distance from a hop's centre to an end of the hopping segment, px (hop + corner). */
export const HOP_CLEARANCE = HOP_WIDTH / 2 + 8;
/** Least distance between two hop centres on one route, px. */
export const HOP_SPACING = HOP_WIDTH * 2;

const FLOW = "arch/flow";
const EPSILON = 0.5;

/** 0 for a flow that hops over a rank-1 flow, 1 otherwise. */
export function hopRank(data: DataFlowEdgeData | undefined): 0 | 1 {
  const kind = data?.kind ?? "data";
  const style = data?.style ?? (kind === "control" ? "dotted" : "solid");
  return kind === "control" || kind === "access" || style !== "solid" ? 0 : 1;
}

interface Segment {
  edge: number;
  index: number;
  a: RoutePoint;
  b: RoutePoint;
  horizontal: boolean;
}

/** Whether `edges[i]` hops over `edges[j]` where they cross. */
function hopsOver(edges: readonly Edge[], i: number, j: number): boolean {
  const di = edges[i]!.data as DataFlowEdgeData | undefined;
  const dj = edges[j]!.data as DataFlowEdgeData | undefined;
  const ri = hopRank(di);
  const rj = hopRank(dj);
  if (ri !== rj) return ri < rj;
  const si = di?.layoutRole === "secondary" ? 0 : 1;
  const sj = dj?.layoutRole === "secondary" ? 0 : 1;
  if (si !== sj) return si < sj;
  return i > j;
}

/** The hops of every route, by edge id, in route order; routes without one are absent. */
export function routeHops(
  edges: readonly Edge[],
  routes: ReadonlyMap<string, DataFlowEdgeRoute>,
): Map<string, RoutePoint[]> {
  const drawn = edges.filter(
    (e) =>
      !e.hidden &&
      e.type === FLOW &&
      (routes.get(e.id)?.points.length ?? 0) >= 2,
  );
  const segments: Segment[] = [];
  drawn.forEach((e, edge) => {
    const pts = routes.get(e.id)!.points;
    for (let index = 1; index < pts.length; index++) {
      const a = pts[index - 1]!;
      const b = pts[index]!;
      const flat = Math.abs(a.y - b.y) < EPSILON;
      const upright = Math.abs(a.x - b.x) < EPSILON;
      if (flat === upright) continue; // a point, or a diagonal: no orthogonal crossing
      segments.push({ edge, index, a, b, horizontal: flat });
    }
  });
  const strip = (end: string) => String(end).split("::")[0]!;
  const ends = drawn.map((e) => [strip(e.source), strip(e.target)]);
  const found = new Map<
    number,
    { index: number; along: number; at: RoutePoint }[]
  >();
  const within = (v: number, p: number, q: number, margin: number) =>
    v > Math.min(p, q) + margin - EPSILON &&
    v < Math.max(p, q) - margin + EPSILON;
  for (const h of segments) {
    if (!h.horizontal) continue;
    for (const v of segments) {
      if (
        v.horizontal ||
        v.edge === h.edge ||
        ends[h.edge]!.some((n) => ends[v.edge]!.includes(n))
      )
        continue;
      const x = v.a.x;
      const y = h.a.y;
      const hopper = hopsOver(drawn, h.edge, v.edge) ? h : v;
      const crossed = hopper === h ? v : h;
      const [hopAlong, crossedAlong] = hopper === h ? [x, y] : [y, x];
      const along = (s: Segment) =>
        s.horizontal ? [s.a.x, s.b.x] : [s.a.y, s.b.y];
      const [p, q] = along(hopper);
      const [r, s] = along(crossed);
      if (!within(hopAlong, p!, q!, HOP_CLEARANCE)) continue;
      if (!within(crossedAlong, r!, s!, HOP_WIDTH / 2)) continue;
      const list = found.get(hopper.edge) ?? [];
      // Distance along the route to the crossing, to keep hops in route order.
      list.push({
        index: hopper.index,
        along: Math.abs(hopAlong - p!),
        at: { x, y },
      });
      found.set(hopper.edge, list);
    }
  }
  const out = new Map<string, RoutePoint[]>();
  for (const [edge, list] of [...found].sort((a, b) => a[0] - b[0])) {
    list.sort((a, b) => a.index - b.index || a.along - b.along);
    const kept: RoutePoint[] = [];
    for (const hop of list) {
      const last = kept[kept.length - 1];
      if (
        last &&
        Math.hypot(hop.at.x - last.x, hop.at.y - last.y) < HOP_SPACING
      )
        continue;
      kept.push(hop.at);
    }
    out.set(drawn[edge]!.id, kept);
  }
  return out;
}

/** `routes` with each route's hops (`route.hops`); a route without one keeps no `hops` key. */
export function withRouteHops(
  edges: readonly Edge[],
  routes: ReadonlyMap<string, DataFlowEdgeRoute>,
): Map<string, DataFlowEdgeRoute> {
  const hops = routeHops(edges, routes);
  const out = new Map<string, DataFlowEdgeRoute>();
  for (const [id, route] of routes) {
    const { hops: _stale, ...rest } = route;
    const own = hops.get(id);
    out.set(id, own ? { ...rest, hops: own } : rest);
  }
  return out;
}
