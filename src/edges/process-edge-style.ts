import type { ProcPoint } from "../spec/flow-spec/process-layout";
import { arrowHead } from "./message-edge-style";
import { BEND, roundedPolyline } from "./rounded-path";

/**
 * DG-94 P3 — pure helpers for the process edges, React-free so a unit test can pin them.
 */

/** Stroke width of a `proc/next` flow; the dotted association is a rung lighter. */
export const NEXT_WIDTH = 1.75;
export const ASSOCIATION_WIDTH = 1.5;
/**
 * Dashed line, the same dash as a phase rule. DG-244: a process keeps two line styles (solid and
 * dashed), so the association is no longer dotted; it stays apart from a `proc/next` flow by its
 * dash, its lighter width and having no head.
 */
export const ASSOCIATION_DASH = "5 4";

/** Arrowhead length and half width, flow px (the architecture marker is 8 px tall). */
export const NEXT_HEAD = { length: 10, halfWidth: 5 } as const;
export { BEND } from "./rounded-path";

/**
 * The default-flow slash. The family puts a branch label only 4 px (`LABEL_GAP`) off the line,
 * right beside the mark, so the slash must stay under that: its perpendicular reach (half its
 * length times the sine of its tilt) plus half its stroke is `SLASH_REACH`, under 4 px, whichever
 * way the line runs. The stroke is fixed (not widened when a flow is lit) for the same reason.
 */
export const SLASH_LENGTH = 7;
export const SLASH_TILT = 45;
export const SLASH_STROKE = NEXT_WIDTH + 0.5;
export const SLASH_REACH =
  (SLASH_LENGTH / 2) * Math.sin((SLASH_TILT * Math.PI) / 180) +
  SLASH_STROKE / 2;

const round = (n: number) => Math.round(n * 100) / 100;

export interface RoutedNext {
  /** The line, rounded at every bend and ending at the head's base. */
  path: string;
  /** The head's three vertices (barb, tip, barb); absent for a degenerate route. */
  head: [ProcPoint, ProcPoint, ProcPoint] | undefined;
  /** The head's length: the full `NEXT_HEAD.length` unless the last segment is shorter. */
  headLength: number;
  /** Radius of the last bend (0 for a straight route). */
  lastRadius: number;
}

/**
 * A `proc/next` route as a rounded path and its arrowhead. The head keeps its full size; the
 * last bend gives way: its radius is `min(BEND, half the segment before, last segment minus the
 * head)`, at least 0, so the head never overlaps the corner. Only a last segment shorter than the
 * head shrinks the head. Zero-length segments (repeated points) are dropped first, so the edge
 * falls back to the last segment that has a length. The line stops at the head's base; the bends
 * come from the shared `roundedPolyline`.
 */
export function routeNext(points: readonly ProcPoint[]): RoutedNext {
  const none = { path: "", head: undefined, headLength: 0, lastRadius: 0 };
  const pts = points.filter(
    (p, i) => i === 0 || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y,
  );
  if (pts.length < 2) return none;
  const n = pts.length;
  const tip = pts[n - 1]!;
  const prev = pts[n - 2]!;
  const out = Math.hypot(tip.x - prev.x, tip.y - prev.y);
  const inLast =
    n >= 3 ? Math.hypot(prev.x - pts[n - 3]!.x, prev.y - pts[n - 3]!.y) : 0;
  const headLength = Math.min(NEXT_HEAD.length, out);
  const lastRadius =
    n >= 3
      ? Math.max(0, Math.min(BEND, inLast / 2, out - NEXT_HEAD.length))
      : 0;
  const halfWidth = (NEXT_HEAD.halfWidth * headLength) / NEXT_HEAD.length;
  return {
    path: roundedPolyline(pts, { lastRadius, trimEnd: headLength }),
    head: arrowHead(pts, headLength, halfWidth),
    headLength,
    lastRadius,
  };
}

/**
 * The slash mark's two end points: centred on `mark.at`, tilted `SLASH_TILT` degrees off the
 * segment direction `mark.angle` (degrees, clockwise from +x: 0 right, 90 down).
 */
export function defaultSlash(mark: {
  at: ProcPoint;
  angle: number;
}): [ProcPoint, ProcPoint] {
  const a = ((mark.angle + SLASH_TILT) * Math.PI) / 180;
  const ux = Math.cos(a) * (SLASH_LENGTH / 2);
  const uy = Math.sin(a) * (SLASH_LENGTH / 2);
  return [
    { x: round(mark.at.x - ux), y: round(mark.at.y - uy) },
    { x: round(mark.at.x + ux), y: round(mark.at.y + uy) },
  ];
}

/**
 * The next edge's accessible name, for the edge object's `ariaLabel`:
 * "Good fit? to Contract review: Yes". A guard with no label reads as "[condition]"; with a
 * label it follows as "when condition"; a default flow adds ", default flow"; a story step adds
 * ", walkthrough step N".
 */
export function procNextAriaLabel(
  source: string,
  target: string,
  data: {
    label?: string;
    condition?: string;
    default?: true;
    step?: number;
  },
): string {
  const text = data.label ?? (data.condition ? `[${data.condition}]` : "");
  const detail = [
    text,
    data.label && data.condition ? `when ${data.condition}` : "",
    data.default ? "default flow" : "",
    data.step !== undefined ? `walkthrough step ${data.step}` : "",
  ].filter(Boolean);
  return `${source} to ${target}${detail.length ? `: ${detail.join(", ")}` : ""}`;
}

/**
 * The hover tooltip: the guard in words ("Yes, when amount > 10k", "When settled"), plus
 * "default flow". Absent when there is neither a condition nor a default (the drawn label says it all).
 */
export function procNextTooltip(data: {
  label?: string;
  condition?: string;
  default?: true;
}): string | undefined {
  if (!data.condition && !data.default) return undefined;
  const parts = [
    data.label,
    data.condition
      ? data.label
        ? `when ${data.condition}`
        : `When ${data.condition}`
      : "",
    data.default
      ? data.label || data.condition
        ? "default flow"
        : "Default flow"
      : "",
  ].filter(Boolean);
  return parts.join(", ");
}

/** "Review note is attached to Contract review". */
export const procAssociationAriaLabel = (annotation: string, target: string) =>
  `${annotation} is attached to ${target}`;
