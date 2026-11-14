/**
 * Where a story marker stands, clear of lines and borders (pure, unit-tested).
 *
 * A marker used to sit with its bottom on the node's top edge and, on a flow, right under the
 * label — which put it on the node's border, on a zone's frame, or on the line itself. Here:
 *
 * - `nodeMarkerSpot`: the row of a node's markers stands `MARKER_CLEARANCE` away from the box,
 *   above its left corner by default; when a route, a sibling box or the parent zone's header
 *   strip is in the way, the row tries above-right, below-left, below-right, then the left and
 *   right sides, and falls back to above-left.
 * - `edgeMarkerSpot`: a flow's marker stands beside the segment its label sits on, on the side
 *   across from the label (below when the label is above or on the line), `MARKER_CLEARANCE`
 *   from the line.
 */
import type { RoutePoint } from "../edges/data-flow-edge-data";
import { MARKER_SIZE } from "./story-nav";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Room between a marker and the line or border it stands beside. */
export const MARKER_CLEARANCE = 6;

const overlaps = (a: Box, b: Box, margin = 0) =>
  a.x < b.x + b.width + margin &&
  a.x + a.width + margin > b.x &&
  a.y < b.y + b.height + margin &&
  a.y + a.height + margin > b.y;

/** Whether the orthogonal segment a→b crosses `box` (with `margin` around the box). */
function segmentHits(a: RoutePoint, b: RoutePoint, box: Box, margin: number) {
  const x0 = Math.min(a.x, b.x),
    x1 = Math.max(a.x, b.x),
    y0 = Math.min(a.y, b.y),
    y1 = Math.max(a.y, b.y);
  return (
    x1 > box.x - margin &&
    x0 < box.x + box.width + margin &&
    y1 > box.y - margin &&
    y0 < box.y + box.height + margin
  );
}

export interface NodeMarkerScene {
  /** Absolute routes of every drawn flow. */
  routes: readonly (readonly RoutePoint[])[];
  /** Absolute boxes the row may not cover (sibling nodes, notes, chips). */
  boxes: readonly Box[];
  /** The parent zone's header strip (absolute), when the node sits in a zone. */
  header?: Box;
}

/**
 * The top-left corner of a node's marker row (`rowWidth` wide, one marker tall), absolute.
 * `box` is the node's absolute box.
 */
export function nodeMarkerSpot(
  box: Box,
  rowWidth: number,
  scene: NodeMarkerScene,
): { x: number; y: number } {
  const gap = MARKER_CLEARANCE;
  const h = MARKER_SIZE;
  const candidates = [
    { x: box.x, y: box.y - gap - h }, // above, left-aligned
    { x: box.x + box.width - rowWidth, y: box.y - gap - h }, // above, right-aligned
    { x: box.x, y: box.y + box.height + gap }, // below, left-aligned
    { x: box.x + box.width - rowWidth, y: box.y + box.height + gap }, // below, right-aligned
    { x: box.x - gap - rowWidth, y: box.y + box.height / 2 - h / 2 }, // left of the box
    { x: box.x + box.width + gap, y: box.y + box.height / 2 - h / 2 }, // right of the box
  ];
  const clear = (at: { x: number; y: number }) => {
    const row = { x: at.x, y: at.y, width: rowWidth, height: h };
    if (scene.header && overlaps(row, scene.header)) return false;
    if (scene.boxes.some((b) => overlaps(row, b, 2))) return false;
    return !scene.routes.some((points) =>
      points.some((p, i) => i > 0 && segmentHits(points[i - 1]!, p, row, 2)),
    );
  };
  return candidates.find(clear) ?? candidates[0]!;
}

/**
 * The centre of a flow's marker: beside the segment the label sits on (the segment nearest
 * `label`'s centre, else the route's middle segment), across the line from the label.
 */
export function edgeMarkerSpot(
  points: readonly RoutePoint[],
  label: Box | undefined,
  index = 0,
): { x: number; y: number } {
  const offset = MARKER_SIZE / 2 + MARKER_CLEARANCE;
  if (points.length < 2) {
    const p = points[0] ?? { x: 0, y: 0 };
    return { x: p.x, y: p.y + offset + index * (MARKER_SIZE + 6) };
  }
  const anchor = label
    ? { x: label.x + label.width / 2, y: label.y + label.height / 2 }
    : undefined;
  // The label's segment: the one whose span contains the anchor's projection and is nearest.
  let best = 1,
    bestDistance = Infinity;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!;
    const horizontal = Math.abs(a.y - b.y) <= Math.abs(a.x - b.x);
    const at = anchor ?? {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
    };
    const along = horizontal
      ? Math.max(Math.min(a.x, b.x), Math.min(Math.max(a.x, b.x), at.x))
      : Math.max(Math.min(a.y, b.y), Math.min(Math.max(a.y, b.y), at.y));
    const near = horizontal ? { x: along, y: a.y } : { x: a.x, y: along };
    const distance = Math.hypot(near.x - at.x, near.y - at.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  const a = points[best - 1]!,
    b = points[best]!;
  const horizontal = Math.abs(a.y - b.y) <= Math.abs(a.x - b.x);
  const mid = anchor
    ? horizontal
      ? {
          x: Math.max(
            Math.min(a.x, b.x),
            Math.min(Math.max(a.x, b.x), anchor.x),
          ),
          y: a.y,
        }
      : {
          x: a.x,
          y: Math.max(
            Math.min(a.y, b.y),
            Math.min(Math.max(a.y, b.y), anchor.y),
          ),
        }
    : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  // Across the line from the label: above (or left) only when the label is below (or
  // right of) the line; below when the label is above, on the line, or absent.
  const labelAfter =
    anchor !== undefined &&
    (horizontal ? anchor.y > mid.y + 1 : anchor.x > mid.x + 1);
  const sign = labelAfter ? -1 : 1;
  const step = index * (MARKER_SIZE + 6);
  return horizontal
    ? { x: mid.x, y: mid.y + sign * (offset + step) }
    : { x: mid.x + sign * (offset + step), y: mid.y };
}
