/**
 * One bend helper for every orthogonal edge that softens its corners (the marketecture arrow and
 * the process flows): React-free, so a unit test can pin it.
 */
export interface BendPoint {
  x: number;
  y: number;
}

/** Corner radius of a bend: orthogonal, softened, never more than half a short segment. */
export const BEND = 8;

export interface RoundedOptions {
  /** Radius of the LAST bend, instead of the default (at most `BEND`, half either neighbour). */
  lastRadius?: number;
  /** Stop this far short of the last point, along the last segment (room for an arrowhead). */
  trimEnd?: number;
}

/** An orthogonal polyline as a path whose bends are quarter arcs. */
export function roundedPolyline(
  points: readonly BendPoint[],
  options: RoundedOptions = {},
): string {
  if (points.length < 2) return "";
  let d = `M${points[0]!.x} ${points[0]!.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!;
    const at = points[i]!;
    const next = points[i + 1]!;
    const inLen = Math.hypot(at.x - prev.x, at.y - prev.y);
    const outLen = Math.hypot(next.x - at.x, next.y - at.y);
    const r =
      i === points.length - 2 && options.lastRadius !== undefined
        ? Math.min(options.lastRadius, inLen / 2, outLen / 2)
        : Math.min(BEND, inLen / 2, outLen / 2);
    if (r <= 0) {
      d += ` L${at.x} ${at.y}`;
      continue;
    }
    const a = {
      x: at.x - ((at.x - prev.x) / inLen) * r,
      y: at.y - ((at.y - prev.y) / inLen) * r,
    };
    const b = {
      x: at.x + ((next.x - at.x) / outLen) * r,
      y: at.y + ((next.y - at.y) / outLen) * r,
    };
    d += ` L${a.x} ${a.y} Q${at.x} ${at.y} ${b.x} ${b.y}`;
  }
  const last = points[points.length - 1]!;
  const trim = options.trimEnd ?? 0;
  if (trim > 0) {
    const prev = points[points.length - 2]!;
    const size = Math.hypot(last.x - prev.x, last.y - prev.y);
    if (size > 0) {
      return `${d} L${last.x - ((last.x - prev.x) / size) * trim} ${last.y - ((last.y - prev.y) / size) * trim}`;
    }
  }
  return `${d} L${last.x} ${last.y}`;
}
