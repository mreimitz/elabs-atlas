/**
 * DG-96 P2 — cross links of the `tree` family, routed after placement over the fixed cards (they
 * never move one), and the size of the whole drawing. Pure, React-free and deterministic.
 *
 * Tidy cross links go to the channel router (tree-channel.ts). This file routes radial ones: a
 * single cubic Bézier `[start, c1, c2, end]` from a point on one card's side to a point on the
 * other's. Every candidate leaves and enters along the outward normal of its side: `c1` lies
 * beyond the start's side and `c2` beyond the end's (by `MIN_REACH`, or by the gap between two
 * facing sides when that is smaller), so the end tangents always point away from their cards.
 *
 * Candidates, generated lazily in this order (the first clean one wins):
 * 1. Direct: the two sides that face each other across the larger gap, controls along their
 *    normals at most that gap out, so the curve stays between the two sides and can never pass
 *    through either end card; straight first.
 * 2. Rings: the same in the annulus between two rings (or just outside the last, or inside the
 *    first round an empty centre), the controls on the ends' own angles at a radius that puts the
 *    curve's midpoint in the annulus.
 * 3. Bends: the direct curve with both controls shifted sideways by `CROSS_BENDS` steps
 *    (`length × CROSS_BEND_SHARE`, clamped to `CROSS_BEND_MIN` … `CROSS_BEND_MAX`), then an arc
 *    (controls at a third and two thirds of the line between the centres, shifted the same way,
 *    pushed out of their cards) for the same steps.
 * 4. Fans: where the two facing sides overlap, straight parallel links `CROSS_FAN_STEP` apart
 *    across the overlap; then the direct curve attached `CROSS_FANS` of the side's length off the
 *    middle at both ends, straight and bent one step. So repeated links between the same two cards
 *    (a radial root included) get distinct curves.
 * 5. Wide bends: direct and arc with `CROSS_WIDE_BENDS` shares of the length, capped at
 *    `CROSS_WIDE_MAX` px, taken only when completely clean.
 *
 * 6. Side to side: a cubic between every pair of sides (`sideCubic`, centred and fanned), both
 *    controls out along the normals, at most the gap to the other card when the side faces it, so
 *    a C round the cards exists with both ends perpendicular and nothing overshoots.
 *
 * Every candidate goes through `settleEnd` (the stem rule) and is then tried twice: as built,
 * and aimed (`aimEnd`): each end control's offset across the side's normal clamped to
 * `AIM_ANGLE` of it, its offset along the normal kept (raised only on a link over 240 px long, to
 * a handle of `sqrt(24 × length)`); the whole outward reach, raised or the candidate's own, is
 * bounded by the gap to the card the side faces (`gapAhead`; 0 for one touching the side), so a
 * control never lands inside it. An aimed end arrives within `CROSS_END_ANGLE` of the normal over its
 * last `CROSS_APPROACH` px of arc length (`crossEndClean`). Score (lower wins, earliest on a tie): a
 * tuple of exact integer counts, compared lexicographically (`compareScore`), so each level
 * strictly outranks every level below it however large the counts get (no sum of doubles, no
 * level constants, no cap on any count):
 * 1. `reenter`: ends re-entering their card beyond the attachment point (`curveReenters`); the
 *    straight direct candidate never does, so no chosen route does (`checkTreeGeometry` reports
 *    one as an error);
 * 2. `outside`: leaving the allowed box (0 or 1): no coordinate below 0 (the drawing's origin never
 *    moves) and none more than `CROSS_MARGIN` past the cards' right or bottom edge; so cross links
 *    grow the drawing by at most `CROSS_MARGIN` on each axis (beyond that only through the straight
 *    fallback, i.e. a label larger than twice the margin);
 * 3. `stem`: ends that cannot keep `STEM_CLEAR` from a link attachment;
 * 4. `coincide`: links or earlier cross links it would be drawn over (`routesCoincide`), however
 *    many;
 * 5. `loop`: crossing itself (`curveLoops`, 0 or 1);
 * 6. `counted`: one each for a card the curve passes within `CROSS_CLEAR` of, a card or earlier
 *    label its label touches, and a tree link it hugs (`curveHugs`);
 * 7. `oblique`: ends that are not straight on (`crossEndClean`): only ever decides between routes
 *    equal on everything above, so a crossing or a loop is never taken to straighten a head.
 */
import type {
  TreeCrossRoute,
  TreeNodeGeometry,
  TreePoint,
  TreeRect,
  TreeSide,
  TreeTextBlock,
} from "../../spec/flow-spec/tree-layout";
import {
  NORMAL,
  TREE_METRICS,
  boundaryPoint,
  centreOf,
  crossEndClean,
  curveLoops,
  cubicAt,
  cubicBounds,
  curveHugs,
  curveReenters,
  denseCubic,
  labelBlock,
  linkAttachments,
  polylineHitsRect,
  rectsOverlap,
  round2,
  routePolyline,
  routesCoincide,
  splineBounds,
  sideOf,
  TreeGrid,
  type TreeModel,
  type TreePolyline,
  type TreeRouteWork,
} from "./tree-model";
import { routeTidyCross } from "./tree-channel";
import type { TreePlacement } from "./tree-place";

const K = TREE_METRICS;

type Cubic = [TreePoint, TreePoint, TreePoint, TreePoint];

/** A point on `side` of `r`, `u` × the side's length off its middle (+: right or down). */
function sidePoint(r: TreeRect, side: TreeSide, u = 0): TreePoint {
  switch (side) {
    case "top":
      return { x: round2(r.x + r.width * (0.5 + u)), y: r.y };
    case "bottom":
      return {
        x: round2(r.x + r.width * (0.5 + u)),
        y: round2(r.y + r.height),
      };
    case "left":
      return { x: r.x, y: round2(r.y + r.height * (0.5 + u)) };
    case "right":
      return {
        x: round2(r.x + r.width),
        y: round2(r.y + r.height * (0.5 + u)),
      };
  }
}

/** `c` moved out along the side's normal until it lies at least `min` beyond the side. */
function reachOut(
  start: TreePoint,
  side: TreeSide,
  c: TreePoint,
  min: number = K.MIN_REACH,
) {
  const n = NORMAL[side];
  const dot = (c.x - start.x) * n.x + (c.y - start.y) * n.y;
  const add = Math.max(0, min - dot);
  return { x: round2(c.x + n.x * add), y: round2(c.y + n.y * add) };
}

/** A cubic leaving each card where the ray towards its control crosses the boundary. */
function rayCubic(
  a: TreeRect,
  c1: TreePoint,
  b: TreeRect,
  c2: TreePoint,
): Cubic {
  const ca = centreOf(a);
  const cb = centreOf(b);
  const da = { x: c1.x - ca.x, y: c1.y - ca.y };
  const db = { x: c2.x - cb.x, y: c2.y - cb.y };
  const start = boundaryPoint(a, da);
  const end = boundaryPoint(b, db);
  return [
    start,
    reachOut(start, sideOf(a, start, da), c1),
    reachOut(end, sideOf(b, end, db), c2),
    end,
  ];
}

/** The sides of `a` and `b` that face each other across the larger gap, and that gap. */
function facingSides(a: TreeRect, b: TreeRect) {
  const ca = centreOf(a);
  const cb = centreOf(b);
  const vx = cb.x - ca.x;
  const vy = cb.y - ca.y;
  const gapX = Math.abs(vx) - (a.width + b.width) / 2;
  const gapY = Math.abs(vy) - (a.height + b.height) / 2;
  const horizontal = gapX >= gapY;
  const gap = Math.max(0, horizontal ? gapX : gapY);
  const sa: TreeSide = horizontal
    ? vx >= 0
      ? "right"
      : "left"
    : vy >= 0
      ? "bottom"
      : "top";
  const sb: TreeSide = horizontal
    ? vx >= 0
      ? "left"
      : "right"
    : vy >= 0
      ? "top"
      : "bottom";
  // The overlap of the two sides along their common axis (empty when lo >= hi).
  const lo = horizontal ? Math.max(a.y, b.y) : Math.max(a.x, b.x);
  const hi = horizontal
    ? Math.min(a.y + a.height, b.y + b.height)
    : Math.min(a.x + a.width, b.x + b.width);
  return { sa, sb, gap, horizontal, overlap: [lo, hi] as const };
}

/**
 * The direct curve: the sides facing each other across the larger gap, controls along their
 * normals (at most that gap out), bent sideways by `bend`, attached `fan` of the side off its
 * middle at both ends.
 */
function crossCurve(
  a: TreeRect,
  b: TreeRect,
  bend: number,
  fan = 0,
  /** Both ends at this coordinate along their sides (a parallel fan); overrides `fan`. */
  along?: number,
): Cubic {
  const { sa, sb, gap, horizontal } = facingSides(a, b);
  const clampU = (u: number) => Math.max(-0.45, Math.min(0.45, u));
  const at = (r: TreeRect, side: TreeSide): TreePoint => {
    if (along === undefined) return sidePoint(r, side, clampU(fan));
    const p = sidePoint(r, side);
    return horizontal
      ? { x: p.x, y: round2(along) }
      : { x: round2(along), y: p.y };
  };
  const start = at(a, sa);
  const end = at(b, sb);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  const floor = Math.min(K.MIN_REACH, gap);
  const reach = Math.max(
    floor,
    Math.min(K.CROSS_REACH_MAX, 0.45 * length, gap),
  );
  const perp =
    length > 0 ? { x: -dy / length, y: dx / length } : { x: 0, y: 1 };
  const shift = bend / 0.75;
  const na = NORMAL[sa];
  const nb = NORMAL[sb];
  return [
    start,
    reachOut(
      start,
      sa,
      {
        x: start.x + na.x * reach + perp.x * shift,
        y: start.y + na.y * reach + perp.y * shift,
      },
      floor,
    ),
    reachOut(
      end,
      sb,
      {
        x: end.x + nb.x * reach + perp.x * shift,
        y: end.y + nb.y * reach + perp.y * shift,
      },
      floor,
    ),
    end,
  ];
}

/** The arc: controls at a third and two thirds of the centre line, shifted sideways by `bend`. */
function arcCurve(a: TreeRect, b: TreeRect, bend: number): Cubic {
  const ca = centreOf(a);
  const cb = centreOf(b);
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  const length = Math.hypot(dx, dy) || 1;
  const shift = bend / 0.75;
  const n = { x: -dy / length, y: dx / length };
  return rayCubic(
    a,
    { x: ca.x + dx / 3 + n.x * shift, y: ca.y + dy / 3 + n.y * shift },
    b,
    {
      x: ca.x + (2 * dx) / 3 + n.x * shift,
      y: ca.y + (2 * dy) / 3 + n.y * shift,
    },
  );
}

/** Radial ring candidates (see the file header). */
function* ringCubics(
  a: TreeRect,
  aId: string,
  da: number,
  b: TreeRect,
  bId: string,
  db: number,
  placement: TreePlacement,
  singleRoot: boolean,
): Generator<Cubic> {
  const rings = placement.rings ?? [];
  const center = placement.center;
  const angles = placement.angles;
  if (!center || !angles || rings.length === 0) return;
  if (singleRoot && (da === 0 || db === 0)) return; // the fans cover the centre root
  const last = rings.length - 1;
  const annulus = (inner: number): number | undefined => {
    if (inner === last) return rings[last]! + K.RING_STEP_MIN / 2;
    if (inner >= 0) return (rings[inner]! + rings[inner + 1]!) / 2;
    return singleRoot ? undefined : rings[0]! / 2; // inside the first ring of a forest
  };
  const mids: number[] = [];
  const push = (r: number | undefined) => {
    if (r !== undefined) mids.push(r);
  };
  if (da === db) {
    push(annulus(da));
    push(annulus(da - 1));
  } else if (Math.abs(da - db) === 1) push(annulus(Math.min(da, db)));
  else {
    push(annulus(Math.min(da, db)));
    push(annulus(Math.max(da, db) - 1));
  }
  const ta = angles.get(aId)!;
  const tb = angles.get(bId)!;
  let delta = (tb - ta) % (2 * Math.PI);
  if (delta > Math.PI) delta -= 2 * Math.PI;
  if (delta <= -Math.PI) delta += 2 * Math.PI;
  const cos = Math.cos(Math.abs(delta) / 2);
  if (cos < 0.25) return;
  const ra = rings[da]!;
  const rb = rings[db]!;
  for (const rm of mids)
    for (const scale of [1, 0.92, 1.08]) {
      // A symmetric cubic's midpoint is (start + end) / 8 + 3 (c1 + c2) / 8.
      const radius = Math.max(0, ((4 * rm * scale) / cos - (ra + rb) / 2) / 3);
      const c1 = {
        x: center.x + radius * Math.cos(ta),
        y: center.y + radius * Math.sin(ta),
      };
      const c2 = {
        x: center.x + radius * Math.cos(tb),
        y: center.y + radius * Math.sin(tb),
      };
      yield rayCubic(a, c1, b, c2);
    }
}

/**
 * The endpoint rule every candidate goes through: an end within `STEM_CLEAR` of a point where a
 * parent → child link attaches to its card slides along its side (control point with it, so the
 * tangent still leaves along the side's normal) to the nearest position that keeps the clearance.
 * `ok: false` when the side has no such position (the router then penalises the candidate).
 */
function settleEnd(
  p: TreePoint,
  c: TreePoint,
  r: TreeRect,
  attach: readonly TreePoint[] | undefined,
): { p: TreePoint; c: TreePoint; ok: boolean } {
  if (!attach || attach.length === 0) return { p, c, ok: true };
  const side = sideOf(r, p, { x: c.x - p.x, y: c.y - p.y });
  const alongX = side === "top" || side === "bottom";
  const s = alongX ? p.x : p.y;
  const lo = alongX ? r.x : r.y;
  const hi = lo + (alongX ? r.width : r.height);
  const blocked: Array<[number, number]> = [];
  for (const q of attach) {
    const d = alongX ? Math.abs(q.y - p.y) : Math.abs(q.x - p.x);
    if (d >= K.STEM_CLEAR) continue;
    const half = Math.sqrt(K.STEM_CLEAR * K.STEM_CLEAR - d * d);
    const qs = alongX ? q.x : q.y;
    blocked.push([qs - half, qs + half]);
  }
  const free = (v: number) =>
    v >= lo && v <= hi && blocked.every(([b0, b1]) => v <= b0 || v >= b1);
  if (free(s)) return { p, c, ok: true };
  let to: number | undefined;
  for (const [b0, b1] of blocked)
    for (const v of [Math.floor(b0 * 100) / 100, Math.ceil(b1 * 100) / 100])
      if (free(v) && (to === undefined || Math.abs(v - s) < Math.abs(to - s)))
        to = v;
  if (to === undefined) return { p, c, ok: false };
  const dx = alongX ? to - s : 0;
  const dy = alongX ? 0 : to - s;
  return {
    p: { x: round2(p.x + dx), y: round2(p.y + dy) },
    c: { x: round2(c.x + dx), y: round2(c.y + dy) },
    ok: true,
  };
}

const SIDES: readonly TreeSide[] = ["top", "bottom", "left", "right"];
/** Where `sideCubic` attaches, as shares of each side off its middle (A, B): centred first. */
const SIDE_FANS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0.3, 0.3],
  [-0.3, -0.3],
  [0.3, -0.3],
  [-0.3, 0.3],
  [0.15, 0.15],
  [-0.15, -0.15],
];

/**
 * How far side `side` of `a` is from `b` along its normal, or -1 when `b` is not ahead of the side:
 * behind it, or not laterally in front of it. The lateral test is against the whole side, give or
 * take the card clearance `CROSS_CLEAR` (a card clear of the side's ends is not in the way; one
 * just past an end still is). 0 means a card touching the side, which needs real lateral overlap
 * (no clearance slack): a card touching only diagonally at the corner is not in the control's path,
 * so it is -1 and the caller keeps its `MIN_REACH` floor.
 */
function gapAhead(a: TreeRect, side: TreeSide, b: TreeRect): number {
  const horizontal = side === "left" || side === "right";
  const lo = Math.max(horizontal ? a.y : a.x, horizontal ? b.y : b.x);
  const hi = Math.min(
    horizontal ? a.y + a.height : a.x + a.width,
    horizontal ? b.y + b.height : b.x + b.width,
  );
  if (!(hi + K.CROSS_CLEAR > lo)) return -1;
  let gap: number;
  switch (side) {
    case "right":
      gap = b.x - (a.x + a.width);
      break;
    case "left":
      gap = a.x - (b.x + b.width);
      break;
    case "bottom":
      gap = b.y - (a.y + a.height);
      break;
    case "top":
      gap = a.y - (b.y + b.height);
      break;
  }
  if (gap < 0) return -1;
  if (gap === 0 && !(hi > lo)) return -1;
  return gap;
}

/**
 * A cubic from side `sa` of `a` to side `sb` of `b` (each `fan` of its side off the middle),
 * the controls `reachA` and `reachB` out along their sides' normals: the ends are straight on, whatever the
 * pair of sides (a C round the cards when both sides face the same way).
 */
function sideCubic(
  a: TreeRect,
  sa: TreeSide,
  reachA: number,
  b: TreeRect,
  sb: TreeSide,
  reachB: number,
  fanA = 0,
  fanB = fanA,
): Cubic {
  const start = sidePoint(a, sa, fanA);
  const end = sidePoint(b, sb, fanB);
  const na = NORMAL[sa];
  const nb = NORMAL[sb];
  return [
    start,
    {
      x: round2(start.x + na.x * reachA),
      y: round2(start.y + na.y * reachA),
    },
    { x: round2(end.x + nb.x * reachB), y: round2(end.y + nb.y * reachB) },
    end,
  ];
}

/** The most an aimed control strays across its side's normal, as an angle from it. */
const AIM_ANGLE = 10;
/** The longest handle an aimed control is raised to on a long link. */
const AIM_LONG_MAX = 480;
/** The score terms, most significant first: index `i` of a `Score` is `SCORE_LEVELS[i]`. */
export const SCORE_LEVELS = [
  "reenter",
  "outside",
  "stem",
  "coincide",
  "loop",
  "counted",
  "oblique",
] as const;
/**
 * A route's score: one exact non-negative integer per term of `SCORE_LEVELS`. Compared
 * lexicographically by `compareScore`, so no level can be outweighed by any count of the levels
 * below it (a sum of weighted doubles could not promise that: at 1e13 a double no longer tells
 * 1e-3 from 2e-3).
 */
type Score = [number, number, number, number, number, number, number];
const R = {
  REENTER: 0,
  OUTSIDE: 1,
  STEM: 2,
  COINCIDE: 3,
  LOOP: 4,
  COUNTED: 5,
  OBLIQUE: 6,
} as const;
const zeroScore = (): Score => [0, 0, 0, 0, 0, 0, 0];
/** Negative when `a` is the better (lower) score, 0 when equal, positive when `b` is. */
export function compareScore(a: readonly number[], b: readonly number[]) {
  for (let i = 0; i < SCORE_LEVELS.length; i++) {
    const d = a[i]! - b[i]!;
    if (d !== 0) return d;
  }
  return 0;
}
/** A wide bend is taken only when completely clean: no counted term (an oblique end is allowed). */
const WIDE_LIMIT: Score = [0, 0, 0, 0, 0, 1, 0];

/**
 * The control `c` of the end `p` on card `r` with its offset across the side's normal clamped to
 * `AIM_ANGLE` of the normal; its offset along the normal is kept (see `AIM_LONG_MAX` for a long
 * link), and the whole outward reach is bounded by the gap to the card the side faces
 * (`gapAhead`), so a curve is never pulled out past the other card.
 */
function aimEnd(
  p: TreePoint,
  c: TreePoint,
  r: TreeRect,
  other: TreeRect,
  span: number,
): TreePoint {
  const side = sideOf(r, p, { x: c.x - p.x, y: c.y - p.y });
  const n = NORMAL[side];
  const t = { x: -n.y, y: n.x };
  // A long link needs a long handle, or the curve turns away within the first 12 px (the end
  // chord turns by about 4 × length / handle² radians): raised to `sqrt(24 × length)` (at most
  // `AIM_LONG_MAX`), never past the other card when the side faces it.
  const ahead = gapAhead(r, side, other);
  // The floor is capped by the gap to the other card when the side faces it (as `crossCurve`
  // and `sideCubic` do), so a short link never has its control inside the other card; a card
  // touching the side (gap 0) caps it at 0.
  const cap = ahead >= 0 ? ahead : Infinity;
  const minReach = Math.min(K.MIN_REACH, cap);
  const longReach =
    span > 240 ? Math.min(AIM_LONG_MAX, Math.sqrt(24 * span), cap) : 0;
  // Never less than MIN_REACH outward: a control that is not outward along this side (a card
  // corner, where the side is the one the route heads out of) would collapse onto the end.
  // A card the side faces (gap 0 or more) bounds the whole outward reach, the candidate's own
  // included, so a control never lands inside it.
  const along = Math.min(
    Math.max((c.x - p.x) * n.x + (c.y - p.y) * n.y, longReach, minReach),
    cap,
  );
  const across = (c.x - p.x) * t.x + (c.y - p.y) * t.y;
  const lim = Math.tan((AIM_ANGLE * Math.PI) / 180) * Math.max(0, along);
  const lateral = Math.max(-lim, Math.min(lim, across));
  return {
    x: round2(p.x + n.x * along + t.x * lateral),
    y: round2(p.y + n.y * along + t.y * lateral),
  };
}

/**
 * Every cross link's route: tidy by the channel router (tree-channel.ts), radial here. `work`
 * (optional) counts the candidates scored, for a deterministic work budget in tests.
 */
export function routeCross(
  model: TreeModel,
  placement: TreePlacement,
  work?: TreeRouteWork,
): Map<string, TreeCrossRoute> {
  if (placement.bands) return routeTidyCross(model, placement, work);
  const nodes: ReadonlyMap<string, TreeNodeGeometry> = placement.nodes;
  const out = new Map<string, TreeCrossRoute>();
  if (model.cross.length === 0) return out;
  const cards = [...nodes.entries()].map(([id, g]) => ({ id, rect: g.rect }));
  const cardGrid = new TreeGrid();
  let right = 0;
  let bottom = 0;
  cards.forEach((c, k) => {
    cardGrid.insert(k, c.rect);
    right = Math.max(right, c.rect.x + c.rect.width);
    bottom = Math.max(bottom, c.rect.y + c.rect.height);
  });
  const maxX = right + K.CROSS_MARGIN;
  const maxY = bottom + K.CROSS_MARGIN;
  // Every drawn route (the tree links first, then each cross link once routed), filed by segment
  // with the coincide / hug tolerance, so a query with a candidate's own segments finds every
  // route it could coincide with or hug.
  const routes: TreePolyline[] = [];
  const routeGrid = new TreeGrid();
  const slack = Math.max(K.COINCIDE_TOL, K.HUG_TOL);
  const addRoute = (line: TreePolyline) => {
    routeGrid.insertPolyline(routes.length, line.points, slack);
    routes.push(line);
  };
  for (const l of placement.links.values()) addRoute(routePolyline(l));
  const treeLinks = routes.length;
  const attachments = linkAttachments(
    model.links.map((l) => ({
      source: l.source,
      target: l.target,
      points: placement.links.get(l.id)!.points,
    })),
  );
  const labels: TreeRect[] = [];
  const labelGrid = new TreeGrid();
  const single = model.roots.length === 1;
  for (const cross of model.cross) {
    const a = nodes.get(cross.source)!.rect;
    const b = nodes.get(cross.target)!.rect;
    const da = nodes.get(cross.source)!.depth;
    const db = nodes.get(cross.target)!.depth;
    const attachA = attachments.get(cross.source);
    const attachB = attachments.get(cross.target);
    const ca = centreOf(a);
    const cb = centreOf(b);
    const length = Math.hypot(cb.x - ca.x, cb.y - ca.y);
    const step = Math.min(
      K.CROSS_BEND_MAX,
      Math.max(K.CROSS_BEND_MIN, length * K.CROSS_BEND_SHARE),
    );
    // Lazily: most links take the first or one of the first few candidates.
    function* candidates(): Generator<{ points: Cubic; wide: boolean }> {
      yield { points: crossCurve(a, b, 0), wide: false };
      for (const points of ringCubics(
        a,
        cross.source,
        da,
        b,
        cross.target,
        db,
        placement,
        single,
      ))
        yield { points, wide: false };
      for (const k of K.CROSS_BENDS)
        if (k !== 0) yield { points: crossCurve(a, b, k * step), wide: false };
      for (const k of K.CROSS_BENDS)
        if (k !== 0) yield { points: arcCurve(a, b, k * step), wide: false };
      const { overlap } = facingSides(a, b);
      const middle = (overlap[0] + overlap[1]) / 2;
      for (let j = 1; j <= 16; j++) {
        const k = j % 2 ? (j + 1) / 2 : -j / 2;
        const at = middle + k * K.CROSS_FAN_STEP;
        if (at > overlap[0] + 4 && at < overlap[1] - 4)
          yield { points: crossCurve(a, b, 0, 0, at), wide: false };
      }
      for (const fan of K.CROSS_FANS) {
        yield { points: crossCurve(a, b, 0, fan), wide: false };
        yield {
          points: crossCurve(a, b, Math.sign(fan) * step, fan),
          wide: false,
        };
      }
      for (const k of K.CROSS_WIDE_BENDS) {
        const bend =
          Math.sign(k) * Math.min(K.CROSS_WIDE_MAX, Math.abs(k) * length);
        yield { points: crossCurve(a, b, bend), wide: true };
        yield { points: arcCurve(a, b, bend), wide: true };
      }
      // Side to side, the controls out along the normals, no further than the gap to the other
      // card when the side faces it (a touching card, gap 0, included).
      for (const share of [0.4, 0.7, 1.1, 1.6])
        for (const [fanA, fanB] of SIDE_FANS)
          for (const sa of SIDES)
            for (const sb of SIDES) {
              const cap = (side: TreeSide, from: TreeRect, to: TreeRect) => {
                const gap = gapAhead(from, side, to);
                return gap >= 0 ? gap : K.CROSS_REACH_MAX;
              };
              const reach = (side: TreeSide, from: TreeRect, to: TreeRect) =>
                Math.max(
                  Math.min(K.MIN_REACH, cap(side, from, to)),
                  Math.min(
                    K.CROSS_REACH_MAX,
                    cap(side, from, to),
                    share * length,
                  ),
                );
              yield {
                points: sideCubic(
                  a,
                  sa,
                  reach(sa, a, b),
                  b,
                  sb,
                  reach(sb, b, a),
                  fanA,
                  fanB,
                ),
                wide: false,
              };
            }
    }
    let best:
      { score: Score; route: TreeCrossRoute; line: TreePolyline } | undefined;
    const seen = new Set<string>();
    let scored = 0;
    search: for (const candidate of candidates())
      for (const aim of [false, true]) {
        // The endpoint rule, then the score term by term (cheapest first), dropping a candidate
        // as soon as its partial score can no longer beat the best (every term is ≥ 0, so the
        // winner is the one an exhaustive scoring would pick).
        const [p0, p1, p2, p3] = candidate.points;
        const s = settleEnd(p0, p1, a, attachA);
        const e = settleEnd(p3, p2, b, attachB);
        const span = Math.hypot(e.p.x - s.p.x, e.p.y - s.p.y);
        const points: Cubic = aim
          ? [
              s.p,
              aimEnd(s.p, s.c, a, b, span),
              aimEnd(e.p, e.c, b, a, span),
              e.p,
            ]
          : [s.p, s.c, e.c, e.p];
        const key = points.map((q) => `${q.x},${q.y}`).join(";");
        if (seen.has(key)) continue;
        seen.add(key);
        scored += 1;
        // A wide bend is taken only when completely clean.
        const bound: Score | undefined = candidate.wide
          ? best && compareScore(best.score, WIDE_LIMIT) < 0
            ? best.score
            : WIDE_LIMIT
          : best?.score;
        const spent = () =>
          bound !== undefined && compareScore(score, bound) >= 0;
        const line = routePolyline({ points, curve: true });
        const score = zeroScore();
        score[R.REENTER] =
          (curveReenters(line.points, a) ? 1 : 0) +
          (curveReenters(line.points, b) ? 1 : 0);
        if (spent()) continue;
        const bounds = cubicBounds(points);
        let label: TreeTextBlock | undefined;
        if (cross.label) label = labelBlock(cross.label, cubicAt(points, 0.5));
        const box = label ? label.box : undefined;
        const outside =
          bounds.x < 0 ||
          bounds.y < 0 ||
          bounds.x + bounds.width > maxX ||
          bounds.y + bounds.height > maxY ||
          (box !== undefined &&
            (box.x < 0 ||
              box.y < 0 ||
              box.x + box.width > maxX ||
              box.y + box.height > maxY));
        score[R.OUTSIDE] = outside ? 1 : 0;
        score[R.STEM] = (s.ok ? 0 : 1) + (e.ok ? 0 : 1);
        if (spent()) continue;
        for (const k of cardGrid.nearPolyline(line.points, K.CROSS_CLEAR)) {
          const card = cards[k]!;
          if (card.id === cross.source || card.id === cross.target) continue;
          if (polylineHitsRect(line.points, card.rect, K.CROSS_CLEAR))
            score[R.COUNTED] += 1;
        }
        if (spent()) continue;
        if (box) {
          for (const k of cardGrid.near(box, K.LABEL_CLEAR))
            if (rectsOverlap(box, cards[k]!.rect, K.LABEL_CLEAR))
              score[R.COUNTED] += 1;
          for (const k of labelGrid.near(box, K.LABEL_CLEAR))
            if (rectsOverlap(box, labels[k]!, K.LABEL_CLEAR))
              score[R.COUNTED] += 1;
          if (spent()) continue;
        }
        let coinciding = 0;
        for (const k of routeGrid.nearPolyline(line.points))
          if (routesCoincide(line, routes[k]!)) coinciding += 1;
        score[R.COINCIDE] = coinciding;
        if (spent()) continue;
        if (curveLoops(points)) score[R.LOOP] = 1;
        if (spent()) continue;
        const dense = denseCubic(points);
        for (const k of routeGrid.nearPolyline(dense))
          if (k < treeLinks && curveHugs(dense, routes[k]!))
            score[R.COUNTED] += 1;
        if (spent()) continue;
        score[R.OBLIQUE] =
          (crossEndClean(points, a, false) ? 0 : 1) +
          (crossEndClean(points, b, true) ? 0 : 1);
        if (spent()) continue;
        best = { score, route: { points, ...(label ? { label } : {}) }, line };
        if (score.every((v) => v === 0)) break search;
      }
    if (work) {
      work.candidates += scored;
      work.maxCandidates = Math.max(work.maxCandidates, scored);
    }
    out.set(cross.id, best!.route);
    addRoute(best!.line);
    if (best!.route.label) {
      labelGrid.insert(labels.length, best!.route.label.box);
      labels.push(best!.route.label.box);
    }
  }
  return out;
}

/** The whole drawing: every card, link, cross curve and label, plus `PAGE_PAD` right and below. */
export function drawingSize(
  nodes: Iterable<TreeNodeGeometry>,
  links: Iterable<{
    points: TreePoint[];
    curve: boolean;
    label?: TreeTextBlock;
  }>,
  cross: Iterable<TreeCrossRoute>,
): { width: number; height: number } {
  let right = 0;
  let bottom = 0;
  let any = false;
  const grow = (r: TreeRect) => {
    any = true;
    right = Math.max(right, r.x + r.width);
    bottom = Math.max(bottom, r.y + r.height);
  };
  for (const n of nodes) grow(n.rect);
  for (const l of links) {
    if (l.curve) grow(cubicBounds(l.points));
    else for (const p of l.points) grow({ ...p, width: 0, height: 0 });
    if (l.label) grow(l.label.box);
  }
  for (const c of cross) {
    grow(splineBounds(c.points));
    if (c.label) grow(c.label.box);
  }
  if (!any) return { width: 0, height: 0 };
  return {
    width: Math.ceil(right + K.PAGE_PAD),
    height: Math.ceil(bottom + K.PAGE_PAD),
  };
}

/** Test-only hooks (see scripts/tests/fixtures/tree-layout-entry.ts). */
export const __internal = { aimEnd, gapAhead, compareScore, SCORE_LEVELS };
