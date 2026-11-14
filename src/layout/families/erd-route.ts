/**
 * DG-95 E2 — route helpers of the ERD family: polyline clean-up, the end-stub rule (first and
 * last segments horizontal, leaving the border outward for at least `ERD_METRICS.endStub`),
 * self-relation loops, the straight routes of `stress` and `star`, and label placement clear of
 * cards and other labels. Pure, React-free and deterministic; every coordinate is an integer.
 */
import {
  ERD_METRICS,
  type ErdPoint,
  type ErdRect,
  type ErdSide,
} from "../../spec/flow-spec/erd-layout";

const K = ERD_METRICS;

/** Gap between the vertical runs of several self loops on one card. */
export const LOOP_STEP = 10;
/** Gap between a self loop's vertical run and its label. */
export const LOOP_LABEL_GAP = 6;
/** Padding around a label's text: the room its pill needs, kept clear of cards and labels. */
export const LABEL_PAD = 3;

/**
 * Refine 3: how far a label's pill may sit from its own route. It touches the route or lies at
 * most this many px off it, so the label reads as that line's (`nearRoute`).
 */
export const LABEL_REACH = 4;

export const outward = (side: ErdSide) => (side === "right" ? 1 : -1);

const same = (a: ErdPoint, b: ErdPoint) => a.x === b.x && a.y === b.y;

/** Drops repeated points and interior points on a straight line through their neighbours. */
export function simplify(points: readonly ErdPoint[]): ErdPoint[] {
  const out: ErdPoint[] = [];
  for (const p of points) {
    const q = { x: p.x, y: p.y };
    if (out.length && same(out[out.length - 1]!, q)) continue;
    while (out.length >= 2) {
      const a = out[out.length - 2]!;
      const b = out[out.length - 1]!;
      const cross = (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
      const dot = (b.x - a.x) * (q.x - b.x) + (b.y - a.y) * (q.y - b.y);
      if (cross === 0 && dot >= 0) out.pop();
      else break;
    }
    out.push(q);
  }
  return out;
}

/**
 * An orthogonal route's start made to meet the contract: it begins exactly at `anchor`, its
 * first segment is horizontal and runs outward for at least `stub` px. The vertical segment
 * after the stub moves with it, so the route stays orthogonal. A two-point route (a straight
 * run to the other border) cannot be lengthened and is left to the check.
 */
function fixStart(
  input: readonly ErdPoint[],
  anchor: ErdPoint,
  side: ErdSide,
  stub: number,
): ErdPoint[] {
  const out = outward(side);
  let pts = simplify(input);
  if (pts.length < 2)
    return [anchor, { x: anchor.x + out * stub, y: anchor.y }];
  const p1 = pts[1]!;
  if (pts[0]!.y === p1.y) {
    // Horizontal first segment: snap its height to the anchor (a rounding step at most).
    if (p1.y !== anchor.y && pts.length > 2 && pts[2]!.x === p1.x)
      p1.y = anchor.y;
    pts[0] = { ...anchor };
    if (p1.y !== anchor.y)
      pts.splice(
        1,
        0,
        { x: anchor.x + out * stub, y: anchor.y },
        { x: anchor.x + out * stub, y: p1.y },
      );
  } else {
    // Vertical first segment: insert a stub and move the vertical run out to it.
    const x = anchor.x + out * stub;
    pts = [{ ...anchor }, { x, y: anchor.y }, { x, y: p1.y }, ...pts.slice(1)];
  }
  pts = simplify(pts);
  if (pts.length > 2 && (pts[1]!.x - pts[0]!.x) * out < stub) {
    const x = pts[0]!.x + out * stub;
    const old = pts[1]!.x;
    pts[1] = { x, y: pts[1]!.y };
    if (pts[2]!.x === old) pts[2] = { x, y: pts[2]!.y };
    pts = simplify(pts);
  }
  return pts;
}

/** Both ends of an orthogonal route made to meet the contract (see `fixStart`). */
export function fixEnds(
  points: readonly ErdPoint[],
  start: { point: ErdPoint; side: ErdSide },
  end: { point: ErdPoint; side: ErdSide },
  stub: number = K.endStub,
): ErdPoint[] {
  const head = fixStart(points, start.point, start.side, stub);
  const tail = fixStart([...head].reverse(), end.point, end.side, stub);
  return tail.reverse();
}

/**
 * A straight route for `stress` and `star`: a horizontal stub out of each border and one
 * straight segment between the stub ends. Ends on the same side share one vertical run, far
 * enough out to clear both cards.
 */
export function straightRoute(
  a: ErdPoint,
  aSide: ErdSide,
  b: ErdPoint,
  bSide: ErdSide,
  stub: number = K.endStub,
): ErdPoint[] {
  if (aSide === bSide) {
    const x =
      aSide === "right" ? Math.max(a.x, b.x) + stub : Math.min(a.x, b.x) - stub;
    return simplify([a, { x, y: a.y }, { x, y: b.y }, b]);
  }
  return simplify([
    a,
    { x: a.x + outward(aSide) * stub, y: a.y },
    { x: b.x + outward(bSide) * stub, y: b.y },
    b,
  ]);
}

/** A self loop on `side` of a card: out along `y1`, a vertical run `reach` px out, back along `y2`. */
export function selfLoop(
  border: number,
  y1: number,
  y2: number,
  side: ErdSide,
  reach: number,
): ErdPoint[] {
  const x = border + outward(side) * reach;
  return [
    { x: border, y: y1 },
    { x, y: y1 },
    { x, y: y2 },
    { x: border, y: y2 },
  ];
}

// ── Rectangles and segments ──────────────────────────────────────────────────────────

/** Whether two rects overlap (touching edges do not), each grown by `gap`/2. */
export function rectsOverlap(a: ErdRect, b: ErdRect, gap = 0): boolean {
  return (
    a.x < b.x + b.width + gap &&
    b.x < a.x + a.width + gap &&
    a.y < b.y + b.height + gap &&
    b.y < a.y + a.height + gap
  );
}

export const inflate = (r: ErdRect, by: number): ErdRect => ({
  x: r.x - by,
  y: r.y - by,
  width: r.width + 2 * by,
  height: r.height + 2 * by,
});

export const rectInside = (inner: ErdRect, outer: ErdRect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

/**
 * Whether segment a–b passes through the open interior of `r` shrunk by `inset` (Liang–Barsky
 * clipping; any angle). Running along a border or touching a corner is not entering.
 */
export function segmentEntersRect(
  a: ErdPoint,
  b: ErdPoint,
  r: ErdRect,
  inset = 0.5,
): boolean {
  const x0 = r.x + inset;
  const y0 = r.y + inset;
  const x1 = r.x + r.width - inset;
  const y1 = r.y + r.height - inset;
  if (x1 <= x0 || y1 <= y0) return false;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number) => {
    if (p === 0) return q > 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return (
    clip(-dx, a.x - x0) &&
    clip(dx, x1 - a.x) &&
    clip(-dy, a.y - y0) &&
    clip(dy, y1 - a.y) &&
    t1 > t0
  );
}

/**
 * A route's end zones (erd-layout.ts, `label`): from each end point `endStub` out along its stub
 * and `endZoneHalf` above and below it, where the end marks are drawn (enlarged when zoomed
 * out). No label may overlap one.
 */
export function endZones(
  points: readonly ErdPoint[],
  sourceSide: ErdSide,
  targetSide: ErdSide,
): ErdRect[] {
  const zone = (p: ErdPoint, side: ErdSide): ErdRect => ({
    x: side === "right" ? p.x : p.x - K.endStub,
    y: p.y - K.endZoneHalf,
    width: K.endStub,
    height: 2 * K.endZoneHalf,
  });
  if (!points.length) return [];
  return [
    zone(points[0]!, sourceSide),
    zone(points[points.length - 1]!, targetSide),
  ];
}

/**
 * Whether `box` touches the polyline `points` or lies within `reach` px of it (inclusive: a
 * route exactly `reach` px off still counts).
 */
export function nearRoute(
  points: readonly ErdPoint[],
  box: ErdRect,
  reach: number = LABEL_REACH,
): boolean {
  const near = inflate(box, reach);
  return points.some(
    (p, i) => i > 0 && segmentEntersRect(points[i - 1]!, p, near, -0.5),
  );
}

/**
 * Whether a self relation's label `pill` sits on its own loop (`nearRoute`) or in its card's
 * label column level with it: at most `LOOP_LABEL_GAP` px right of the outermost of the card's
 * loops (`nest`, all on the right), and overlapping its own loop's height grown by
 * `LABEL_REACH`.
 */
export function selfLabelPlaced(
  own: readonly ErdPoint[],
  nest: ReadonlyArray<readonly ErdPoint[]>,
  pill: ErdRect,
): boolean {
  if (nearRoute(own, pill)) return true;
  if (!own.length) return false;
  const outer = Math.max(...nest.flatMap((pts) => pts.map((p) => p.x)));
  const ys = own.map((p) => p.y);
  return (
    pill.x >= outer &&
    pill.x <= outer + LOOP_LABEL_GAP &&
    pill.y <= Math.max(...ys) + LABEL_REACH &&
    pill.y + pill.height >= Math.min(...ys) - LABEL_REACH
  );
}

/** How far two segments run along each other (shared with the process family's check). */
export { collinearOverlap } from "./route-overlap";

// ── Labels ───────────────────────────────────────────────────────────────────────────

/**
 * Where a label of `width` × `height` (its pill, padding included) sits on a route: the
 * middle of the route's longest inner segment first, then along every segment, then just beside
 * the line (2 px off, within `LABEL_REACH`), then the same at finer steps along each segment;
 * the first spot `isClear` accepts wins. Every candidate lies on its route (refine 3: never
 * further off, where it would read as another line's). Returns the pill's top-left, or the first
 * candidate when nothing is clear (the check then reports it).
 */
export function placeLabel(
  points: readonly ErdPoint[],
  width: number,
  height: number,
  isClear: (box: ErdRect) => boolean,
): ErdPoint {
  const segments: Array<[ErdPoint, ErdPoint, number]> = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    segments.push([a, b, Math.hypot(b.x - a.x, b.y - a.y)]);
  }
  const inner = segments.length > 2 ? segments.slice(1, -1) : segments;
  const order = [
    ...[...inner].sort((s, t) => t[2] - s[2]),
    ...segments.filter((s) => !inner.includes(s)),
  ];
  const coarse = [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9];
  const fine = [
    0.45, 0.55, 0.4, 0.6, 0.3, 0.7, 0.25, 0.75, 0.15, 0.85, 0.05, 0.95,
  ];
  const candidates: ErdPoint[] = [];
  for (const [offset, fractions] of [
    [0, coarse],
    [1, coarse],
    [-1, coarse],
    [0, fine],
    [1, fine],
    [-1, fine],
  ] as const) {
    for (const [a, b] of order) {
      const horizontal = a.y === b.y;
      const vertical = a.x === b.x;
      // Off a horizontal line: above and below; off a vertical one: beside; off a slanted one
      // (stress, star): both.
      const shifts: Array<[number, number]> = [];
      if (!horizontal) shifts.push([offset * (width / 2 + 2), 0]);
      if (!vertical) shifts.push([0, offset * (height / 2 + 2)]);
      for (const f of fractions) {
        const cx = a.x + (b.x - a.x) * f;
        const cy = a.y + (b.y - a.y) * f;
        for (const [ox, oy] of shifts)
          candidates.push({
            x: Math.round(cx + ox - width / 2),
            y: Math.round(cy + oy - height / 2),
          });
      }
    }
  }
  for (const c of candidates) {
    if (isClear({ x: c.x, y: c.y, width, height })) return c;
  }
  return candidates[0] ?? { x: 0, y: 0 };
}
