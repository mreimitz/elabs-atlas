/**
 * DG-94 P2 — pass 3 of the `swimlane-layered` family: an orthogonal router over FIXED geometry.
 * Pure, React-free and deterministic.
 *
 * Why not ELK: elkjs 0.12 cannot honour fixed positions. Its layered algorithm in interactive
 * mode (`interactiveLayout`, `INTERACTIVE` layering, crossing minimisation and node placement)
 * re-computes the layer coordinates (a node given at (400, 0) came back at (412, 12), one at
 * (0, 200) at (12, 72)), so the lane bands of pass 2 would not survive; the `fixed` algorithm
 * keeps positions but draws a plain Z between the two ends straight through any shape in between.
 * This router keeps every shape where pass 2 put it and never crosses one.
 *
 * Method: an orthogonal visibility grid. The caller supplies candidate lines (layer centres,
 * routing channels between layers, lane gutters, shape centres and escape lines just outside
 * each shape) and obstacles (shapes inflated by `CLEAR`, texts beside shapes, branch labels, band
 * headers). One `OrthogonalRouter` serves every edge of a layout: per-line obstacle intervals are
 * built once, and routes already drawn are indexed per line, so a move checks only what lies on
 * its own line. A search is A* over (grid point, heading) with the Manhattan distance to the
 * nearest end as its estimate; a move costs its length (times the line's weight: `TIGHT_LINE`
 * next to a shape, `NEAR_RULE` next to a band rule) plus `BEND_COST` per bend, `CROSS_COST` per
 * route already drawn that it crosses and `OVERLAP` per pixel run along one (routes of the same
 * fork or merge excepted). A forward edge may not move against the flow at all (`flow`); only a
 * `soft` search, for a step dragged by hand, pays `AGAINST_FLOW` instead. A search may offer
 * several start and end ports (a back edge's free sides, an annotation's sides) and keeps the
 * cheapest pair. It first looks inside a window around its ends, then wider, and gives up after
 * `budget` expansions (default `WORK_BUDGET`): a deterministic work budget, never a clock.
 * `nudgeRoutes` then spreads overlapping segments of different edges on a channel or gutter line
 * onto parallel tracks; segments that end in the same target side (a merge) or leave the same
 * source side (a fork) share a track.
 */
import type {
  ProcPoint,
  ProcRect,
  ProcSide,
} from "../../spec/flow-spec/process-layout";
import { PROC_METRICS, segmentHitsRect } from "./swimlane-layered-model";

export { segmentHitsRect };

const K = PROC_METRICS;

/**
 * A candidate line: its coordinate and its cost factor per pixel (1 unless given). A weight below
 * 1 counts as 1: the search's distance estimate assumes no move costs less than its length, so it
 * stays exact and may drop closed states unseen.
 */
export interface GridLine {
  at: number;
  weight?: number;
}

export interface RouteGrid {
  /** Vertical candidate lines (x = at). */
  xs: readonly GridLine[];
  /** Horizontal candidate lines (y = at). */
  ys: readonly GridLine[];
  /** Rects no route may enter (shapes already inflated by `CLEAR`, texts, labels, headers). */
  obstacles: readonly ProcRect[];
  /** The drawing: no route leaves it. */
  bounds: ProcRect;
}

/** One end a search may use: a port on a shape side, left or entered straight for `escape` px. */
export interface RouteEnd {
  port: ProcPoint;
  side: ProcSide;
  escape: number;
  /**
   * A shorter escape: a start falls back on it when `escape` is blocked; an end falls back on it
   * when `escape` is blocked, and otherwise offers it as a second end at `SHORT_END_COST` more.
   */
  minEscape?: number;
  /** Extra cost for choosing this end (a less preferred side). */
  bias?: number;
}

/** An end's escape grid node in a search, with the end it belongs to (`index` in `ends`). */
interface EndNode {
  i: number;
  j: number;
  escape: number;
  side: ProcSide;
  bias: number;
  index: number;
  /** The shorter escape offered beside the full one (see `route`). */
  short?: boolean;
}

/** A segment of a route already drawn, with its edge's ends. */
export interface RoutedSegment {
  a: ProcPoint;
  b: ProcPoint;
  source: string;
  target: string;
}

export interface RouteSearch {
  starts: readonly RouteEnd[];
  ends: readonly RouteEnd[];
  /** A forward edge's flow axis: it never moves against it (`soft`: it may, at a cost). */
  flow?: "x" | "y";
  soft?: boolean;
  /** The edge's ends: drawn routes sharing one of them (a fork or a merge) cost nothing. */
  source?: string;
  target?: string;
  /**
   * The most grid states this search may expand (default `WORK_BUDGET`), over every attempt of
   * one `route` call (the windows and the penalised and geometry-only attempts in `attempts`).
   */
  budget?: number;
  /**
   * The layout's flow axis: the search window is limited along it only, and always spans the
   * whole drawing across it, so the gutters at the lane edges are always inside.
   */
  along?: "x" | "y";
}

export interface RouteResult {
  points: ProcPoint[];
  /**
   * What the route costs from its start's escape point to its end's: lengths times line weights,
   * bends, the chosen ends' `bias`, and, when the penalised attempt found it, the crossings and
   * runs along drawn routes it pays for. Never the search's synthetic `SHORT_END_COST`: a route
   * by an end's shorter escape reports what it costs, so costs of different routes compare (and
   * add up, as a corridor's two halves do).
   */
  cost: number;
  /** Which of `starts` and `ends` the route uses. */
  start: number;
  end: number;
  /** The escapes the route uses at its start and its end (a fallback `minEscape` where it took one). */
  startEscape: number;
  endEscape: number;
  /** Grid states expanded, over every attempt (the work the budget counts). */
  expansions: number;
}

const NORMAL: Record<ProcSide, { x: number; y: number }> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/** Headings: 0 +x, 1 −x, 2 +y, 3 −y. */
const headingOf = (dx: number, dy: number) =>
  dx > 0 ? 0 : dx < 0 ? 1 : dy > 0 ? 2 : 3;
const sideHeading = (side: ProcSide) => {
  const n = NORMAL[side]!;
  return headingOf(n.x, n.y);
};
const OPPOSITE = [1, 0, 3, 2];
const half = (v: number) => Math.round(v * 2) / 2;

/** The point `escape` px out of `port` along its side's normal. */
export function escapePoint(
  port: ProcPoint,
  side: ProcSide,
  escape: number,
): ProcPoint {
  const n = NORMAL[side]!;
  return { x: port.x + n.x * escape, y: port.y + n.y * escape };
}

/**
 * Sorted unique line coordinates (to 0.5 px) inside `[lo, hi]`, each weight at least 1 (see
 * `GridLine`). Where lines coincide the lighter weight wins: a channel or centre line that happens
 * to lie on a shape's escape line stays a plain line (weights for nearness to a band rule depend
 * on the coordinate, so coinciding lines share them anyway).
 */
function lines(list: readonly GridLine[], lo: number, hi: number) {
  const byAt = new Map<number, number>();
  for (const line of list) {
    const at = half(line.at);
    if (at < lo || at > hi) continue;
    byAt.set(
      at,
      Math.min(byAt.get(at) ?? Infinity, Math.max(1, line.weight ?? 1)),
    );
  }
  const sorted = [...byAt.entries()].sort((a, b) => a[0] - b[0]);
  return {
    at: sorted.map(([at]) => at),
    weight: Float64Array.from(sorted.map(([, w]) => w)),
  };
}

/** The largest index k with `values[k] <= v`, or -1. */
function floorIndex(values: readonly number[], v: number): number {
  let lo = 0;
  let hi = values.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid]! <= v) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/**
 * A binary heap of [priority, tie, seq, state]: lowest priority first, then lowest tie (the
 * search passes −cost, so among equal estimates the deepest state goes first and a plateau of
 * equal routes is not explored breadth-first), then insertion order (deterministic). Parallel
 * arrays and plain sift loops: no allocation per push or pop.
 */
class Heap {
  private pri: number[] = [];
  private tie: number[] = [];
  private seq: number[] = [];
  private st: number[] = [];
  private n = 0;
  private counter = 0;
  get size() {
    return this.n;
  }
  clear() {
    this.n = 0;
    this.counter = 0;
  }
  /** Whether entry (p, t, q) goes before the entry at index `j`. */
  private before(p: number, t: number, q: number, j: number) {
    const pj = this.pri[j]!;
    if (p !== pj) return p < pj;
    const tj = this.tie[j]!;
    if (t !== tj) return t < tj;
    return q < this.seq[j]!;
  }
  private put(i: number, p: number, t: number, q: number, s: number) {
    this.pri[i] = p;
    this.tie[i] = t;
    this.seq[i] = q;
    this.st[i] = s;
  }
  push(priority: number, tie: number, state: number) {
    const seq = this.counter++;
    let i = this.n++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.before(priority, tie, seq, parent)) break;
      this.put(
        i,
        this.pri[parent]!,
        this.tie[parent]!,
        this.seq[parent]!,
        this.st[parent]!,
      );
      i = parent;
    }
    this.put(i, priority, tie, seq, state);
  }
  /** The first entry's [priority, state]; the heap must not be empty. */
  pop(): [number, number] {
    const top: [number, number] = [this.pri[0]!, this.st[0]!];
    const n = --this.n;
    if (n > 0) {
      const p = this.pri[n]!;
      const t = this.tie[n]!;
      const q = this.seq[n]!;
      const s = this.st[n]!;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c =
          r < n && this.before(this.pri[r]!, this.tie[r]!, this.seq[r]!, l)
            ? r
            : l;
        // Stop once the moved entry goes before its smaller child.
        if (!this.before(this.pri[c]!, this.tie[c]!, this.seq[c]!, n)) break;
        this.put(i, this.pri[c]!, this.tie[c]!, this.seq[c]!, this.st[c]!);
        i = c;
      }
      this.put(i, p, t, q, s);
    }
    return top;
  }
}

/** Drops repeated and collinear middle points. */
export function simplify(points: readonly ProcPoint[]): ProcPoint[] {
  const out: ProcPoint[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && last.x === p.x && last.y === p.y) continue;
    out.push({ x: p.x, y: p.y });
    while (out.length >= 3) {
      const [a, b, c] = out.slice(-3) as [ProcPoint, ProcPoint, ProcPoint];
      const collinear =
        (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y);
      if (!collinear) break;
      out.splice(out.length - 2, 1);
    }
  }
  return out;
}

/**
 * A deterministic orthogonal route that ignores obstacles: out of the start port, a Z through the
 * midpoint, into the end port. The fallback when a search finds nothing within its budget; the
 * geometry check reports whatever it crosses.
 */
export function elbowRoute(start: RouteEnd, end: RouteEnd): ProcPoint[] {
  const a = escapePoint(start.port, start.side, start.escape);
  const b = escapePoint(end.port, end.side, end.escape);
  const vertical = NORMAL[start.side]!.y !== 0;
  const middle = vertical
    ? [
        { x: a.x, y: (a.y + b.y) / 2 },
        { x: b.x, y: (a.y + b.y) / 2 },
      ]
    : [
        { x: (a.x + b.x) / 2, y: a.y },
        { x: (a.x + b.x) / 2, y: b.y },
      ];
  return simplify([start.port, a, ...middle, b, end.port]);
}

/** A search window in grid indices; `whole`: it covers the grid. */
interface Window {
  ia: number;
  ib: number;
  ja: number;
  jb: number;
  whole: boolean;
}

interface Drawn {
  at: number;
  lo: number;
  hi: number;
  source: string;
  target: string;
}

/**
 * Tuning one caller passes (the router is shared: the ERD family uses it with the defaults).
 * - `penaltyBudget` (default `PENALTY_BUDGET`): what each search's penalised attempt may spend;
 *   the process family's counting round passes less.
 * - `greed` (default 1, an exact search): the penalised attempt's estimate weight once routes
 *   are drawn; the process family passes `PENALTY_GREED`.
 */
export interface RouterOptions {
  penaltyBudget?: number;
  greed?: number;
}

/** The router of one layout: fixed lines and obstacles, a growing set of drawn routes. */
export class OrthogonalRouter {
  private xs: number[];
  private ys: number[];
  private xw: Float64Array;
  private yw: Float64Array;
  private xi = new Map<number, number>();
  private yi = new Map<number, number>();
  /** Per line: obstacle intervals across it, flattened [lo, hi, id, lo, hi, id, …]. */
  private hObs: number[][];
  private vObs: number[][];
  /** Obstacle id → disabled (an unused label spot freed after its edge chose a side). */
  private disabled: Uint8Array;
  /** Per line: drawn segments off the grid that run within one track of it. */
  private hOff: Drawn[][];
  private vOff: Drawn[][];
  /** Drawn segments exactly on a line, and bucketed by the line at or below them. */
  private hLine: Drawn[][];
  private vLine: Drawn[][];
  private hBucket: Drawn[][];
  /** Whether any route was committed (only then can the penalised costs apply). */
  private drawn = false;
  private vBucket: Drawn[][];
  /** Per line: the other lines closer than one track (a route there runs alongside). */
  private hNear: number[][];
  private vNear: number[][];
  private obstacles: readonly ProcRect[];
  private best = new Float64Array(0);
  private prev = new Int32Array(0);
  private seen = new Uint32Array(0);
  private done = new Uint32Array(0);
  private generation = 0;
  private heap = new Heap();
  /** The share of a search's budget its penalised attempt may spend (`PENALTY_BUDGET`). */
  private penaltyBudget: number;
  /** The penalised attempt's estimate weight once routes are drawn (1: an exact search). */
  private greed: number;

  /** `options`: see `RouterOptions`. */
  constructor(grid: RouteGrid, options: RouterOptions = {}) {
    this.penaltyBudget = options.penaltyBudget ?? K.PENALTY_BUDGET;
    this.greed = options.greed ?? 1;
    const b = grid.bounds;
    const x = lines(grid.xs, b.x, b.x + b.width);
    const y = lines(grid.ys, b.y, b.y + b.height);
    this.xs = x.at;
    this.ys = y.at;
    this.xw = x.weight;
    this.yw = y.weight;
    this.xs.forEach((v, i) => this.xi.set(v, i));
    this.ys.forEach((v, j) => this.yi.set(v, j));
    this.obstacles = grid.obstacles;
    this.hObs = this.ys.map((at) => {
      const out: number[] = [];
      grid.obstacles.forEach((r, id) => {
        if (at > r.y && at < r.y + r.height) out.push(r.x, r.x + r.width, id);
      });
      return out;
    });
    this.vObs = this.xs.map((at) => {
      const out: number[] = [];
      grid.obstacles.forEach((r, id) => {
        if (at > r.x && at < r.x + r.width) out.push(r.y, r.y + r.height, id);
      });
      return out;
    });
    this.disabled = new Uint8Array(grid.obstacles.length);
    this.hOff = this.ys.map(() => []);
    this.vOff = this.xs.map(() => []);
    this.hLine = this.ys.map(() => []);
    this.vLine = this.xs.map(() => []);
    this.hBucket = this.ys.map(() => []);
    this.vBucket = this.xs.map(() => []);
    const near = (coords: number[]) =>
      coords.map((at, i) => {
        const out: number[] = [];
        for (let k = i - 1; k >= 0 && at - coords[k]! < K.TRACK; k--)
          out.push(k);
        for (let k = i + 1; k < coords.length && coords[k]! - at < K.TRACK; k++)
          out.push(k);
        return out;
      });
    this.hNear = near(this.ys);
    this.vNear = near(this.xs);
  }

  /** Free an obstacle (by its index in the grid's list): routes may pass it from now on. */
  disableObstacle(id: number): void {
    if (id >= 0 && id < this.disabled.length) this.disabled[id] = 1;
  }

  /** Whether an obstacle (by its index in the grid's list) was freed with `disableObstacle`. */
  isDisabled(id: number): boolean {
    return this.disabled[id] === 1;
  }

  /**
   * The cost of running from lo to hi on line `i` next to drawn routes (not of this fork or
   * merge): `NEAR_PARALLEL` per px on a line closer than a track or beside an off-grid segment
   * (nothing can spread those, and they read as one line), and with `same`, `OVERLAP` per px on
   * the same line (nudging later spreads such segments a track apart). A search charges the
   * near-parallel part in every attempt and the same-line part only in its penalised attempt,
   * like crossings (see `search`).
   */
  private alongside(
    horizontal: boolean,
    i: number,
    lo: number,
    hi: number,
    others: (seg: Drawn) => boolean,
    same = true,
  ): number {
    const lines = horizontal ? this.hLine : this.vLine;
    const near = horizontal ? this.hNear : this.vNear;
    let cost = 0;
    const list = near[i]!;
    const off = (horizontal ? this.hOff : this.vOff)[i]!;
    for (let n = -2; n < list.length; n++) {
      if (n === -1 && !same) continue;
      const segs = n === -2 ? off : lines[n < 0 ? i : list[n]!]!;
      const rate = n === -1 ? K.OVERLAP : K.NEAR_PARALLEL;
      for (let q = 0; q < segs.length; q++) {
        const seg = segs[q]!;
        if (seg.lo >= hi || seg.hi <= lo || !others(seg)) continue;
        cost += (Math.min(hi, seg.hi) - Math.max(lo, seg.lo)) * rate;
      }
    }
    return cost;
  }

  /**
   * A corridor for a long edge: the candidate line across the flow axis `axis` (a vertical line
   * when the flow runs along y) that is free of obstacles from `from` to `to`, cheapest by its
   * distance to the `prefer` positions, its weight and the drawn routes it would run along. The
   * long middle of the edge then runs straight down it, and only its two short ends are searched
   * (ELK's long-edge dummies play the same part in a layered drawing).
   */
  corridor(
    axis: "x" | "y",
    from: number,
    to: number,
    prefer: readonly number[],
  ): number | undefined {
    const along = axis === "y";
    const coords = along ? this.xs : this.ys;
    const weights = along ? this.xw : this.yw;
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    let best: number | undefined;
    let bestCost = Infinity;
    for (let i = 0; i < coords.length; i++) {
      if (this.moveBlocked(!along, i, lo, hi)) continue;
      let cost = (weights[i]! - 1) * (hi - lo);
      // Distance to each end's escape, plus a bend where the corridor is not in line with it.
      for (const p of prefer) {
        const off = Math.abs(coords[i]! - p);
        cost += off + (off > 0.5 ? K.BEND_COST : 0);
      }
      cost += this.alongside(!along, i, lo, hi, () => true);
      // Drawn routes the corridor would cross, on the lines across its span.
      const across = along ? this.ys : this.xs;
      const acrossDrawn = along ? this.hLine : this.vLine;
      const at = coords[i]!;
      for (
        let j = Math.max(0, floorIndex(across, lo));
        j < across.length;
        j++
      ) {
        const line = across[j]!;
        if (line >= hi) break;
        if (line <= lo) continue;
        for (const seg of acrossDrawn[j]!)
          if (at > seg.lo && at < seg.hi) cost += K.CROSS_COST;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = coords[i]!;
      }
    }
    return best;
  }

  /**
   * How many drawn routes `points` would cross properly (interior points of both segments);
   * routes of the same fork or merge (same source or same target) do not count.
   */
  crossings(
    points: readonly ProcPoint[],
    source: string,
    target: string,
  ): number {
    let count = 0;
    for (let k = 0; k + 1 < points.length; k++) {
      const a = points[k]!;
      const c = points[k + 1]!;
      const h = a.y === c.y;
      const lo = h ? Math.min(a.x, c.x) : Math.min(a.y, c.y);
      const hi = h ? Math.max(a.x, c.x) : Math.max(a.y, c.y);
      const at = h ? a.y : a.x;
      for (const list of h ? this.vBucket : this.hBucket)
        for (const seg of list)
          if (
            seg.source !== source &&
            seg.target !== target &&
            seg.at > lo &&
            seg.at < hi &&
            at > seg.lo &&
            at < seg.hi
          )
            count += 1;
    }
    return count;
  }

  /** Record a drawn route, so later searches pay for crossing or running along it. */
  commit(points: readonly ProcPoint[], source: string, target: string): void {
    if (points.length > 1) this.drawn = true;
    for (let k = 0; k + 1 < points.length; k++) {
      const a = points[k]!;
      const c = points[k + 1]!;
      if (a.y === c.y && a.x !== c.x) {
        const seg = {
          at: a.y,
          lo: Math.min(a.x, c.x),
          hi: Math.max(a.x, c.x),
          source,
          target,
        };
        const j = this.yi.get(half(a.y));
        if (j !== undefined) this.hLine[j]!.push(seg);
        else this.offGrid(this.ys, this.hOff, seg);
        const bucket = floorIndex(this.ys, a.y);
        if (bucket >= 0) this.hBucket[bucket]!.push(seg);
      } else if (a.x === c.x && a.y !== c.y) {
        const seg = {
          at: a.x,
          lo: Math.min(a.y, c.y),
          hi: Math.max(a.y, c.y),
          source,
          target,
        };
        const i = this.xi.get(half(a.x));
        if (i !== undefined) this.vLine[i]!.push(seg);
        else this.offGrid(this.xs, this.vOff, seg);
        const bucket = floorIndex(this.xs, a.x);
        if (bucket >= 0) this.vBucket[bucket]!.push(seg);
      }
    }
  }

  /** A segment off the grid (a self loop, a fallback): charged on the lines within a track. */
  private offGrid(coords: number[], lists: Drawn[][], seg: Drawn) {
    const k0 = Math.max(0, floorIndex(coords, seg.at - K.TRACK));
    for (let k = k0; k < coords.length && coords[k]! < seg.at + K.TRACK; k++)
      if (Math.abs(coords[k]! - seg.at) < K.TRACK) lists[k]!.push(seg);
  }

  /** Whether the open segment from a to c touches an obstacle (for stubs off the grid). */
  private segmentBlocked(a: ProcPoint, c: ProcPoint, port: ProcPoint) {
    for (let id = 0; id < this.obstacles.length; id++) {
      if (this.disabled[id]) continue;
      const r = this.obstacles[id]!;
      const holdsPort =
        port.x >= r.x &&
        port.x <= r.x + r.width &&
        port.y >= r.y &&
        port.y <= r.y + r.height;
      if (!holdsPort && segmentHitsRect(a, c, r)) return true;
    }
    return false;
  }

  /**
   * Whether a move from `lo` to `hi` along line `line` (a horizontal line when `h`, else a
   * vertical one) passes through an obstacle that is not freed.
   */
  private moveBlocked(h: boolean, line: number, lo: number, hi: number) {
    const obs = h ? this.hObs[line]! : this.vObs[line]!;
    for (let q = 0; q < obs.length; q += 3)
      if (obs[q + 1]! > lo && obs[q]! < hi && !this.disabled[obs[q + 2]!])
        return true;
    return false;
  }

  private pointBlocked(i: number, j: number) {
    const x = this.xs[i]!;
    const list = this.hObs[j]!;
    for (let k = 0; k < list.length; k += 3)
      if (x > list[k]! && x < list[k + 1]! && !this.disabled[list[k + 2]!])
        return true;
    return false;
  }

  /**
   * The grid point `escape` px out of an end's port, or undefined when it is off the grid, inside
   * an obstacle, or its stub from the port touches one. `stubClear`: a longer stub out of the same
   * port is known to be clear, so this one (a part of it) is too and is not scanned again.
   */
  private escapeAt(end: RouteEnd, escape: number, stubClear = false) {
    const p = escapePoint(end.port, end.side, escape);
    const i = this.xi.get(half(p.x));
    const j = this.yi.get(half(p.y));
    if (i === undefined || j === undefined) return undefined;
    if (this.pointBlocked(i, j)) return undefined;
    if (!stubClear && this.segmentBlocked(end.port, p, end.port))
      return undefined;
    return { i, j, escape };
  }

  /** An end's escape grid point: its escape, else its fallback `minEscape`; or undefined. */
  private escapeNode(end: RouteEnd) {
    return (
      this.escapeAt(end, end.escape) ??
      (end.minEscape !== undefined
        ? this.escapeAt(end, end.minEscape)
        : undefined)
    );
  }

  route(search: RouteSearch): RouteResult | null {
    const budget = search.budget ?? K.WORK_BUDGET;
    const starts = search.starts.map((st) => this.escapeNode(st));
    // Every end's escape node; an end whose shorter escape (`minEscape`) is a different grid node
    // offers it too, as a second end at SHORT_END_COST more: the search takes it only where the
    // full escape cannot be reached (an arrival there would fold back into a shorter final
    // segment) or costs that much more to reach.
    const ends: EndNode[] = [];
    search.ends.forEach((e, index) => {
      const node = this.escapeNode(e);
      if (!node) return;
      const bias = e.bias ?? 0;
      ends.push({ ...node, side: e.side, bias, index });
      if (e.minEscape === undefined || e.minEscape >= node.escape) return;
      // The full escape's stub is clear, and the shorter one lies on it.
      const short = this.escapeAt(e, e.minEscape, true);
      if (short && (short.i !== node.i || short.j !== node.j))
        ends.push({
          ...short,
          side: e.side,
          bias: bias + K.SHORT_END_COST,
          index,
          short: true,
        });
    });
    const found = this.attempts(search, starts, ends, budget);
    return found.result ? { ...found.result, expansions: found.used } : null;
  }

  /**
   * The search attempts of one `route` call over fixed escape nodes: windowed, penalised first
   * (see `route`).
   */
  private attempts(
    search: RouteSearch,
    starts: ({ i: number; j: number; escape: number } | undefined)[],
    ends: EndNode[],
    budget: number,
  ): {
    result: Omit<RouteResult, "expansions"> | null;
    used: number;
  } {
    if (!starts.some(Boolean) || !ends.length) return { result: null, used: 0 };
    let used = 0;
    // First with the costs of crossing and running along drawn routes, in a near window and a
    // small share of the budget (those costs make the estimate loose, so a long edge would
    // explore wide plateaus; that attempt is also greedy, see `search`); then on geometry
    // alone, which the estimate guides closely.
    const attempts: [number, boolean, number][] = [
      [200, true, Math.min(budget, this.penaltyBudget)],
      [200, false, budget],
      [800, false, budget],
      [Infinity, false, budget],
    ];
    // One rule skips repeated work: a search identical to one that finished (the same window,
    // the same costs) would end the same way, and no search in a window where one found no end
    // at all can reach one (penalties change costs, never reachability). Windows are compared by
    // their grid bounds, so a wider margin that adds no line is the same window, and a window
    // that covers the grid ends the attempts once it is exhausted. The penalised costs are the
    // geometry costs while nothing is drawn.
    const finished = new Set<string>();
    const dead = new Set<string>();
    // The route by a shorter end escape to fall back on: a finished search's over one that ran
    // out of budget, else the latest.
    let short: Omit<RouteResult, "expansions"> | null = null;
    let shortFinished = false;
    for (const [margin, penalties, cap] of attempts) {
      const win = this.window(search, starts, ends, margin);
      const bounds = `${win.ia},${win.ib},${win.ja},${win.jb}`;
      const priced = penalties && this.drawn;
      const key = `${bounds}:${priced}`;
      if (dead.has(bounds) || finished.has(key)) continue;
      const left = Math.min(cap, budget) - used;
      if (left <= 0) continue;
      const found = this.search(search, starts, ends, win, left, penalties);
      used += found.pops;
      if (found.finished) finished.add(key);
      if (found.result && !found.short) return { result: found.result, used };
      if (found.result) {
        // A route by a shorter end escape stands once a finished search over the whole grid
        // preferred it on geometry: the full escape is out of reach or costs SHORT_END_COST
        // more. From a narrower window, with penalties (which may be what priced the full escape
        // out) or out of budget, the next attempt looks again; the route stays the answer should
        // the budget run out first.
        if (found.finished && win.whole && !priced)
          return { result: found.result, used };
        if (found.finished || !shortFinished) {
          short = found.result;
          shortFinished = found.finished;
        }
      } else if (found.exhausted) dead.add(bounds);
      if (used >= budget) break;
    }
    return { result: short, used };
  }

  /** The search window: the ends' bounding box grown by `margin` (across the flow: the grid). */
  private window(
    search: RouteSearch,
    starts: ({ i: number; j: number; escape: number } | undefined)[],
    ends: EndNode[],
    margin: number,
  ): Window {
    const xs = this.xs;
    const ys = this.ys;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const n of [...starts, ...ends]) {
      if (!n) continue;
      x0 = Math.min(x0, xs[n.i]!);
      x1 = Math.max(x1, xs[n.i]!);
      y0 = Math.min(y0, ys[n.j]!);
      y1 = Math.max(y1, ys[n.j]!);
    }
    const xMargin = search.along === "y" ? Infinity : margin;
    const yMargin = search.along === "x" ? Infinity : margin;
    const ia = Math.max(0, floorIndex(xs, x0 - xMargin));
    const ib = Math.min(
      xs.length - 1,
      Math.max(ia, floorIndex(xs, x1 + xMargin) + 1),
    );
    const ja = Math.max(0, floorIndex(ys, y0 - yMargin));
    const jb = Math.min(
      ys.length - 1,
      Math.max(ja, floorIndex(ys, y1 + yMargin) + 1),
    );
    const whole =
      ia === 0 && ja === 0 && ib === xs.length - 1 && jb === ys.length - 1;
    return { ia, ib, ja, jb, whole };
  }

  private search(
    search: RouteSearch,
    starts: ({ i: number; j: number; escape: number } | undefined)[],
    ends: EndNode[],
    win: Window,
    budget: number,
    penalties: boolean,
  ): {
    /**
     * The cheapest route the search found. Out of budget: the cheapest by a full end escape
     * found so far, else the cheapest by a shorter one.
     */
    result: Omit<RouteResult, "expansions"> | null;
    /** `result` arrives by an end's shorter escape. */
    short: boolean;
    pops: number;
    /** The search ran to its end (did not run out of budget). */
    finished: boolean;
    /** It ran to its end without reaching any end. */
    exhausted: boolean;
  } {
    const xs = this.xs;
    const ys = this.ys;
    const { ia, ib, ja, jb } = win;
    const wx = ib - ia + 1;
    const wy = jb - ja + 1;
    const size = wx * wy * 4;
    if (this.best.length < size) {
      this.best = new Float64Array(size);
      this.prev = new Int32Array(size);
      this.seen = new Uint32Array(size);
      this.done = new Uint32Array(size);
      this.generation = 0;
    }
    this.generation += 1;
    if (this.generation === 0xffffffff) {
      this.seen.fill(0);
      this.done.fill(0);
      this.generation = 1;
    }
    const gen = this.generation;
    const { best, prev, seen, done } = this;
    const heap = this.heap;
    heap.clear();
    const state = (i: number, j: number, d: number) =>
      ((j - ja) * wx + (i - ia)) * 4 + d;
    const inside = (i: number, j: number) =>
      i >= ia && i <= ib && j >= ja && j <= jb;
    const endAt = new Map<
      number,
      {
        index: number;
        arrive: number;
        bias: number;
        short: boolean;
        escape: number;
      }[]
    >();
    const endPoints: { x: number; y: number }[] = [];
    for (const n of ends) {
      if (!inside(n.i, n.j)) continue;
      const key = n.j * xs.length + n.i;
      const list = endAt.get(key) ?? [];
      list.push({
        index: n.index,
        arrive: OPPOSITE[sideHeading(n.side)]!,
        bias: n.bias,
        short: !!n.short,
        escape: n.escape,
      });
      endAt.set(key, list);
      endPoints.push({ x: xs[n.i]!, y: ys[n.j]! });
    }
    if (!endPoints.length)
      return {
        result: null,
        short: false,
        pops: 0,
        finished: true,
        exhausted: true,
      };
    /** Distance to the nearest end plus the bends that are certainly still needed (≥ 0, ≤ true). */
    const estimate = (i: number, j: number, d: number) => {
      let h = Infinity;
      const x = xs[i]!;
      const y = ys[j]!;
      for (const p of endPoints) {
        const dx = p.x - x;
        const dy = p.y - y;
        const toward =
          dx === 0
            ? (dy > 0 && d === 2) || (dy < 0 && d === 3) || dy === 0
            : dy === 0
              ? (dx > 0 && d === 0) || (dx < 0 && d === 1)
              : false;
        h = Math.min(
          h,
          Math.abs(dx) + Math.abs(dy) + (toward ? 0 : K.BEND_COST),
        );
      }
      return h;
    };
    // With `greed` above 1 (the process family passes PENALTY_GREED) the penalised attempt
    // weighs the estimate (weighted A*) once routes are drawn: its costs are not in the estimate,
    // so a plain search would widen across every cheaper-looking state; the weight finds a route
    // within that factor of the cheapest with far less work. With nothing drawn its costs are
    // geometry alone and the search stays exact.
    const greed = penalties && this.drawn ? this.greed : 1;
    const startOf = new Map<number, number>();
    starts.forEach((n, index) => {
      if (!n || !inside(n.i, n.j)) return;
      const d = sideHeading(search.starts[index]!.side);
      const st = state(n.i, n.j, d);
      const g = search.starts[index]!.bias ?? 0;
      if (seen[st] === gen && best[st]! <= g) return;
      seen[st] = gen;
      best[st] = g;
      prev[st] = -1;
      startOf.set(st, index);
      heap.push(g + greed * estimate(n.i, n.j, d), -g, st);
    });
    const against = search.flow === "y" ? 3 : search.flow === "x" ? 1 : -1;
    const others = (seg: Drawn) =>
      seg.source !== search.source && seg.target !== search.target;
    // The cheapest arrival by a full end escape and by a shorter one (`SHORT_END_COST` in its
    // total), kept apart: out of budget the full one is the answer even when it costs more.
    type Found = { state: number; total: number; end: number; escape: number };
    let full: Found | undefined;
    let shortest: Found | undefined;
    let foundCost = Infinity;
    let finished = true;
    let pops = 0;
    while (heap.size) {
      const [priority, st] = heap.pop();
      if (done[st] === gen) continue;
      done[st] = gen;
      if (priority >= foundCost) break;
      // Out of budget: keep the best route found so far, if any. Only expanded states count.
      if (pops >= budget) {
        finished = false;
        break;
      }
      pops++;
      const cost = best[st]!;
      const d = st % 4;
      const cell = (st - d) / 4;
      const i = (cell % wx) + ia;
      const j = Math.floor(cell / wx) + ja;
      const arrivals = endAt.get(j * xs.length + i);
      if (arrivals)
        for (const a of arrivals) {
          // Arriving while moving away from the port would fold into a final segment shorter
          // than the escape: not an arrival.
          if (d === OPPOSITE[a.arrive]) continue;
          const total = cost + a.bias + (d === a.arrive ? 0 : K.BEND_COST);
          const kept = a.short ? shortest : full;
          if (!kept || total < kept.total) {
            const found = { state: st, total, end: a.index, escape: a.escape };
            if (a.short) shortest = found;
            else full = found;
            foundCost = Math.min(foundCost, total);
          }
        }
      for (let nd = 0; nd < 4; nd++) {
        if (nd === OPPOSITE[d]) continue;
        if (nd === against && !search.soft) continue;
        const h = nd < 2;
        const ni = i + (nd === 0 ? 1 : nd === 1 ? -1 : 0);
        const nj = j + (nd === 2 ? 1 : nd === 3 ? -1 : 0);
        if (!inside(ni, nj)) continue;
        const ns = state(ni, nj, nd);
        // A closed state is final: an exact search (its estimate is consistent: every line
        // weighs at least 1) never reaches one more cheaply, and a greedy one (estimate weighted)
        // must not rewire one, which would leave the route's points and its reported cost apart.
        // Dropped before the obstacle scan and the move's cost.
        if (done[ns] === gen) continue;
        // The move along one line, from the lower index k to k + 1.
        const k = h ? Math.min(i, ni) : Math.min(j, nj);
        const lo = h ? xs[k]! : ys[k]!;
        const hi = h ? xs[k + 1]! : ys[k + 1]!;
        const line = h ? j : i;
        if (this.moveBlocked(h, line, lo, hi)) continue;
        const length = hi - lo;
        let step = length * (h ? this.yw[j]! : this.xw[i]!);
        if (nd === against) step *= K.AGAINST_FLOW;
        if (nd !== d) step += K.BEND_COST;
        // Running beside a route already drawn, closer than a track, costs in every attempt:
        // nothing can spread such lines afterwards (it is rare, so the estimate stays close).
        // Running on one (`OVERLAP`) and crossing one (half-open [lo, hi) along the move) cost
        // only in the first, penalised attempt: they are common, not in the estimate, and the
        // later attempts keep it tight without them.
        if (penalties) {
          step += this.alongside(h, line, lo, hi, others);
          const at = h ? ys[j]! : xs[i]!;
          for (const seg of h ? this.vBucket[k]! : this.hBucket[k]!)
            if (others(seg) && at > seg.lo && at < seg.hi) step += K.CROSS_COST;
        } else step += this.alongside(h, line, lo, hi, others, false);
        const total = cost + step;
        if (seen[ns] !== gen || total < best[ns]!) {
          seen[ns] = gen;
          best[ns] = total;
          prev[ns] = st;
          heap.push(total + greed * estimate(ni, nj, nd), -total, ns);
        }
      }
    }
    // Finished: the cheaper total (a shorter end only where it wins by SHORT_END_COST); out of
    // budget: a full end whenever one was reached.
    const chosen =
      full && (!finished || !shortest || full.total <= shortest.total)
        ? full
        : shortest;
    if (!chosen)
      return {
        result: null,
        short: false,
        pops,
        finished,
        exhausted: finished,
      };
    const isShort = chosen === shortest;
    const path: ProcPoint[] = [];
    let st = chosen.state;
    for (;;) {
      const cell = (st - (st % 4)) / 4;
      path.push({
        x: xs[(cell % wx) + ia]!,
        y: ys[Math.floor(cell / wx) + ja]!,
      });
      if (prev[st] === -1) break;
      st = prev[st]!;
    }
    path.reverse();
    const start = startOf.get(st) ?? 0;
    return {
      result: {
        points: simplify([
          search.starts[start]!.port,
          ...path,
          search.ends[chosen.end]!.port,
        ]),
        // The search's own price for a shorter end is not what the route costs.
        cost: chosen.total - (isShort ? K.SHORT_END_COST : 0),
        start,
        end: chosen.end,
        startEscape: starts[start]!.escape,
        endEscape: chosen.escape,
      },
      short: isShort,
      pops,
      finished,
      exhausted: false,
    };
  }
}

/** What `routeBefore` compares of a route (`short`: it arrives by its end's shorter escape). */
export interface RouteRank {
  crossings: number;
  short: boolean;
  cost: number;
}

/**
 * Whether route `a` ranks before route `b` when separate searches for one edge compete (one per
 * exit side): fewer crossings, then a full final escape before a shorter one (`cost` leaves out
 * `SHORT_END_COST`, so costs alone would let a short final segment win), then the lower cost.
 */
export function routeBefore(a: RouteRank, b: RouteRank): boolean {
  if (a.crossings !== b.crossings) return a.crossings < b.crossings;
  if (a.short !== b.short) return !a.short;
  return a.cost < b.cost;
}

/** A single-ended request (tests and simple callers): one start, one end. */
export interface RouteRequest {
  start: ProcPoint;
  startSide: ProcSide;
  startEscape: number;
  end: ProcPoint;
  endSide: ProcSide;
  endEscape: number;
  /** Shorter escapes to fall back on (`RouteEnd.minEscape`). */
  startMinEscape?: number;
  endMinEscape?: number;
  /** A forward edge's flow axis: it never moves against it. */
  flow?: { axis: "x" | "y" };
  source?: string;
  target?: string;
  /** Routes already drawn. */
  existing?: readonly RoutedSegment[];
  budget?: number;
}

/**
 * The cheapest orthogonal route for one request over `grid`, or null when none exists within the
 * budget. Points are the start port, the turns, and the end port; `cost` is `RouteResult.cost`
 * plus the two escapes the route uses (never `SHORT_END_COST`).
 */
export function routeOrthogonal(
  grid: RouteGrid,
  request: RouteRequest,
  options: RouterOptions = {},
): { points: ProcPoint[]; cost: number; expansions: number } | null {
  const points = [
    escapePoint(request.start, request.startSide, request.startEscape),
    escapePoint(request.end, request.endSide, request.endEscape),
    ...(request.startMinEscape !== undefined
      ? [escapePoint(request.start, request.startSide, request.startMinEscape)]
      : []),
    ...(request.endMinEscape !== undefined
      ? [escapePoint(request.end, request.endSide, request.endMinEscape)]
      : []),
  ];
  const router = new OrthogonalRouter(
    {
      ...grid,
      xs: [...grid.xs, ...points.map((p) => ({ at: p.x }))],
      ys: [...grid.ys, ...points.map((p) => ({ at: p.y }))],
    },
    options,
  );
  for (const seg of request.existing ?? [])
    router.commit([seg.a, seg.b], seg.source, seg.target);
  const result = router.route({
    starts: [
      {
        port: request.start,
        side: request.startSide,
        escape: request.startEscape,
        ...(request.startMinEscape !== undefined
          ? { minEscape: request.startMinEscape }
          : {}),
      },
    ],
    ends: [
      {
        port: request.end,
        side: request.endSide,
        escape: request.endEscape,
        ...(request.endMinEscape !== undefined
          ? { minEscape: request.endMinEscape }
          : {}),
      },
    ],
    ...(request.flow ? { flow: request.flow.axis } : {}),
    ...(request.source !== undefined ? { source: request.source } : {}),
    ...(request.target !== undefined ? { target: request.target } : {}),
    ...(request.budget !== undefined ? { budget: request.budget } : {}),
  });
  return result
    ? {
        points: result.points,
        cost: result.cost + result.startEscape + result.endEscape,
        expansions: result.expansions,
      }
    : null;
}

// ── Nudging ──────────────────────────────────────────────────────────────────────────

/** A line on which overlapping segments of different edges are spread onto tracks. */
export interface SpreadLine {
  orientation: "h" | "v";
  at: number;
  /**
   * The coordinates its tracks may take (unbounded when missing): the block of tracks, centred on
   * `at`, shifts to stay inside, and closes up below `TRACK` only when it cannot fit at all.
   */
  lo?: number;
  hi?: number;
}

export interface NudgeRoute {
  id: string;
  source: string;
  target: string;
  sourceSide: ProcSide;
  targetSide: ProcSide;
  points: ProcPoint[];
}

/**
 * The net a segment belongs to: segments that run straight into the same target side share one
 * (a merge), then segments that come straight out of the same source side (a fork); any other
 * segment is its edge's own.
 */
function netOf(route: NudgeRoute, index: number): string {
  const last = route.points.length - 2;
  if (index === last - 1) return `in:${route.target}:${route.targetSide}`;
  if (index === 1) return `out:${route.source}:${route.sourceSide}`;
  return `edge:${route.id}`;
}

/** Track demand per spread line: how many tracks its overlapping nets need. */
export function trackDemand(
  routes: readonly NudgeRoute[],
  lines: readonly SpreadLine[],
  assigned: TrackAssignments = assignLines(routes, lines),
): Map<SpreadLine, number> {
  const out = new Map<SpreadLine, number>();
  for (const line of lines) out.set(line, assigned.get(line)!.count);
  return out;
}

/** The tracks of every spread line, computed once for `trackDemand` and `nudgeRoutes`. */
export type TrackAssignments = ReadonlyMap<
  SpreadLine,
  ReturnType<typeof assignTracks>
>;

/**
 * Track assignments for `lines` over `routes` as they are now. Pass the result to both
 * `trackDemand` and `nudgeRoutes` (before any nudge): `nudgeRoutes` keeps a line's assignment
 * only while no earlier line in the same call has moved a route it involves.
 */
export function assignLines(
  routes: readonly NudgeRoute[],
  lines: readonly SpreadLine[],
): TrackAssignments {
  return new Map(lines.map((line) => [line, assignTracks(routes, line)]));
}

interface Placed {
  route: NudgeRoute;
  index: number;
  net: string;
}

/**
 * The middle segments a line spreads: those on it, and those on another line closer than a track
 * to its range (an escape line next to a tight channel), which would otherwise run alongside its
 * tracks too close to be told apart.
 */
function segmentsOn(routes: readonly NudgeRoute[], line: SpreadLine): Placed[] {
  const out: Placed[] = [];
  const lo = Math.min(line.at, line.lo ?? line.at);
  const hi = Math.max(line.at, line.hi ?? line.at);
  const near = (c: number) =>
    c === line.at || (c > lo - K.TRACK && c < hi + K.TRACK);
  for (const route of routes) {
    const p = route.points;
    // Never the first or last segment: they are pinned to the ports.
    for (let k = 1; k < p.length - 2; k++) {
      const a = p[k]!;
      const b = p[k + 1]!;
      const on =
        line.orientation === "h"
          ? a.y === b.y && near(a.y) && a.x !== b.x
          : a.x === b.x && near(a.x) && a.y !== b.y;
      if (on) out.push({ route, index: k, net: netOf(route, k) });
    }
  }
  return out;
}

/**
 * Tracks for the nets on a line: left-edge greedy colouring (optimal in count, whichever free
 * track a net takes), each net taking a free track whose nets lean its way, then the tracks
 * ordered by their lean. A net leans toward the low side of the line when its legs leave toward
 * it (into the layer above a channel, the rule left of a gutter): its track then sits on that
 * side, so its legs never run alongside another net's legs leaving the other way.
 */
function assignTracks(routes: readonly NudgeRoute[], line: SpreadLine) {
  const segments = segmentsOn(routes, line);
  const h = line.orientation === "h";
  const span = new Map<string, [number, number]>();
  const lean = new Map<string, number>();
  for (const s of segments) {
    const p = s.route.points;
    const a = p[s.index]!;
    const b = p[s.index + 1]!;
    const lo = h ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const hi = h ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const cur = span.get(s.net);
    span.set(
      s.net,
      cur ? [Math.min(cur[0], lo), Math.max(cur[1], hi)] : [lo, hi],
    );
    const at = h ? a.y : a.x;
    let toward = 0;
    for (const q of [p[s.index - 1], p[s.index + 2]])
      if (q) toward += Math.sign((h ? q.y : q.x) - at);
    lean.set(s.net, (lean.get(s.net) ?? 0) + toward);
  }
  // Deterministic order (start, end, net).
  const nets = [...span.entries()].sort(
    (a, b) => a[1][0] - b[1][0] || a[1][1] - b[1][1] || (a[0] < b[0] ? -1 : 1),
  );
  const trackEnd: number[] = [];
  const trackLean: number[] = [];
  const raw = new Map<string, number>();
  for (const [net, [lo, hi]] of nets) {
    const mine = Math.sign(lean.get(net) ?? 0);
    let t = -1;
    for (let k = 0; k < trackEnd.length; k++) {
      if (trackEnd[k]! + K.TRACK / 2 > lo) continue;
      if (t < 0) t = k;
      if (Math.sign(trackLean[k]!) === mine) {
        t = k;
        break;
      }
    }
    if (t < 0) {
      t = trackEnd.length;
      trackEnd.push(hi);
      trackLean.push(0);
    } else trackEnd[t] = hi;
    trackLean[t]! += lean.get(net) ?? 0;
    raw.set(net, t);
  }
  // Any order of the tracks is valid (each holds nets that never overlap): low lean first, unless
  // another order (up to 5 tracks, 120 orders) leaves fewer pairs of legs that run alongside:
  // two nets whose legs leave less than a track apart, one toward the low side and one toward
  // the high side, overlap unless the low-side one has the lower track.
  let order = trackEnd
    .map((_, k) => k)
    .sort((x, y) => trackLean[x]! - trackLean[y]! || x - y);
  // Each leg once per end it meets: a route's jog between two of its segments on this line is
  // one leg (`route`, `leg` = the index of its first point), never a pair of two nets' legs.
  const legs: {
    net: string;
    at: number;
    dir: number;
    route: NudgeRoute;
    leg: number;
  }[] = [];
  for (const s of segments) {
    const p = s.route.points;
    for (const [end, q, leg] of [
      [p[s.index]!, p[s.index - 1], s.index - 1],
      [p[s.index + 1]!, p[s.index + 2], s.index + 1],
    ] as const) {
      if (!q) continue;
      const dir = Math.sign(h ? q.y - end.y : q.x - end.x);
      if (dir)
        legs.push({
          net: s.net,
          at: h ? end.x : end.y,
          dir,
          route: s.route,
          leg,
        });
    }
  }
  const pairs: [string, string][] = [];
  for (const a of legs)
    for (const b of legs)
      if (
        a.dir < 0 &&
        b.dir > 0 &&
        a.net !== b.net &&
        !(a.route === b.route && a.leg === b.leg) &&
        Math.abs(a.at - b.at) < K.TRACK
      )
        pairs.push([a.net, b.net]);
  if (pairs.length && trackEnd.length <= 5) {
    const conflicts = (perm: number[]) => {
      const r = new Map(perm.map((k, idx) => [k, idx]));
      return pairs.filter(([a, b]) => r.get(raw.get(a)!)! > r.get(raw.get(b)!)!)
        .length;
    };
    let best = conflicts(order);
    const permute = (rest: number[], prefix: number[]) => {
      if (!best) return;
      if (!rest.length) {
        const n = conflicts(prefix);
        if (n < best) {
          best = n;
          order = [...prefix];
        }
        return;
      }
      for (const k of rest)
        permute(
          rest.filter((x) => x !== k),
          [...prefix, k],
        );
    };
    permute([...order], []);
  }
  const rank = new Map(order.map((k, r) => [k, r]));
  const track = new Map<string, number>();
  for (const [net, t] of raw) track.set(net, rank.get(t)!);
  return { segments, track, count: trackEnd.length };
}

/**
 * Where the tracks of a line holding `count` of them go: track t at `first + t * spacing`. A full
 * `TRACK` apart and centred on the line where its range allows; shifted to stay inside the range
 * when centring would leave it; closed up to fill the range only when even that cannot fit them
 * (closer parallel lines read as one, but a track past its range would run into a shape, a
 * final segment or a rule). Pure.
 */
export function trackPlacement(
  line: SpreadLine,
  count: number,
): { first: number; spacing: number } {
  const span = Math.max(0, count - 1) * K.TRACK;
  const lo = line.lo ?? -Infinity;
  const hi = line.hi ?? Infinity;
  const centred = line.at - span / 2;
  if (hi - lo >= span)
    return {
      first: Math.min(Math.max(centred, lo), hi - span),
      spacing: K.TRACK,
    };
  return { first: lo, spacing: count > 1 ? (hi - lo) / (count - 1) : 0 };
}

/**
 * Spread overlapping segments of different nets on each line onto parallel tracks, `TRACK` apart
 * and centred on the line, inside its range (`trackPlacement`). Moves only middle segments;
 * the perpendicular neighbours stretch, so every route stays orthogonal.
 *
 * Lines go in order, each assigned over the routes as the lines before it left them: a move on
 * one line stretches the neighbouring segments, which may lie on a later line (a channel track
 * lengthens a gutter segment into another one's span). `assigned` (from `assignLines`, before
 * any nudge) saves that work for every line no earlier move touched: a line keeps it only while
 * none of the routes moved so far has a segment on it, before or now.
 *
 * `keepOut`: rects no move may push a segment or its stretched legs into (shapes, texts, labels,
 * headers): a track's range is sized for the automatic layout, and a dragged step's label can
 * sit inside it. Such a segment keeps its place, as one whose move would flip a leg does.
 *
 * Returns the tracks each line used: what the layout must size the line for (a reassigned line
 * can need more than `trackDemand` counted before the nudge).
 */
export function nudgeRoutes(
  routes: NudgeRoute[],
  lines: readonly SpreadLine[],
  assigned?: TrackAssignments,
  keepOut: readonly ProcRect[] = [],
): Map<SpreadLine, number> {
  const used = new Map<SpreadLine, number>();
  const moved = new Set<NudgeRoute>();
  for (const line of lines) {
    const given = assigned?.get(line);
    const stale =
      !given ||
      (moved.size > 0 &&
        (given.segments.some((s) => moved.has(s.route)) ||
          segmentsOn([...moved], line).length > 0));
    const { segments, track, count } = stale
      ? assignTracks(routes, line)
      : given;
    used.set(line, Math.max(count, used.get(line) ?? 0));
    if (count < 2) continue;
    const { first, spacing } = trackPlacement(line, count);
    const h = line.orientation === "h";
    const coord = (q: ProcPoint) => (h ? q.y : q.x);
    // Every segment's track first, then the moves: a move never flips a neighbouring leg (a short
    // leg keeps its direction; a forward edge would otherwise gain a jog against the flow), judged
    // against where the next parallel segment of the same route ends up, so two segments of one
    // route on this line move together. A segment that cannot move keeps its place, and the
    // check runs again for the segments that relied on it.
    const target = new Map<NudgeRoute, Map<number, number>>();
    for (const seg of segments) {
      const mine = target.get(seg.route) ?? new Map<number, number>();
      mine.set(seg.index, Math.round(first + track.get(seg.net)! * spacing));
      target.set(seg.route, mine);
    }
    const flipsAt = (seg: Placed) => {
      const p = seg.route.points;
      const mine = target.get(seg.route)!;
      const old = coord(p[seg.index]!);
      const newAt = mine.get(seg.index)!;
      // The far ends of the two neighbouring legs, before and after: a leg keeps its direction
      // (old against old, new against new, so two segments moving past each other count). A leg
      // between two segments of this line may close up entirely (they merge into one); a leg to
      // a fixed point (a port, a segment elsewhere) keeps a length.
      return [seg.index - 1, seg.index + 2].some((k) => {
        if (p[k] === undefined) return false;
        const otherOld = coord(p[k]!);
        const next = mine.get(k < seg.index ? k - 1 : k);
        if (next !== undefined && next === newAt) return false;
        const otherNew = next ?? otherOld;
        return Math.sign(old - otherOld) !== Math.sign(newAt - otherNew);
      });
    };
    // The segment and its two legs as they would be, with every segment of its route on this
    // line at its target (`moved`) or where it is: whether any of them enters a keep-out rect.
    const put = (q: ProcPoint, c: number) =>
      h ? { x: q.x, y: c } : { x: c, y: q.y };
    const hits = (seg: Placed, moved: boolean) => {
      const p = seg.route.points;
      const mine = target.get(seg.route)!;
      const at = (k: number, owner: number) => {
        const c = moved ? mine.get(owner) : undefined;
        return c === undefined ? p[k]! : put(p[k]!, c);
      };
      const a = at(seg.index, seg.index);
      const b = at(seg.index + 1, seg.index);
      const parts: [ProcPoint, ProcPoint][] = [[a, b]];
      if (p[seg.index - 1]) parts.push([at(seg.index - 1, seg.index - 2), a]);
      if (p[seg.index + 2]) parts.push([b, at(seg.index + 2, seg.index + 2)]);
      return parts.some(([u, v]) =>
        keepOut.some((r) => segmentHitsRect(u, v, r)),
      );
    };
    // A move never adds a crossing: one that would enter a keep-out rect the segment and its legs
    // stay clear of now is reverted.
    const blocks = (seg: Placed) =>
      keepOut.length > 0 && hits(seg, true) && !hits(seg, false);
    // Until nothing changes: each pass reverts at least one segment, and a reverted segment
    // never moves again, so it ends within as many passes as there are segments.
    for (let changed = true; changed;) {
      changed = false;
      for (const seg of segments) {
        const mine = target.get(seg.route)!;
        const old = coord(seg.route.points[seg.index]!);
        if (mine.get(seg.index) === old || !(flipsAt(seg) || blocks(seg)))
          continue;
        mine.set(seg.index, old);
        changed = true;
      }
    }
    for (const seg of segments) {
      const p = seg.route.points;
      const to = target.get(seg.route)!.get(seg.index)!;
      if (to === coord(p[seg.index]!)) continue;
      moved.add(seg.route);
      for (const k of [seg.index, seg.index + 1]) {
        const point = p[k]!;
        p[k] = h ? { x: point.x, y: to } : { x: to, y: point.y };
      }
    }
  }
  for (const route of routes) route.points = simplify(route.points);
  return used;
}
