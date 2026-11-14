/**
 * Owner request 2026-10-19: the arithmetic of resizing a column grid by its boundaries, apart
 * from any editor. A grid's `ratio` (2-4 whole numbers 1-12) is first put on the drag scale:
 * multiplied up so its parts total at most 12 (`1:2` -> `4:8`, `1:1:1:1` -> `3:3:3:3`; a ratio
 * already totalling 12 or more stays as written). Dragging the boundary after column `i` moves
 * whole units between columns `i` and `i + 1` only; each stays 1-12, so what is written is
 * always a ratio the grammar accepts. The ratio written is reduced by the parts' greatest common
 * divisor (`4:8` -> `1:2`), and equal parts write no ratio at all, as the toolbar's "Equal" does.
 */

/** The largest total the drag scale multiplies a ratio up to. */
export const RESIZE_SCALE = 12;
/** The smallest and largest part the grammar's `ratio` takes. */
const MIN_PART = 1;
const MAX_PART = 12;

/** The parts of a `ratio` string; equal parts (all 1) for a missing or malformed one. */
export function ratioParts(ratio: string | undefined, count: number): number[] {
  const parts = ratio ? ratio.split(":").map(Number) : [];
  if (
    parts.length === count &&
    parts.every((p) => Number.isInteger(p) && p >= MIN_PART && p <= MAX_PART)
  )
    return parts;
  return Array.from({ length: count }, () => 1);
}

/** The parts on the drag scale: multiplied by the largest whole factor keeping the total <= 12. */
export function scaleParts(parts: readonly number[]): number[] {
  const total = parts.reduce((sum, p) => sum + p, 0);
  const factor = Math.max(1, Math.floor(RESIZE_SCALE / total));
  return parts.map((p) => p * factor);
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** The parts divided by their greatest common divisor (`4:8` -> `1:2`). */
export function reduceParts(parts: readonly number[]): number[] {
  const divisor = parts.reduce((d, p) => gcd(d, p), 0) || 1;
  return parts.map((p) => p / divisor);
}

/** The `ratio` to write for `parts`: reduced, or null when every column is equal. */
export function ratioToWrite(parts: readonly number[]): string | null {
  const reduced = reduceParts(parts);
  return reduced.every((p) => p === 1) ? null : reduced.join(":");
}

/** How far the left column of `boundary` may go on the scale: [least, most] units. */
export function boundaryRange(
  parts: readonly number[],
  boundary: number,
): [number, number] {
  const pair = parts[boundary]! + parts[boundary + 1]!;
  return [
    Math.max(MIN_PART, pair - MAX_PART),
    Math.min(MAX_PART, pair - MIN_PART),
  ];
}

/**
 * The parts after moving the boundary after column `boundary` (0-based) by `delta` units:
 * positive widens the left column and narrows the right one by the same amount; the other
 * columns keep their widths. The move stops where either column would leave 1-12.
 */
export function resizeParts(
  parts: readonly number[],
  boundary: number,
  delta: number,
): number[] {
  if (boundary < 0 || boundary >= parts.length - 1) return [...parts];
  const pair = parts[boundary]! + parts[boundary + 1]!;
  const [least, most] = boundaryRange(parts, boundary);
  const left = Math.min(
    most,
    Math.max(least, parts[boundary]! + Math.round(delta)),
  );
  const next = [...parts];
  next[boundary] = left;
  next[boundary + 1] = pair - left;
  return next;
}

/** The whole units a pointer moved `dx` pixels covers on a track `trackWidth` pixels wide. */
export function unitsOf(dx: number, trackWidth: number, total: number): number {
  if (!(trackWidth > 0) || !(total > 0)) return 0;
  return Math.round(dx / (trackWidth / total));
}

/**
 * Where the boundary after column `boundary` sits, as CSS for `left`: the middle of the gap
 * between the two columns of a grid whose columns are `parts` fractions of the width left
 * after the gaps (`gap` wide each).
 */
export function boundaryOffset(
  parts: readonly number[],
  boundary: number,
  gap: string,
): string {
  const total = parts.reduce((sum, p) => sum + p, 0);
  const before = parts.slice(0, boundary + 1).reduce((sum, p) => sum + p, 0);
  const share = Number((before / total).toFixed(6));
  const gaps = parts.length - 1;
  return `calc((100% - ${gaps} * ${gap}) * ${share} + ${boundary + 0.5} * ${gap})`;
}
