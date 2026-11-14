/**
 * How far two route segments run along each other: one helper for every family's geometry check
 * and repair (the ERD family's `route-overlap` issue and run separation, the process family's
 * `edge-overlap` issue). Pure and React-free.
 */

/** How far two segments run along each other (0 unless collinear within half a px). */
export function collinearOverlap(
  a1: { x: number; y: number },
  a2: { x: number; y: number },
  b1: { x: number; y: number },
  b2: { x: number; y: number },
): number {
  const dx = a2.x - a1.x;
  const dy = a2.y - a1.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return 0;
  const off = (p: { x: number; y: number }) =>
    Math.abs(dx * (p.y - a1.y) - dy * (p.x - a1.x)) / len;
  if (off(b1) > 0.5 || off(b2) > 0.5) return 0;
  const along = (p: { x: number; y: number }) =>
    ((p.x - a1.x) * dx + (p.y - a1.y) * dy) / len;
  const lo = Math.max(0, Math.min(along(b1), along(b2)));
  const hi = Math.min(len, Math.max(along(b1), along(b2)));
  return Math.max(0, hi - lo);
}
