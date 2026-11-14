/**
 * DG-95 E3 — the end marks of an ERD relation, as pure geometry (crow's-foot notation). React-free
 * so a unit test pins every cardinality on both sides.
 *
 * Read from the entity border outward along the line: the INNER mark is the maximum (a bar for
 * `one` / `zero-one`, a crow's foot for `many` / `zero-many`); the OUTER mark is the minimum (a
 * bar for `one` / `many`, a ring for `zero-one` / `zero-many`). The foot's toes spread
 * `footSpread` either side of the line on the border and meet `footLength` out
 * (src/spec/flow-spec/erd-layout.ts). The route guarantees a straight run of at least
 * `endStub` (24) from the border, so every mark here stays within 19 px of it at base size and within `endStub` when enlarged
 * for a zoomed-out view (`markScale`).
 */
import type { ErdCardinality } from "../spec/flow-spec/erd";
import {
  ERD_METRICS,
  type ErdPoint,
  type ErdSide,
} from "../spec/flow-spec/erd-layout";

/** Distance of the inner bar from the border. */
export const INNER_BAR_AT = 6;
/** Gap between the inner mark's reach and the outer mark. */
export const OUTER_GAP = 4;
/** Radius of the "zero" ring. */
export const RING_RADIUS = 3;

/** The least a spread cap may shrink the marks, for ends that sit almost on top of each other. */
const MIN_SHARED_SCALE = 0.25;

export type Segment = { x1: number; y1: number; x2: number; y2: number };

export type EndMark =
  | { kind: "bar"; at: number; segment: Segment }
  | { kind: "crow"; at: number; reach: number; toes: [Segment, Segment] }
  | { kind: "ring"; at: number; cx: number; cy: number; r: number };

export type EndMarks = { inner: EndMark; outer: EndMark };

/** +1 when the line leaves the border toward the right (a right-side end), -1 toward the left. */
export const outward = (side: ErdSide): 1 | -1 => (side === "left" ? -1 : 1);

/** The maximum is many: `many` or `zero-many`. */
export const isMany = (c: ErdCardinality): boolean =>
  c === "many" || c === "zero-many";
/** The minimum is zero: `zero-one` or `zero-many`. */
export const isOptional = (c: ErdCardinality): boolean =>
  c === "zero-one" || c === "zero-many";

/**
 * The marks of one end. `end` is the route's point on the border and `side` the border the end
 * is on, which tells which way "outward" is.
 */
export function endMarks(
  end: ErdPoint,
  side: ErdSide,
  cardinality: ErdCardinality,
  scale = 1,
): EndMarks {
  const dir = outward(side);
  const footLength = ERD_METRICS.footLength * scale;
  const footSpread = ERD_METRICS.footSpread * scale;
  const innerBarAt = INNER_BAR_AT * scale;
  const outerGap = OUTER_GAP * scale;
  const ringRadius = RING_RADIUS * scale;
  const { x, y } = end;
  const barAt = (at: number): EndMark => ({
    kind: "bar",
    at,
    segment: {
      x1: x + at * dir,
      y1: y - footSpread,
      x2: x + at * dir,
      y2: y + footSpread,
    },
  });
  const inner: EndMark = isMany(cardinality)
    ? {
        kind: "crow",
        at: 0,
        reach: footLength,
        toes: [
          { x1: x, y1: y - footSpread, x2: x + footLength * dir, y2: y },
          { x1: x, y1: y + footSpread, x2: x + footLength * dir, y2: y },
        ],
      }
    : barAt(innerBarAt);
  const reach = inner.kind === "crow" ? inner.reach : inner.at;
  const outerAt = reach + outerGap;
  const outer: EndMark = isOptional(cardinality)
    ? {
        kind: "ring",
        at: outerAt,
        cx: x + outerAt * dir,
        cy: y,
        r: ringRadius,
      }
    : barAt(outerAt);
  return { inner, outer };
}

/** How far the unscaled marks of an end reach from the border: the outermost mark's far edge. */
export function markExtent(cardinality: ErdCardinality): number {
  const reach = isMany(cardinality) ? ERD_METRICS.footLength : INNER_BAR_AT;
  return reach + OUTER_GAP + (isOptional(cardinality) ? RING_RADIUS : 0);
}

/**
 * The factor every mark of an end (and its stroke) is enlarged by when the view is zoomed out:
 * at least `markMinScreen` px of crow's foot on screen (`footLength * zoom * scale`), never
 * smaller than 1 (zoom 1 and above, and any static export, draw the base size, except under `maxSpread`), and capped so
 * the whole mark set (inner and outer mark, ring included) stays within `endStub` and the factor
 * never exceeds `markMaxScale`, so the sideways paint stays within `endZoneHalf`. `maxSpread`
 * (default unlimited) also caps the sideways spread of the foot and the bars
 * (`footSpread * scale`), for ends that sit close to another end (`sharedSpreadLimit`); that
 * cap may take the scale below 1, because two ends that would touch must shrink.
 */
export function markScale(
  zoom: number,
  cardinality: ErdCardinality,
  maxSpread = Infinity,
): number {
  const spreadCap = Math.max(
    MIN_SHARED_SCALE,
    maxSpread / ERD_METRICS.footSpread,
  );
  if (!(zoom > 0) || zoom >= 1) return Math.min(1, spreadCap);
  const wanted = ERD_METRICS.markMinScreen / (ERD_METRICS.footLength * zoom);
  const cap = ERD_METRICS.endStub / markExtent(cardinality);
  // The spread cap wins over the floor of 1: two ends that would touch must shrink.
  const ceiling = Math.min(cap, ERD_METRICS.markMaxScale);
  return Math.min(Math.max(1, Math.min(wanted, ceiling)), spreadCap);
}

/**
 * The largest sideways spread (`footSpread * scale`) each of the two ends of a relation may use
 * when both sit on the same side of the same card (any self relation). The marks are painted with
 * round caps and a stroke of `paintWidth * scale`, so each bar or toe reaches half a stroke past
 * its geometric spread. With `gap` the vertical distance between the two end points, the scale
 * must satisfy `scale * (footSpread + paintWidth / 2) <= gap / 2 - 1`, which leaves the painted
 * extents of the two ends at least 1 px apart. `paintWidth` is the widest line the edge can paint
 * (identifying and selected included). Unlimited when the ends are not on one side of one card.
 */
export function sharedSpreadLimit(
  a: ErdPoint,
  b: ErdPoint,
  sameSideOfSameCard: boolean,
  paintWidth = 0,
): number {
  if (!sameSideOfSameCard) return Infinity;
  const room = Math.abs(a.y - b.y) / 2 - 1;
  return (
    (room * ERD_METRICS.footSpread) / (ERD_METRICS.footSpread + paintWidth / 2)
  );
}

const stroke = (s: Segment) => `M${s.x1} ${s.y1}L${s.x2} ${s.y2}`;

/** The strokes of both marks as one SVG path (the ring is separate: it is filled). */
export function marksPath(marks: EndMarks): string {
  return [marks.inner, marks.outer]
    .flatMap((m) =>
      m.kind === "bar"
        ? [stroke(m.segment)]
        : m.kind === "crow"
          ? m.toes.map(stroke)
          : [],
    )
    .join("");
}

/** The ring of an end, when its minimum is zero. */
export function marksRing(
  marks: EndMarks,
): { cx: number; cy: number; r: number } | undefined {
  return marks.outer.kind === "ring"
    ? { cx: marks.outer.cx, cy: marks.outer.cy, r: marks.outer.r }
    : undefined;
}
