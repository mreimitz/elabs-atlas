/**
 * DG-95 E2 refine 1 — route repair for every ERD arrangement: a route that passes through a card
 * (other than at its own two ends), a schema frame's header strip, a self loop with its label, or
 * another relation's label is drawn again around them. Pure, deterministic and bounded.
 *
 * The router is the DG-94 orthogonal visibility-grid router (`OrthogonalRouter`,
 * swimlane-layered-route.ts), used read-only: an A* over candidate lines with a fixed work budget
 * (never a clock). Here its candidate lines are channels just off every card, loop, label and
 * frame, the band under each frame's header, the midlines between neighbouring edges, and each
 * end's stub line; its obstacles are the cards (grown by `CLEAR`), header strips, loop areas and
 * the labels that stay. Each end leaves its border horizontally for `endStub` (the router's
 * escape), so a repaired route still meets the end-stub rule. Routes that are already clear are
 * kept as drawn (ELK's in `layered`, the straight ones in `stress` and `star`) and registered
 * with the router, so a repaired route pays for crossing or running along them. A route the
 * router cannot clear within its budget keeps its first drawing, and the geometry check reports
 * it.
 */
import {
  ERD_METRICS,
  type ErdPoint,
  type ErdRect,
  type ErdSide,
} from "../../spec/flow-spec/erd-layout";
import {
  collinearOverlap,
  endZones,
  inflate,
  nearRoute,
  outward,
  rectsOverlap,
  segmentEntersRect,
  simplify,
} from "./erd-route";
import { OrthogonalRouter } from "./swimlane-layered-route";

const K = ERD_METRICS;

/** How far a repaired route keeps from a card. */
const CLEAR = 4;
/** Candidate lines this far outside every card, loop, label and frame. */
const CHANNEL = 16;
/**
 * The router's work budget per repaired route (grid states expanded; deterministic, never a
 * clock). Five times the process family's: an ERD repair may cross a whole tall drawing.
 */
const REPAIR_BUDGET = 200_000;
/** Room around the drawing the router may use. */
const MARGIN = 160;

/** What routes must keep out of, in placement coordinates. */
export interface RepairScene {
  cards: ReadonlyArray<{ id: string; rect: ErdRect }>;
  /** Frames, for the header strips (top `schemaHeaderHeight` px) and the band under them. */
  frames: readonly ErdRect[];
  /** Each self loop's area (its polyline's box and its label), by relation id and card. */
  loops: ReadonlyArray<{ id: string; owner: string; rect: ErdRect }>;
  /** Placed label pills, by relation id. */
  labels: ReadonlyArray<{ id: string; rect: ErdRect }>;
}

export interface RepairRoute {
  id: string;
  source: string;
  target: string;
  self: boolean;
  points: ErdPoint[];
  sourceSide: ErdSide;
  targetSide: ErdSide;
}

export const headerOf = (frame: ErdRect): ErdRect => ({
  x: frame.x,
  y: frame.y,
  width: frame.width,
  height: K.schemaHeaderHeight,
});

/** Whether `points` (drawn for `route`) passes through anything it must keep out of. */
export function routeBlocked(
  route: Pick<RepairRoute, "id" | "source" | "self">,
  points: readonly ErdPoint[],
  scene: RepairScene,
): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (scene.cards.some((c) => segmentEntersRect(a, b, c.rect))) return true;
    if (scene.frames.some((f) => segmentEntersRect(a, b, headerOf(f))))
      return true;
    for (const loop of scene.loops) {
      // A card's own loops nest inside each other by design.
      if (loop.id === route.id || (route.self && loop.owner === route.source))
        continue;
      if (segmentEntersRect(a, b, loop.rect)) return true;
    }
    for (const label of scene.labels)
      if (label.id !== route.id && segmentEntersRect(a, b, label.rect))
        return true;
  }
  return false;
}

const unique = (values: number[]) =>
  [...new Set(values.map((v) => Math.round(v)))].sort((a, b) => a - b);

/** Midlines between neighbouring edges that are more than two channels apart. */
function midlines(edges: number[]): number[] {
  const sorted = unique(edges);
  const out: number[] = [];
  for (let i = 1; i < sorted.length; i++)
    if (sorted[i]! - sorted[i - 1]! > 2 * CHANNEL)
      out.push(Math.round((sorted[i]! + sorted[i - 1]!) / 2));
  return out;
}

/**
 * Re-draws every blocked route (self loops excepted, see the file header) in relation order;
 * returns the ids it re-drew. Mutates `routes[].points`.
 */
export function repairRoutes(
  routes: RepairRoute[],
  scene: RepairScene,
): Set<string> {
  const repaired = new Set<string>();
  const bad = routes.filter((r) => !r.self && routeBlocked(r, r.points, scene));
  if (!bad.length) return repaired;
  const badIds = new Set(bad.map((r) => r.id));
  // The labels of re-drawn routes move with them (placed afterwards); the rest stay.
  const kept: RepairScene = {
    ...scene,
    labels: scene.labels.filter((l) => !badIds.has(l.id)),
  };
  const headers = scene.frames.map(headerOf);
  const solid = [
    ...scene.cards.map((c) => c.rect),
    ...scene.loops.map((l) => l.rect),
    ...kept.labels.map((l) => l.rect),
  ];
  const obstacles = [
    ...scene.cards.map((c) => inflate(c.rect, CLEAR)),
    ...headers.map((h) => inflate(h, 2)),
    ...scene.loops.map((l) => inflate(l.rect, 2)),
    ...kept.labels.map((l) => inflate(l.rect, 2)),
  ];
  const xs: number[] = [];
  const ys: number[] = [];
  const edgeX: number[] = [];
  const edgeY: number[] = [];
  for (const r of [...solid, ...scene.frames]) {
    xs.push(r.x - CHANNEL, r.x + r.width + CHANNEL);
    ys.push(r.y - CHANNEL, r.y + r.height + CHANNEL);
    edgeX.push(r.x, r.x + r.width);
    edgeY.push(r.y, r.y + r.height);
  }
  for (const f of scene.frames) {
    xs.push(f.x + K.schemaPadding / 2, f.x + f.width - K.schemaPadding / 2);
    // The routing band under the header (erd-place.ts `SCHEMA_ROUTE_BAND`): one line per track.
    for (let t = 10; t <= 40; t += 10) ys.push(f.y + K.schemaHeaderHeight + t);
  }
  xs.push(...midlines(edgeX));
  ys.push(...midlines(edgeY));
  for (const r of bad) {
    const s = r.points[0]!;
    const e = r.points[r.points.length - 1]!;
    xs.push(
      s.x + outward(r.sourceSide) * K.endStub,
      e.x + outward(r.targetSide) * K.endStub,
    );
    ys.push(s.y, e.y);
  }
  const all = [
    ...solid,
    ...scene.frames,
    ...routes.flatMap((r) =>
      r.points.map((p) => ({ x: p.x, y: p.y, width: 0, height: 0 })),
    ),
  ];
  const x0 = Math.min(...all.map((r) => r.x)) - MARGIN;
  const y0 = Math.min(...all.map((r) => r.y)) - MARGIN;
  const x1 = Math.max(...all.map((r) => r.x + r.width)) + MARGIN;
  const y1 = Math.max(...all.map((r) => r.y + r.height)) + MARGIN;
  const router = new OrthogonalRouter({
    xs: unique(xs).map((at) => ({ at })),
    ys: unique(ys).map((at) => ({ at })),
    obstacles,
    bounds: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
  });
  for (const r of routes)
    if (!badIds.has(r.id)) router.commit(r.points, r.source, r.target);
  for (const r of bad) {
    const found = router.route({
      starts: [{ port: r.points[0]!, side: r.sourceSide, escape: K.endStub }],
      ends: [
        {
          port: r.points[r.points.length - 1]!,
          side: r.targetSide,
          escape: K.endStub,
        },
      ],
      source: r.source,
      target: r.target,
      budget: REPAIR_BUDGET,
    });
    if (!found) continue;
    const points = simplify(
      found.points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })),
    );
    if (routeBlocked(r, points, kept)) continue;
    r.points = points;
    router.commit(points, r.source, r.target);
    repaired.add(r.id);
  }
  return repaired;
}

/** Parallel tracks a shared run may move to, nearest first (px off its line). */
const NUDGE_STEPS = [10, 20, 30, 40, 50, 60, 70, 80, 90].flatMap((d) => [
  d,
  -d,
]);
/** Rounds of the nudge pass (each moves vertical runs, then horizontal ones). */
const NUDGE_ROUNDS = 10;
/** Two runs this much collinear or less still read as two lines (a corner, a crossing). */
const TOUCH = 2;

/** What `separateRuns` did. */
export interface SeparateResult {
  /** Segments moved. */
  moves: number;
  /**
   * The label pills it was given, where they ended up: a label on a moved segment moves with it.
   * A label that could not stay on its route clear of everything is missing (to be placed again).
   */
  labels: Map<string, ErdRect>;
}

/**
 * Refine 2: routes that share a collinear run longer than `endStub` are moved apart. Each inner
 * horizontal or vertical segment of a route (relation order; never an end stub or a self loop)
 * that shares such a run moves across its line to the nearest parallel track (`NUDGE_STEPS`)
 * where it shares no run with any other route, the segments beside it keep their direction and
 * stay out of cards, header strips, loops and other relations' label pills, and both end stubs
 * stay at least `endStub` long. Vertical runs move first, then horizontal ones, so a chain of
 * shared runs comes apart over the rounds. Deterministic and bounded.
 *
 * Refine 3: the two segments beside a moved one change length. An end stub may not come to run
 * along another route for more than `endStub` (nor further than it already did); an inner
 * neighbour only as a last resort, and only one, since a later move can still separate it. A
 * label pill on the moved segment moves with it; a track where the route's own label then stays
 * within `LABEL_REACH` of its route and clear of cards, header strips, loops, end zones, other
 * routes and other labels is preferred over a nearer one where it would be placed again.
 */
export function separateRuns(
  routes: RepairRoute[],
  scene: RepairScene,
): SeparateResult {
  const headers = scene.frames.map(headerOf);
  const pills = new Map(scene.labels.map((l) => [l.id, { ...l.rect }]));
  // Ends never move here, so neither do their end zones.
  const zones = routes.flatMap((r) =>
    endZones(r.points, r.sourceSide, r.targetSide),
  );
  /** Whether `hit` holds for another relation's label pill. */
  const otherPill = (route: RepairRoute, hit: (p: ErdRect) => boolean) => {
    for (const [id, p] of pills) if (id !== route.id && hit(p)) return true;
    return false;
  };
  const blocked = (route: RepairRoute, a: ErdPoint, b: ErdPoint) =>
    scene.cards.some((c) => segmentEntersRect(a, b, c.rect)) ||
    headers.some((h) => segmentEntersRect(a, b, h)) ||
    scene.loops.some((l) => segmentEntersRect(a, b, l.rect)) ||
    otherPill(route, (p) => segmentEntersRect(a, b, p));
  /** The longest run a–b shares with any other route. */
  const runAlong = (route: RepairRoute, a: ErdPoint, b: ErdPoint) => {
    let most = 0;
    for (const o of routes) {
      if (o === route) continue;
      for (let k = 1; k < o.points.length; k++)
        most = Math.max(
          most,
          collinearOverlap(a, b, o.points[k - 1]!, o.points[k]!),
        );
    }
    return most;
  };
  /** Whether `route`'s own label `pill` may stay where it is with the route drawn as `points`. */
  const labelStays = (
    route: RepairRoute,
    points: readonly ErdPoint[],
    pill: ErdRect,
  ) =>
    nearRoute(points, pill) &&
    !scene.cards.some((c) => rectsOverlap(pill, c.rect)) &&
    !headers.some((h) => rectsOverlap(pill, h)) &&
    !scene.loops.some((l) => rectsOverlap(pill, l.rect)) &&
    !zones.some((z) => rectsOverlap(pill, z)) &&
    !otherPill(route, (p) => rectsOverlap(pill, p)) &&
    !routes.some(
      (o) =>
        o !== route &&
        o.points.some(
          (p, k) => k > 0 && segmentEntersRect(o.points[k - 1]!, p, pill),
        ),
    );
  const sign = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);
  const tryShift = (route: RepairRoute, k: number, vertical: boolean) => {
    const pts = route.points;
    const last = pts.length - 1;
    const pill = pills.get(route.id);
    // The label rides on segment k when it touches it.
    const rides = pill !== undefined && nearRoute([pts[k]!, pts[k + 1]!], pill);
    // The nearest track with the lowest cost: 0 clean; 1 the label is placed again; 2 an inner
    // neighbour, which a later move can still separate, now runs along another route.
    let best: { next: ErdPoint[]; label?: ErdRect; cost: number } | undefined;
    for (const d of NUDGE_STEPS) {
      const next = pts.map((p) => ({ x: p.x, y: p.y }));
      for (const q of [next[k]!, next[k + 1]!]) {
        if (vertical) q.x += d;
        else q.y += d;
      }
      const keepsWay = [k - 1, k + 1].every((j) => {
        const before = vertical
          ? pts[j + 1]!.x - pts[j]!.x
          : pts[j + 1]!.y - pts[j]!.y;
        const after = vertical
          ? next[j + 1]!.x - next[j]!.x
          : next[j + 1]!.y - next[j]!.y;
        return sign(before) === sign(after) && Math.abs(after) >= 2;
      });
      if (!keepsWay) continue;
      if ((next[1]!.x - next[0]!.x) * outward(route.sourceSide) < K.endStub)
        continue;
      if (
        (next[last - 1]!.x - next[last]!.x) * outward(route.targetSide) <
        K.endStub
      )
        continue;
      if ([k - 1, k, k + 1].some((j) => blocked(route, next[j]!, next[j + 1]!)))
        continue;
      if (runAlong(route, next[k]!, next[k + 1]!) > TOUCH) continue;
      // The neighbours grow or shrink. An end stub (which never moves) may not come to run
      // along another route for more than `endStub`, nor further than it did; at most one inner
      // neighbour may, as a last resort.
      const grown = [k - 1, k + 1].filter((j) => {
        const after = runAlong(route, next[j]!, next[j + 1]!);
        return (
          after > K.endStub && after > runAlong(route, pts[j]!, pts[j + 1]!)
        );
      });
      if (grown.length > 1 || grown.some((j) => j === 0 || j === last - 1))
        continue;
      const label =
        pill && rides
          ? {
              ...pill,
              x: pill.x + (vertical ? d : 0),
              y: pill.y + (vertical ? 0 : d),
            }
          : pill;
      const lost = label !== undefined && !labelStays(route, next, label);
      const cost = (grown.length ? 2 : 0) + (lost ? 1 : 0);
      const option = { next, ...(label && !lost ? { label } : {}), cost };
      if (cost === 0) {
        best = option;
        break;
      }
      if (!best || cost < best.cost) best = option;
    }
    if (!best) return false;
    route.points = best.next;
    if (best.label) pills.set(route.id, best.label);
    else pills.delete(route.id);
    return true;
  };
  let moves = 0;
  for (let round = 0; round < NUDGE_ROUNDS; round++) {
    let changed = false;
    for (const vertical of [true, false]) {
      for (const route of routes) {
        if (route.self) continue;
        for (let k = 1; k < route.points.length - 2; k++) {
          const a = route.points[k]!;
          const b = route.points[k + 1]!;
          const along = vertical
            ? a.x === b.x && a.y !== b.y
            : a.y === b.y && a.x !== b.x;
          if (!along || runAlong(route, a, b) <= K.endStub) continue;
          if (tryShift(route, k, vertical)) {
            moves += 1;
            changed = true;
          }
        }
      }
    }
    if (!changed) break;
  }
  return { moves, labels: pills };
}
