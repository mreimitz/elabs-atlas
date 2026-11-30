/**
 * DG-207-b — the rough-path generator of the hand-drawn comment marks, ported from the owner's
 * marker prototype's reference script (`.local/review/comments/atlas-marker-concept.html`, design
 * update 2026-10-24) rather than rewritten: the same linear congruential generator, jitter,
 * Catmull-Rom curves and stroke shapes, typed. Curves (highlight, underline, bracket, arrow,
 * circle) go through Catmull-Rom; frames are straight segments so their corners stay crisp.
 *
 * Every path is a pure function of its geometry and a seeded random source. The seed is the
 * thread id (`seedOf`), so a mark is identical on every render and after a reload, and is
 * recomputed from the anchor's current geometry on every layout change; nothing is stored as
 * pixels. React-free.
 */

export type Rng = () => number;
type Pt = [number, number];

/** The prototype's generator: a 32-bit linear congruential sequence in [0, 1). */
export function rng(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A thread id as a 32-bit seed (FNV-1a), so each thread draws its own stable wobble. */
export function seedOf(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** The random source of one thread's marks. */
export function threadRng(threadId: string): Rng {
  return rng(seedOf(threadId));
}

export function jitter(points: readonly Pt[], amp: number, r: Rng): Pt[] {
  return points.map(([x, y]) => [x + (r() - 0.5) * amp, y + (r() - 0.5) * amp]);
}

const f = (value: number) => value.toFixed(1);

/** A Catmull-Rom spline through the points, as cubic Béziers. */
export function catmull(pts: readonly Pt[]): string {
  if (pts.length < 2) return "";
  let d = `M${f(pts[0]![0])} ${f(pts[0]![1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}

/** A wobbly line in `n` segments (the pen underline and the leader). */
export function line(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  n: number,
  amp: number,
  r: Rng,
): string {
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * t]);
  }
  return catmull(jitter(pts, amp, r));
}

/** The highlighter stroke across a text line, overshooting both ends by 6 to 8 px. */
export function highlight(
  x1: number,
  x2: number,
  y: number,
  r: Rng,
  amp = 2,
): string {
  const over = 6 + r() * 2;
  return line(x1 - over, y, x2 + over, y + (r() - 0.5) * 2, 5, amp, r);
}

/** The pen underline of a short passage. */
export function underline(
  x1: number,
  x2: number,
  y: number,
  r: Rng,
  amp = 1.5,
): string {
  return line(x1, y, x2, y, 4, amp, r);
}

/** The sketched frame: four straight strokes, the last overshooting the start corner. */
export function rectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  r: Rng,
  amp: number,
): string {
  const pts: Pt[] = [];
  const seg = (a: Pt, b: Pt, n: number) => {
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  };
  const ov = 6 * r() + 2;
  seg([x + ov, y], [x + w, y], 4);
  seg([x + w, y], [x + w, y + h], 3);
  seg([x + w, y + h], [x, y + h], 4);
  seg([x, y + h], [x, y - ov], 3);
  const q = jitter(pts, amp, r);
  // Separate straight-ish strokes so the corners stay crisp (no Catmull-Rom loops).
  let d = "";
  for (let i = 0; i < q.length; i++)
    d += `${i === 0 ? "M" : "L"}${f(q[i]![0])} ${f(q[i]![1])}`;
  return d;
}

/** A loose ellipse that does not quite close, for a small target. */
export function circlePath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  r: Rng,
  amp: number,
): string {
  const pts: Pt[] = [];
  for (let i = 0; i <= 9; i++) {
    const a = -Math.PI * 0.7 + (i / 9) * Math.PI * 2.1;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return catmull(jitter(pts, amp, r));
}

/** A curved pen arrow from (x1, y1) to (x2, y2), bent sideways by `bend`, with an open head. */
export function arrowPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bend: number,
  r: Rng,
  amp: number,
): string {
  const mx = (x1 + x2) / 2 + (y2 - y1) * bend;
  const my = (y1 + y2) / 2 - (x2 - x1) * bend;
  const pts: Pt[] = [
    [x1, y1],
    [(x1 + mx) / 2, (y1 + my) / 2],
    [mx, my],
    [(mx + x2) / 2, (my + y2) / 2],
    [x2, y2],
  ];
  const body = catmull(jitter(pts, amp, r));
  const ang = Math.atan2(y2 - my, x2 - mx);
  const L = 13;
  const h1: Pt = [x2 - Math.cos(ang - 0.5) * L, y2 - Math.sin(ang - 0.5) * L];
  const h2: Pt = [x2 - Math.cos(ang + 0.5) * L, y2 - Math.sin(ang + 0.5) * L];
  return `${body} M${f(h1[0])} ${f(h1[1])} L${f(x2)} ${f(y2)} L${f(h2[0])} ${f(h2[1])}`;
}

/** A bracket under (or beside) a block, its ends turned up by 10 px. */
export function bracketPath(
  x1: number,
  x2: number,
  y: number,
  r: Rng,
  amp: number,
): string {
  const pts: Pt[] = [
    [x1, y - 10],
    [x1, y],
    [(x1 + x2) / 2, y + 2],
    [x2, y],
    [x2, y - 10],
  ];
  return catmull(jitter(pts, amp, r));
}

/** A strike-through line. */
export function strike(
  x1: number,
  x2: number,
  y: number,
  r: Rng,
  amp: number,
): string {
  return line(x1, y, x2, y, 5, amp, r);
}
