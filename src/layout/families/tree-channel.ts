/**
 * DG-96 P2 — tidy cross links: a deterministic channel router over the fixed cards (it never
 * moves one). Card-free by construction; pure, React-free and deterministic. Radial cross links
 * are routed in tree-route.ts.
 *
 * Coordinates: `b` along the breadth axis (TB: x, LR: y), `d` along the depth axis (TB: y, LR: x).
 *
 * - **Channels.** Channel c lies between depth band c − 1 and band c; channel 0 is the page margin
 *   before depth 0 and channel L the strip past the deepest band (`gap` deep). No card lies in a
 *   channel. Tree links cross an inner channel as stems along the depth axis plus one bus at
 *   mid-gap; the outer channels hold no tree link.
 * - **Tracks.** A cross link's breadth run lies on a track inside one channel: in the half before
 *   or after the bus, at least `CROSS_CLEAR` + 1 from the band edges and `HUG_TOL` + 1 from the bus.
 *   Runs that overlap (within `RUN_GAP`) in one channel take different tracks: greedy interval
 *   colouring in cross `order`. Each half spaces its tracks `TRACK_GAP` apart round its quarter of
 *   the channel, closer (never under `TRACK_MIN`) when more are needed; a channel never grows, so
 *   cross links never move a card. Only past every track a run shares one (and may coincide).
 * - **Columns.** A link between depths more than one apart crosses the bands between them in a
 *   column that is free in every band crossed (cards grown by `COLUMN_CLEAR`) and clear of every
 *   stem and every earlier cross link's depth-axis run in the channels it passes (`TRACK_GAP`).
 *   The page margins before the first card and past the last are always free, so a column always
 *   exists. Of the free columns, the one with the shortest route wins (fewest corners, then the one
 *   nearest the middle of the two ends).
 * - **Ends.** A link leaves its shallower end by the side facing the next band (TB: bottom) and
 *   enters its deeper end by the side facing the previous band (TB: top). Two ends at one depth
 *   both use the channel past them or the one before them, whichever route is shorter. An end
 *   attaches at least `STEM_CLEAR` from every point where a tree link attaches to its card
 *   (straight-line, the rule `settleEnd` applies to radial ends), `STEM_SEP` from every stem and
 *   `TRACK_GAP` from every earlier cross link's depth-axis run in its channel, and `END_INSET` in
 *   from the side's corners; each clearance relaxes, in that order, only when a side is too short.
 * - **Shape.** Waypoints: a straight line when both ends share a free column, else up to five
 *   axis-aligned runs. Each corner is rounded with a radius that fits the shorter adjacent run
 *   (half of a run shared by two corners, at most `CORNER_RADIUS`); every straight run and every
 *   corner is one cubic, so the route is a `1 + 3k` point spline.
 * - **Straight ends.** The run into a card, and the run out of one, is straight for at least
 *   `CROSS_APPROACH` (head length + 4 px) after the last corner, so the arrowhead sits on the
 *   side's normal: a corner's radius never eats the approach (`roundCorners`), a breadth run keeps
 *   `CROSS_APPROACH` from the card side it is joined to (`RunSpec.faces`, a
 *   track too close is skipped), and a lateral exit's column lies that far from the side. A route
 *   that cannot (a channel too shallow, no free track) costs `SHORT_END`, so any other candidate
 *   goes first; one that is still chosen is reported as `cross-oblique-end`.
 * - **Labels.** A label is drawn on an opaque pill filling its box, so it may cover link lines
 *   but never a card. `placeLabel` tries four passes, each over the runs longest first and, per
 *   run, over the label's wraps (the default, then the re-wraps `labelWraps` makes: fewest lines
 *   first on a run across the screen, narrowest first on one down it): `strict` (clear of every
 *   card and label by `LABEL_CLEAR` and of every tree link and cross link by `LABEL_LINE_CLEAR`,
 *   the whole label on the run's straight part), `relaxed` (other cross links may run under it,
 *   its centre on the straight part), `tight` (1 px clearances, its centre anywhere on the run),
 *   and last `over` (as `tight`, also over tree links; `checkTreeGeometry` reports
 *   `label-over-link`, info). A candidate route whose label needs `over` costs `LABEL_OVER` more,
 *   so every other option is scored first. Failing every pass, the wraps cut at a token wider
 *   than the page or too tall for `CROSS_MARGIN` (`truncated`, an ellipsis) go through the same
 *   passes (`label-truncated`, info); no wrap taller than `CROSS_MARGIN` is ever placed. Failing
 *   those too, the fallback centres the first wrap that fits (else the narrowest that fits the
 *   height, cut to the box with the measure) on the longest run and clamps it into the cross-link box, so a label never leaves
 *   the drawing nor grows it by more than `CROSS_MARGIN`; `checkTreeGeometry` reports the
 *   `label-overlap`.
 */
import type {
  TreeCrossRoute,
  TreePoint,
  TreeRect,
  TreeTextBlock,
} from "../../spec/flow-spec/tree-layout";
import {
  TREE_METRICS,
  TreeGrid,
  fitTextToBox,
  labelBlock,
  linkAttachments,
  polylineHitsRect,
  round2,
  type TreeModel,
  type TreeRouteWork,
  type TreeWrappedText,
} from "./tree-model";
import type { TreePlacement } from "./tree-place";

const K = TREE_METRICS;
/** A cubic's control distance for a quarter circle of radius 1. */
const KAPPA = 0.5523;

type Interval = [number, number];

/** [lo, hi] minus every open interval of `blocked` (sorted in place); closed intervals, ascending. */
function freeOf(lo: number, hi: number, blocked: Interval[]): Interval[] {
  if (lo > hi) return [];
  blocked.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const out: Interval[] = [];
  let at = lo;
  for (const [b0, b1] of blocked) {
    if (b1 <= at) continue;
    if (b0 >= hi) break;
    if (b0 >= at) out.push([at, b0]);
    at = b1;
    if (at > hi) return out;
  }
  out.push([at, hi]);
  return out;
}

function intersect(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  const out: Interval[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const lo = Math.max(a[i]![0], b[j]![0]);
    const hi = Math.min(a[i]![1], b[j]![1]);
    if (lo <= hi) out.push([lo, hi]);
    if (a[i]![1] < b[j]![1]) i++;
    else j++;
  }
  return out;
}

/** The point of `set` nearest `target`, on the 0.01 px grid and inside its interval; first on a tie. */
function nearest(set: readonly Interval[], target: number): number | undefined {
  let best: number | undefined;
  let bestD = Infinity;
  for (const [a, b] of set) {
    const lo = Math.ceil(a * 100 - 1e-6) / 100;
    const hi = Math.floor(b * 100 + 1e-6) / 100;
    if (lo > hi) continue;
    const v = Math.min(hi, Math.max(lo, round2(target)));
    const d = Math.abs(v - target);
    if (d < bestD) {
      bestD = d;
      best = v;
    }
  }
  return best;
}

interface Card {
  id: string;
  b0: number;
  b1: number;
  d0: number;
  d1: number;
  depth: number;
}

/** A straight run of a finished route, in screen coordinates, for labels. */
interface StraightRun {
  horizontal: boolean;
  /** The constant coordinate (y of a horizontal run, x of a vertical one). */
  line: number;
  /** The run between its corners' centres, ascending. */
  from: number;
  to: number;
  /** The straight part (corners cut off), ascending. */
  a: number;
  b: number;
}

/**
 * Label placement passes, strictest first. `strict`: clear of every card, label, tree link and
 * cross link, the whole label on a straight run. `relaxed`: other cross links may run under it,
 * its centre on the straight part. `tight`: 1 px clearances, its centre anywhere on the run.
 * Those three keep clear of tree links; only `over`, the last (as `tight`), drops them.
 */
type LabelPass = "strict" | "relaxed" | "tight" | "over";
const PASSES: readonly LabelPass[] = ["strict", "relaxed", "tight", "over"];

/** What a placed label adds to its route's cost; the two penalties add (a clear cut beats an over-link cut). */
const labelPenalty = (label: PlacedLabel | undefined) =>
  !label
    ? LABEL_MISS
    : (label.text.truncated ? LABEL_CUT : 0) + (label.over ? LABEL_OVER : 0);

/** A placed label: its centre, its wrap, and whether it sits over tree links (`over` pass). */
interface PlacedLabel {
  at: TreePoint;
  text: TreeWrappedText;
  over?: boolean;
}

interface Obstacle {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  clear: number;
}

/** What an end costs at each clearance level of `endSet` (levels 3 and up risk a warning). */
const LEVEL_COST = [0, 10, 50, 1e6, 2e6, 3e6];
/** What a lateral end costs (only taken when the facing side is too crowded). */
const LATERAL_COST = 100;
/**
 * What a run costs when every track of its channel clashes (it then shares one, a certain
 * `cross-coincides`): above any route length and any end clearance cost, so every option with a
 * free track is tried first.
 */
const FULL_COST = 1e7;
/**
 * What a route costs whose first or last straight run (end to its first corner) is too short to
 * keep `CROSS_APPROACH` straight after a corner: above every other cost, so any route that enters
 * straight is taken first; `checkTreeGeometry` reports `cross-oblique-end` for one that is chosen.
 */
const SHORT_END = 1e8;
/** What a labelled link costs when its label fits on none of its runs: above any route length. */
const LABEL_MISS = 5e5;
/** What a label costs when only a truncated wrap fits: any whole wrap placement is tried first. */
const LABEL_CUT = 1e5;
/** What a label costs when it sits over a tree link (`over` pass): other candidates are tried first. */
const LABEL_OVER = 5e4;

interface Zone {
  lo: number;
  hi: number;
  /**
   * Track positions in order of preference: the zone's quarter, then outwards `TRACK_GAP` apart;
   * then every other whole-pixel position nearest the quarter first (used only when the
   * preferred ones clash; a run keeps `TRACK_MIN` from every run it overlaps).
   */
  tracks: number[];
  /** The runs committed to this zone: track and breadth extent. */
  runs: Array<{ d: number; b0: number; b1: number }>;
}

interface Channel {
  top: number;
  bot: number;
  /** Breadth positions of tree-link runs along the depth axis (stems) through this channel. */
  stems: number[];
  /** Breadth positions of committed cross links' depth-axis runs through this channel. */
  verticals: number[];
  /** Index 0: the half before the bus (or the whole outer channel); 1: the half after it. */
  zones: Zone[];
}

/** Where an end may put its depth-axis run, and what that costs. */
interface End {
  set: Interval[];
  cost: number;
  /** A lateral exit: from the card's side at `d` along the breadth axis to the column `col`. */
  lateral?: { b: number; d: number; col: number; key: string; band: number };
}

/** A run of an option, waiting for its track. */
interface RunSpec {
  channel: number;
  b0: number;
  b1: number;
  /** Zone preference order. */
  zones: number[];
  /**
   * Depths of the card sides this run is joined to by a straight end run (the run into a card):
   * its track keeps at least `CROSS_APPROACH` from each.
   */
  faces: number[];
}

/** A waypoint: a fixed depth, or the track of the option's run `run`. */
type Waypoint = { b: number; d: number } | { b: number; run: number };

interface Option {
  base: number;
  waypoints: Waypoint[];
  runs: RunSpec[];
  /** Depth-axis runs: breadth, first and last channel passed. */
  verticals: Array<[number, number, number]>;
  ends: End[];
}

interface Track {
  zone: number;
  /** False when the run is not a run (its corners coincide): nothing to commit. */
  real: boolean;
  d: number;
  full: boolean;
}

export function routeTidyCross(
  model: TreeModel,
  placement: TreePlacement,
  work?: TreeRouteWork,
): Map<string, TreeCrossRoute> {
  const out = new Map<string, TreeCrossRoute>();
  /** Inner scans of the link being routed (`TreeRouteWork.scans`): items looked at in a loop. */
  let scans = 0;
  const free = (lo: number, hi: number, blocked: Interval[]) => {
    scans += blocked.length + 1;
    return freeOf(lo, hi, blocked);
  };
  const bands = placement.bands;
  if (!bands || model.cross.length === 0) return out;
  const TB = bands.direction === "TB";
  const L = bands.start.length;
  const toXY = (b: number, d: number): TreePoint =>
    TB ? { x: b, y: d } : { x: d, y: b };

  // Cards by depth, in breadth order.
  const cards = new Map<string, Card>();
  const byDepth: Card[][] = Array.from({ length: L }, () => []);
  let maxB = 0;
  let maxD = 0;
  for (const [id, g] of placement.nodes) {
    const r = g.rect;
    const card: Card = TB
      ? {
          id,
          b0: r.x,
          b1: r.x + r.width,
          d0: r.y,
          d1: r.y + r.height,
          depth: g.depth,
        }
      : {
          id,
          b0: r.y,
          b1: r.y + r.height,
          d0: r.x,
          d1: r.x + r.width,
          depth: g.depth,
        };
    cards.set(id, card);
    byDepth[g.depth]!.push(card);
    maxB = Math.max(maxB, card.b1);
    maxD = Math.max(maxD, card.d1);
  }
  const indexInBand = new Map<string, number>();
  for (const list of byDepth) {
    list.sort((p, q) => p.b0 - q.b0);
    list.forEach((card, k) => indexInBand.set(card.id, k));
  }
  const B_MIN = K.CROSS_CLEAR + 4;
  const B_MAX = maxB + K.CROSS_MARGIN - 8;
  const maxX = (TB ? maxB : maxD) + K.CROSS_MARGIN;
  const maxY = (TB ? maxD : maxB) + K.CROSS_MARGIN;

  // Channels, their zones and tracks, and the stems through them.
  const gap = bands.gap;
  const edge = K.CROSS_CLEAR + 1;
  const busClear = K.HUG_TOL + 1;
  /** Tracks from `pref` outwards, `TRACK_GAP` apart, towards `+toward` first. */
  const zone = (lo: number, hi: number, pref: number, toward: number): Zone => {
    const p = Math.min(hi, Math.max(lo, pref));
    const tracks = [round2(p)];
    for (let k = 1; ; k++) {
      const a = p + toward * k * K.TRACK_GAP;
      const b = p - toward * k * K.TRACK_GAP;
      const inA = a >= lo && a <= hi;
      const inB = b >= lo && b <= hi;
      if (!inA && !inB) break;
      if (inA) tracks.push(round2(a));
      if (inB) tracks.push(round2(b));
    }
    const extra: number[] = [];
    for (let q = Math.ceil(lo); q <= Math.floor(hi); q++)
      if (!tracks.some((t) => Math.abs(t - q) < 1)) extra.push(q);
    extra.sort((a, b) => Math.abs(a - p) - Math.abs(b - p) || a - b);
    return { lo, hi, tracks: [...tracks, ...extra], runs: [] };
  };
  const channels: Channel[] = [];
  for (let c = 0; c <= L; c++) {
    const top =
      c === 0
        ? bands.start[0]! - Math.min(gap, bands.start[0]!)
        : bands.start[c - 1]! + bands.size[c - 1]!;
    // Past the deepest band the strip is `CROSS_MARGIN` deep: cross links may grow the drawing
    // that much, and the extra tracks hold the long same-depth runs of big trees.
    const bot = c === L ? top + K.CROSS_MARGIN : bands.start[c]!;
    const bus = top + gap / 2;
    const zones =
      c > 0 && c < L
        ? [
            zone(top + edge, bus - busClear, top + gap / 4, 1),
            zone(bus + busClear, bot - edge, bot - gap / 4, -1),
          ]
        : [
            zone(
              top + edge,
              bot - edge,
              c === 0 ? (top + bot) / 2 : top + gap / 4,
              c === 0 ? -1 : 1,
            ),
          ];
    channels.push({ top, bot, stems: [], verticals: [], zones });
  }
  const linkSegments: Array<[TreePoint, TreePoint]> = [];
  for (const l of model.links) {
    const route = placement.links.get(l.id)!;
    const c = placement.nodes.get(l.source)!.depth + 1;
    const pts = route.points;
    for (let k = 1; k < pts.length; k++) {
      const p = pts[k - 1]!;
      const q = pts[k]!;
      linkSegments.push([p, q]);
      const alongDepth = TB ? p.x === q.x : p.y === q.y;
      if (alongDepth && c < channels.length)
        channels[c]!.stems.push(TB ? p.x : p.y);
    }
  }
  const attachments = linkAttachments(
    model.links.map((l) => ({
      source: l.source,
      target: l.target,
      points: placement.links.get(l.id)!.points,
    })),
  );
  /** Breadth positions where tree links attach to `card` on its side at depth `d`. */
  const ownAttach = (card: Card, d: number): number[] =>
    (attachments.get(card.id) ?? [])
      .filter((p) => Math.abs((TB ? p.y : p.x) - d) <= 0.5)
      .map((p) => (TB ? p.x : p.y));

  // Grids for labels.
  const cardList = [...cards.values()];
  const cardGrid = new TreeGrid();
  cardList.forEach((card, k) =>
    cardGrid.insert(k, rectOf(TB, card.b0, card.b1, card.d0, card.d1)),
  );
  const segGrid = new TreeGrid();
  linkSegments.forEach(([p, q], k) => segGrid.insert(k, boxOf(p, q)));
  const crossSegs: Array<[TreePoint, TreePoint]> = [];
  const crossGrid = new TreeGrid();
  const labels: TreeRect[] = [];
  const labelGrid = new TreeGrid();

  // Lateral exits: attachments per card side, runs per band.
  const lateralAttach = new Map<string, number[]>();
  const lateralRuns: Array<Array<{ d: number; b0: number; b1: number }>> =
    byDepth.map(() => []);

  /**
   * Where an end may attach on `card`'s side at depth `d` facing channel `c`, at the strictest
   * clearance level that leaves room (0: all clearances and the corner inset; 1: no inset;
   * 2: `COINCIDE_TOL` + 1 from stems and cross runs; 3: only `STEM_CLEAR`; 4: anywhere).
   */
  const endSet = (card: Card, d: number, c: number) => {
    const own = ownAttach(card, d);
    const ch = channels[c]!;
    for (let level = 0; level <= 3; level++) {
      const inset =
        level === 0 ? Math.min(K.END_INSET, (card.b1 - card.b0) / 4) : 0;
      const blocked: Interval[] = [];
      for (const q of own) blocked.push([q - K.STEM_CLEAR, q + K.STEM_CLEAR]);
      if (level <= 2) {
        const sep = level <= 1 ? K.STEM_SEP : K.COINCIDE_TOL + 1;
        const vsep = level <= 1 ? K.TRACK_GAP : K.COINCIDE_TOL + 1;
        for (const s of ch.stems) blocked.push([s - sep, s + sep]);
        for (const v of ch.verticals) blocked.push([v - vsep, v + vsep]);
      }
      const set = free(card.b0 + inset, card.b1 - inset, blocked);
      if (nearest(set, card.b0) !== undefined) return { set, level };
    }
    return { set: [[card.b0, card.b1]] as Interval[], level: 4 };
  };

  /**
   * A lateral exit for a crowded side: from the side of `card` facing `toward` (else the other)
   * along the breadth axis, at a depth near channel `c`, into a free column of the gap beside the
   * card, which then runs along the depth axis into the channel.
   */
  const lateralEnd = (
    card: Card,
    c: number,
    toward: number,
  ): End | undefined => {
    const k = card.depth;
    const list = byDepth[k]!;
    const i = indexInBand.get(card.id)!;
    const sides = toward >= centre(card) ? [1, 0] : [0, 1];
    for (const side of sides) {
      // The column lies `CROSS_APPROACH` out from the card's side (the run
      // out of it is straight that far) and `COLUMN_CLEAR` from the neighbour's.
      const room = K.CROSS_APPROACH;
      const lo = side
        ? card.b1 + room
        : i > 0
          ? list[i - 1]!.b1 + K.COLUMN_CLEAR
          : B_MIN;
      const hi = side
        ? i < list.length - 1
          ? list[i + 1]!.b0 - K.COLUMN_CLEAR
          : B_MAX
        : card.b0 - room;
      const blocked: Interval[] = [];
      for (const s of channels[c]!.stems)
        blocked.push([s - K.STEM_SEP, s + K.STEM_SEP]);
      for (const ch of [channels[k]!, channels[k + 1]!])
        for (const v of ch.verticals)
          blocked.push([v - K.TRACK_GAP, v + K.TRACK_GAP]);
      const col = nearest(free(lo, hi, blocked), side ? lo : hi);
      if (col === undefined) continue;
      const b = side ? card.b1 : card.b0;
      const key = `${card.id}\u0000${side}`;
      const blockedD: Interval[] = [];
      for (const d of lateralAttach.get(key) ?? [])
        blockedD.push([d - K.TRACK_GAP, d + K.TRACK_GAP]);
      scans += lateralRuns[k]!.length;
      for (const r of lateralRuns[k]!)
        if (
          r.b0 < Math.max(b, col) + K.TRACK_GAP &&
          Math.min(b, col) - K.TRACK_GAP < r.b1
        )
          blockedD.push([r.d - K.TRACK_GAP, r.d + K.TRACK_GAP]);
      const inset = Math.min(K.END_INSET, (card.d1 - card.d0) / 4);
      const d = nearest(
        free(card.d0 + inset, card.d1 - inset, blockedD),
        c === k + 1 ? card.d1 : card.d0,
      );
      if (d === undefined) continue;
      return {
        set: [[col, col]],
        cost: LATERAL_COST,
        lateral: { b, d, col, key, band: k },
      };
    }
    return undefined;
  };

  /** The end of `card` facing channel `c` (its side at depth `face`), lateral when crowded. */
  const endOf = (card: Card, face: number, c: number, toward: number): End => {
    const facing = endSet(card, face, c);
    if (facing.level <= 2)
      return { set: facing.set, cost: LEVEL_COST[facing.level]! };
    return (
      lateralEnd(card, c, toward) ?? {
        set: facing.set,
        cost: LEVEL_COST[facing.level]!,
      }
    );
  };
  /** The first waypoints of a route leaving by `end` at breadth `x` (its side at depth `face`). */
  const head = (end: End, x: number, face: number): Waypoint[] =>
    end.lateral
      ? [
          { b: end.lateral.b, d: end.lateral.d },
          { b: end.lateral.col, d: end.lateral.d },
        ]
      : [{ b: x, d: face }];
  const tail = (end: End, x: number, face: number) =>
    head(end, x, face).reverse();

  /** Free columns across channels c0 … c1 and the bands between them, strictest level first. */
  const columnSet = (c0: number, c1: number): Interval[] => {
    for (let level = 0; level <= 2; level++) {
      const blocked: Interval[] = [];
      const cc = level === 0 ? K.COLUMN_CLEAR : K.CROSS_CLEAR + 1;
      for (let k = c0; k < c1; k++)
        for (const card of byDepth[k]!)
          blocked.push([card.b0 - cc, card.b1 + cc]);
      if (level <= 1)
        for (let c = c0; c <= c1; c++) {
          const sep = level === 0 ? K.STEM_SEP : K.COINCIDE_TOL + 1;
          const vsep = level === 0 ? K.TRACK_GAP : K.COINCIDE_TOL + 1;
          for (const s of channels[c]!.stems) blocked.push([s - sep, s + sep]);
          for (const v of channels[c]!.verticals)
            blocked.push([v - vsep, v + vsep]);
        }
      const set = free(B_MIN, B_MAX, blocked);
      if (nearest(set, B_MIN) !== undefined) return set;
    }
    return [[B_MIN, B_MAX]];
  };

  const C = K.CORNER_COST;
  const zonesOf = (c: number, order: number[]) =>
    order.filter((z) => z < channels[c]!.zones.length);

  /**
   * The candidate routes of a cross link from `A` to `B`. `S` is the shallower end (`A` at one
   * depth), `D` the other. `S` leaves by its far side (into channel depth + 1) or its near side
   * (channel depth), `D` is entered by its near side (channel depth) or its far side (depth + 1).
   * Between two different channels a column runs; each end either continues straight into the
   * column or meets it through a run in its channel. Base cost: the route's length with every
   * run on its zone's first track, `CORNER_COST` a corner, and the ends' clearance costs.
   */
  function optionsFor(A: Card, B: Card): Option[] {
    const S = A.depth <= B.depth ? A : B;
    const D = S === A ? B : A;
    const options: Option[] = [];
    const endCache = new Map<string, End>();
    const endAt = (card: Card, far: boolean, toward: number) => {
      const key = `${card === S ? "S" : "D"}${far ? 1 : 0}`;
      let end = endCache.get(key);
      if (!end) {
        end = endOf(
          card,
          far ? card.d1 : card.d0,
          card.depth + (far ? 1 : 0),
          toward,
        );
        endCache.set(key, end);
      }
      return end;
    };
    for (const sFar of [true, false])
      for (const dNear of [true, false]) {
        const cS = S.depth + (sFar ? 1 : 0);
        const cD = D.depth + (dNear ? 0 : 1);
        const es = endAt(S, sFar, centre(D));
        const ed = endAt(D, !dNear, centre(S));
        const faceS = sFar ? S.d1 : S.d0;
        const faceD = dNear ? D.d0 : D.d1;
        /** Directions along the depth axis: S's end-run, the column, into D. */
        const dirS = sFar ? 1 : -1;
        const dirD = dNear ? 1 : -1;
        const dirCol = Math.sign(cD - cS);
        /** The zone on the side of a vertical that leaves a run in channel c towards `dir`. */
        const zonesFor = (c: number, dir: number) =>
          zonesOf(c, dir < 0 ? [0, 1] : [1, 0]);
        const sa = nearest(es.set, quarter(S, centre(D)))!;
        const sb = nearest(ed.set, quarter(D, centre(S)))!;
        const add = (
          x: number | undefined,
          sStart: number,
          sEnd: number,
          runS: boolean,
          runD: boolean,
        ) => {
          const runs: RunSpec[] = [];
          const waypoints: Waypoint[] = [...head(es, sStart, faceS)];
          const verticals: Array<[number, number, number]> = [];
          if (cS === cD) {
            if (runS) {
              runs.push({
                channel: cS,
                b0: sStart,
                b1: sEnd,
                zones: zonesFor(cS, -dirS),
                faces: [],
              });
              waypoints.push({ b: sStart, run: 0 }, { b: sEnd, run: 0 });
              verticals.push([sStart, cS, cS], [sEnd, cD, cD]);
            } else verticals.push([sStart, cS, cS]);
          } else {
            if (runS) {
              runs.push({
                channel: cS,
                b0: sStart,
                b1: x!,
                zones: zonesFor(cS, -dirS),
                faces: [],
              });
              waypoints.push(
                { b: sStart, run: runs.length - 1 },
                { b: x!, run: runs.length - 1 },
              );
              verticals.push([sStart, cS, cS]);
            }
            verticals.push([x!, Math.min(cS, cD), Math.max(cS, cD)]);
            if (runD) {
              runs.push({
                channel: cD,
                b0: x!,
                b1: sEnd,
                zones: zonesFor(cD, dirD),
                faces: [],
              });
              waypoints.push(
                { b: x!, run: runs.length - 1 },
                { b: sEnd, run: runs.length - 1 },
              );
              verticals.push([sEnd, cD, cD]);
            }
          }
          waypoints.push(...tail(ed, sEnd, faceD));
          // The runs an end run meets: the track must leave room for a straight approach.
          const first = waypoints[1];
          if (!es.lateral && first && "run" in first)
            runs[first.run]!.faces.push(faceS);
          const last = waypoints[waypoints.length - 2];
          if (!ed.lateral && last && "run" in last)
            runs[last.run]!.faces.push(faceD);
          // Base cost: the length with nominal tracks, corners, clearances.
          let length = 0;
          let corners = -1;
          let prev: { b: number; d: number } | undefined;
          let prevAxis = "";
          for (const w of waypoints) {
            const p = {
              b: w.b,
              d:
                "run" in w
                  ? channels[runs[w.run]!.channel]!.zones[
                      runs[w.run]!.zones[0]!
                    ]!.tracks[0]!
                  : w.d,
            };
            if (prev) {
              const db = Math.abs(p.b - prev.b);
              const dd = Math.abs(p.d - prev.d);
              length += db + dd;
              const axis = db > 0 ? "b" : dd > 0 ? "d" : prevAxis;
              if (axis !== prevAxis) corners += 1;
              prevAxis = axis;
            }
            prev = p;
          }
          options.push({
            base: length + C * Math.max(0, corners) + es.cost + ed.cost,
            waypoints,
            runs,
            verticals,
            ends: [es, ed],
          });
        };
        const mid = (centre(S) + centre(D)) / 2;
        if (cS === cD) {
          if (dirS === dirD) {
            const x = nearest(intersect(es.set, ed.set), mid);
            if (x !== undefined) add(undefined, x, x, false, false);
          }
          add(undefined, sa, sb, true, true);
          continue;
        }
        const free = columnSet(Math.min(cS, cD), Math.max(cS, cD));
        if (dirS === dirCol && dirCol === dirD) {
          const x = nearest(intersect(intersect(es.set, ed.set), free), mid);
          if (x !== undefined) add(x, x, x, false, false);
        }
        if (dirS === dirCol) {
          const x = nearest(intersect(es.set, free), centre(D));
          if (x !== undefined)
            add(x, x, nearest(ed.set, quarter(D, x))!, false, true);
        }
        if (dirCol === dirD) {
          const x = nearest(intersect(ed.set, free), centre(S));
          if (x !== undefined)
            add(x, nearest(es.set, quarter(S, x))!, x, true, false);
        }
        add(nearest(free, (sa + sb) / 2)!, sa, sb, true, true);
      }
    if (S !== A) for (const o of options) o.waypoints.reverse();
    return options;
  }

  /** The first free track for a run, in its zone order; the least clashing one when none is. */
  const pickTrack = (spec: RunSpec, zones: number[]): Track => {
    const ch = channels[spec.channel]!;
    const lo = Math.min(spec.b0, spec.b1);
    const hi = Math.max(spec.b0, spec.b1);
    if (hi - lo < 0.5)
      return {
        zone: zones[0]!,
        real: false,
        d: ch.zones[zones[0]!]!.tracks[0]!,
        full: false,
      };
    let fallback: (Track & { overlap: number }) | undefined;
    const reach = K.CROSS_APPROACH;
    const straightOk = (d: number) =>
      spec.faces.every((f) => Math.abs(d - f) >= reach - 1e-6);
    // Tracks that leave a straight approach to the card first; when the channel has none, any
    // track (the route is then costed `SHORT_END` and reported if chosen).
    const usable = zones.some((z) => ch.zones[z]!.tracks.some(straightOk));
    for (const z of zones) {
      const zn = ch.zones[z]!;
      const near = zn.runs.filter(
        (r) => r.b0 - K.RUN_GAP < hi && lo - K.RUN_GAP < r.b1,
      );
      scans += zn.runs.length;
      for (const d of zn.tracks) {
        if (usable && !straightOk(d)) continue;
        scans += 1 + near.length;
        let overlap = 0;
        for (const r of near)
          if (Math.abs(r.d - d) < K.TRACK_MIN)
            overlap += Math.min(r.b1, hi) - Math.max(r.b0, lo) + K.RUN_GAP;
        if (overlap === 0) return { zone: z, real: true, d, full: false };
        if (!fallback || overlap < fallback.overlap)
          fallback = { zone: z, real: true, d, full: true, overlap };
      }
    }
    return fallback!;
  };

  /** The spline of an option with its runs on `tracks`. */
  const shapeOf = (o: Option, tracks: Track[]) => {
    const pts: TreePoint[] = [];
    for (const w of o.waypoints) {
      const p = toXY(round2(w.b), "run" in w ? tracks[w.run]!.d : round2(w.d));
      const last = pts[pts.length - 1];
      if (last && last.x === p.x && last.y === p.y) continue;
      pts.push(p);
    }
    for (let k = pts.length - 2; k >= 1; k--) {
      const a = pts[k - 1]!;
      const b = pts[k + 1]!;
      const p = pts[k]!;
      if ((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y))
        pts.splice(k, 1);
    }
    const shape = roundCorners(pts);
    // The end runs (end to first corner) keep `CROSS_APPROACH` straight after the corner.
    const m = pts.length - 1;
    const need = K.CROSS_APPROACH - 1e-6;
    const run = (p: TreePoint, q: TreePoint) =>
      Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
    const short =
      m >= 1 &&
      (run(pts[0]!, pts[1]!) < need || run(pts[m - 1]!, pts[m]!) < need);
    return { ...shape, short };
  };

  /**
   * Where a label fits on `runs`, and in which wrap: the whole wraps through every pass
   * (`LabelPass`: `strict`, `relaxed`, `tight`, `over`; only the last lets it cover tree links),
   * then the truncated wraps through the same passes; `over` in the result marks the last. A
   * wrap is tried on each run longest first. Undefined when nothing fits (`fallbackLabel`).
   */
  let fits = 0;
  const tick = (n: number) => {
    scans += n;
  };
  const placeLabel = (
    texts: readonly TreeWrappedText[],
    runs: StraightRun[],
  ): PlacedLabel | undefined => {
    const order = runs
      .map((r, k) => ({ r, k }))
      .sort((p, q) => q.r.b - q.r.a - (p.r.b - p.r.a) || p.k - q.k)
      .map(({ r }) => r);
    // The whole wraps through every pass first, then the truncated ones (an unbreakable token).
    for (const cut of [false, true])
      for (const pass of PASSES)
        for (const run of order) {
          const closer = pass === "tight" || pass === "over";
          const clear = closer ? 1 : K.LABEL_CLEAR;
          const lineClear = closer ? 1 : K.LABEL_LINE_CLEAR;
          const obstacles = (Lu: number, Lv: number): Obstacle[] => {
            const reach = Math.max(Lu, Lv) + K.LABEL_CLEAR + 2;
            const box = run.horizontal
              ? {
                  x: run.a - reach,
                  y: run.line - reach,
                  width: run.b - run.a + 2 * reach,
                  height: 2 * reach,
                }
              : {
                  x: run.line - reach,
                  y: run.a - reach,
                  width: 2 * reach,
                  height: run.b - run.a + 2 * reach,
                };
            const obs: Obstacle[] = [];
            const add = (r: TreeRect, clear: number) =>
              obs.push(
                run.horizontal
                  ? {
                      u0: r.x,
                      u1: r.x + r.width,
                      v0: r.y,
                      v1: r.y + r.height,
                      clear,
                    }
                  : {
                      u0: r.y,
                      u1: r.y + r.height,
                      v0: r.x,
                      v1: r.x + r.width,
                      clear,
                    },
              );
            for (const k of cardGrid.near(box)) {
              const c = cardList[k]!;
              add(rectOf(TB, c.b0, c.b1, c.d0, c.d1), clear);
            }
            for (const k of labelGrid.near(box)) add(labels[k]!, clear);
            // A label is drawn on an opaque pill, so it may sit over link lines, but only after
            // every placement clear of tree links has failed (`over`), and over cross links
            // only off the strict pass.
            if (pass !== "over")
              for (const k of segGrid.near(box))
                add(boxOf(...linkSegments[k]!), lineClear);
            if (pass === "strict") {
              for (const k of crossGrid.near(box))
                add(boxOf(...crossSegs[k]!), lineClear);
              for (const other of runs)
                if (other !== run) add(runBox(other), lineClear);
            }
            scans += obs.length;
            return obs;
          };
          for (const text of wrapsFor(texts, run, cut)) {
            fits += 1;
            const at = fitLabel(text, run, pass, obstacles, maxX, maxY, tick);
            if (at) {
              // `over` only when the box really meets a tree link (the check's own test).
              let over = false;
              if (pass === "over") {
                const box = labelBlock(text, at).box;
                const hits = segGrid.near(box);
                scans += 1 + hits.length;
                over = hits.some((k) =>
                  polylineHitsRect(linkSegments[k]!, box),
                );
              }
              return { at, text, over };
            }
          }
        }
    return undefined;
  };
  /**
   * No room anywhere: the first wrap (whole, else truncated) that fits the drawing and
   * `CROSS_MARGIN` in height, else the narrowest wrap that fits the height (else the shortest)
   * cut with the model's measure to the box (`fitTextToBox`: lines dropped, over-wide lines cut
   * with an ellipsis), so a box is never narrower than its text. Centred on the longest run and
   * clamped into the cross-link box, so a label never leaves the drawing nor grows it by more
   * than `CROSS_MARGIN` (`checkTreeGeometry` reports the `label-overlap`).
   */
  const fallbackLabel = (
    texts: readonly TreeWrappedText[],
    runs: StraightRun[],
  ): PlacedLabel => {
    const run = [...runs].sort((p, q) => q.b - q.a - (p.b - p.a))[0]!;
    const limitY = Math.min(maxY, K.CROSS_MARGIN);
    const wraps = [...wrapsFor(texts, run), ...wrapsFor(texts, run, true)];
    const okBox = (t: TreeWrappedText) => t.width <= maxX && t.height <= limitY;
    const pool = wraps.length > 0 ? wraps : [...texts];
    const short = pool.filter((t) => t.height <= limitY);
    const text =
      pool.find(okBox) ??
      fitTextToBox(
        short.length > 0
          ? [...short].sort((p, q) => p.width - q.width)[0]!
          : [...pool].sort(
              (p, q) => p.height - q.height || p.width - q.width,
            )[0]!,
        model.measure,
        maxX,
        limitY,
      );
    const u = (run.a + run.b) / 2;
    const at = run.horizontal ? { x: u, y: run.line } : { x: run.line, y: u };
    const clamp = (v: number, half: number, max: number) =>
      Math.max(half, Math.min(Math.max(half, max - half), v));
    return {
      at: {
        x: clamp(at.x, text.width / 2, maxX),
        y: clamp(at.y, text.height / 2, maxY),
      },
      text,
    };
  };

  model.cross.forEach((cross) => {
    const A = cards.get(cross.source)!;
    const B = cards.get(cross.target)!;
    scans = 0;
    const options = optionsFor(A, B).sort((p, q) => p.base - q.base);
    let best:
      | {
          total: number;
          option: Option;
          tracks: Track[];
          shape: ReturnType<typeof shapeOf>;
          label?: PlacedLabel;
        }
      | undefined;
    let candidates = 0;
    fits = 0;
    for (const o of options) {
      if (best && best.total <= o.base) break;
      const flips =
        cross.labels && o.runs.some((r) => r.zones.length > 1)
          ? [false, true]
          : [false];
      for (const flip of flips) {
        candidates += 1;
        const tracks = o.runs.map((r) =>
          pickTrack(r, flip ? [...r.zones].reverse() : r.zones),
        );
        const shape = shapeOf(o, tracks);
        let total =
          o.base +
          tracks.filter((t) => t.full).length * FULL_COST +
          (shape.short ? SHORT_END : 0);
        let label: PlacedLabel | undefined;
        if (cross.labels) {
          label = placeLabel(cross.labels, shape.runs);
          total += labelPenalty(label);
        }
        if (!best || total < best.total)
          best = { total, option: o, tracks, shape, label };
        if (!cross.labels || (label && !label.text.truncated && !label.over))
          break;
      }
    }
    if (work) {
      work.candidates += candidates;
      work.labelFits += fits;
      work.scans += scans;
      work.maxScans = Math.max(work.maxScans, scans);
      work.maxCandidates = Math.max(work.maxCandidates, candidates);
      work.maxLabelFits = Math.max(work.maxLabelFits, fits);
    }
    const { option, tracks, shape } = best!;
    // Commit: tracks, depth-axis runs, lateral exits, cross segments, the label.
    option.runs.forEach((r, k) => {
      const t = tracks[k]!;
      if (!t.real) return;
      if (t.full && work) work.fullRuns += 1;
      channels[r.channel]!.zones[t.zone]!.runs.push({
        d: t.d,
        b0: Math.min(r.b0, r.b1),
        b1: Math.max(r.b0, r.b1),
      });
    });
    for (const [b, c0, c1] of option.verticals)
      for (let c = c0; c <= c1; c++) channels[c]!.verticals.push(b);
    for (const end of option.ends) {
      const lat = end.lateral;
      if (!lat) continue;
      (
        lateralAttach.get(lat.key) ??
        lateralAttach.set(lat.key, []).get(lat.key)!
      ).push(lat.d);
      lateralRuns[lat.band]!.push({
        d: lat.d,
        b0: Math.min(lat.b, lat.col),
        b1: Math.max(lat.b, lat.col),
      });
      for (const c of [lat.band, lat.band + 1])
        channels[c]!.verticals.push(lat.col);
    }
    for (const r of shape.runs) {
      const seg: [TreePoint, TreePoint] = r.horizontal
        ? [
            { x: r.from, y: r.line },
            { x: r.to, y: r.line },
          ]
        : [
            { x: r.line, y: r.from },
            { x: r.line, y: r.to },
          ];
      crossGrid.insert(crossSegs.length, boxOf(...seg));
      crossSegs.push(seg);
    }
    let label: TreeTextBlock | undefined;
    if (cross.labels) {
      const { at, text } =
        best!.label ?? fallbackLabel(cross.labels, shape.runs);
      label = labelBlock(text, at);
      labelGrid.insert(labels.length, label.box);
      labels.push(label.box);
    }
    out.set(cross.id, { points: shape.points, ...(label ? { label } : {}) });
  });
  return out;
}

const centre = (card: Card) => (card.b0 + card.b1) / 2;
/** A quarter of the side off its middle, towards `toward`. */
const quarter = (card: Card, toward: number) =>
  centre(card) + (toward >= centre(card) ? 1 : -1) * ((card.b1 - card.b0) / 4);

/**
 * A label's wraps (none taller than `CROSS_MARGIN`) in the order a run tries them: the default first, then (a run across the
 * screen) fewest lines first or (a run down the screen) narrowest first.
 */
const wrapsFor = (
  texts: readonly TreeWrappedText[],
  run: StraightRun,
  cut = false,
) =>
  cut
    ? texts
        .filter((t) => t.truncated && t.height <= K.CROSS_MARGIN)
        .sort((p, q) => q.width - p.width)
    : [
        texts[0]!,
        ...texts
          .slice(1)
          .filter((t) => !t.truncated)
          .sort((p, q) =>
            run.horizontal
              ? p.height - q.height || p.width - q.width
              : p.width - q.width,
          ),
      ].filter((t) => t.height <= K.CROSS_MARGIN);

const runBox = (r: StraightRun): TreeRect =>
  r.horizontal
    ? { x: r.from, y: r.line, width: r.to - r.from, height: 0 }
    : { x: r.line, y: r.from, width: 0, height: r.to - r.from };

const rectOf = (TB: boolean, b0: number, b1: number, d0: number, d1: number) =>
  TB
    ? { x: b0, y: d0, width: b1 - b0, height: d1 - d0 }
    : { x: d0, y: b0, width: d1 - d0, height: b1 - b0 };

const boxOf = (p: TreePoint, q: TreePoint) => {
  const x = Math.min(p.x, q.x);
  const y = Math.min(p.y, q.y);
  return { x, y, width: Math.abs(p.x - q.x), height: Math.abs(p.y - q.y) };
};

/**
 * Where the label's centre goes on `run`: the run passes through the label; the label clears
 * every obstacle. Candidate offsets across the run: centred, then every obstacle edge, nearest
 * first; along the run: nearest its middle. `strict`: the whole label on the straight part.
 */
function fitLabel(
  text: TreeWrappedText,
  run: StraightRun,
  pass: LabelPass,
  obstaclesOf: (Lu: number, Lv: number) => Obstacle[],
  maxX: number,
  maxY: number,
  tick?: (n: number) => void,
): TreePoint | undefined {
  const Lu = run.horizontal ? text.width : text.height;
  const Lv = run.horizontal ? text.height : text.width;
  const maxU = run.horizontal ? maxX : maxY;
  const maxV = run.horizontal ? maxY : maxX;
  const lo =
    pass === "strict" ? run.a + Lu / 2 : pass === "relaxed" ? run.a : run.from;
  const hi =
    pass === "strict" ? run.b - Lu / 2 : pass === "relaxed" ? run.b : run.to;
  const uMin = Math.max(Lu / 2, lo);
  const uMax = Math.min(maxU - Lu / 2, hi);
  if (uMin > uMax) return undefined;
  const reach = Math.max(0, Lv / 2 - 2);
  const qLo = Math.max(Lv / 2, run.line - reach);
  const qHi = Math.min(maxV - Lv / 2, run.line + reach);
  if (qLo > qHi) return undefined;
  const obs = obstaclesOf(Lu, Lv);
  const qs = new Set<number>([Math.min(qHi, Math.max(qLo, run.line))]);
  // Just clear of an obstacle, on the 0.01 px grid and rounded away from it: each candidate is
  // stepped further out until the very comparison `blocked` makes below passes it, so float
  // noise on an edge never rounds a candidate into the obstacle.
  for (const o of obs) {
    const below = o.v0 - o.clear;
    let k = Math.floor((below - Lv / 2) * 100 + 1e-6);
    while (k / 100 + Lv / 2 > below) k--;
    if (k / 100 >= qLo && k / 100 <= qHi) qs.add(k / 100);
    const above = o.v1 + o.clear;
    k = Math.ceil((above + Lv / 2) * 100 - 1e-6);
    while (k / 100 - Lv / 2 < above) k++;
    if (k / 100 >= qLo && k / 100 <= qHi) qs.add(k / 100);
  }
  const middle = (run.a + run.b) / 2;
  const tries = [...qs].sort(
    (p, q) => Math.abs(p - run.line) - Math.abs(q - run.line) || p - q,
  );
  tick?.(tries.length * obs.length);
  for (const q of tries) {
    const blocked: Interval[] = [];
    for (const o of obs)
      if (o.v0 - o.clear < q + Lv / 2 && q - Lv / 2 < o.v1 + o.clear)
        blocked.push([o.u0 - o.clear - Lu / 2, o.u1 + o.clear + Lu / 2]);
    const p = nearest(freeOf(uMin, uMax, blocked), middle);
    if (p !== undefined)
      return run.horizontal ? { x: p, y: q } : { x: q, y: p };
  }
  return undefined;
}

/**
 * The spline of an axis-aligned polyline (no two consecutive points equal, no three collinear):
 * every corner rounded with a radius that fits the shorter adjacent run (half of a run shared
 * by two corners, at most `CORNER_RADIUS`), every straight part and every corner one cubic. Also
 * the straight runs, for labels.
 */
function roundCorners(w: TreePoint[]): {
  points: TreePoint[];
  runs: StraightRun[];
} {
  const m = w.length - 1;
  const dist = (p: TreePoint, q: TreePoint) =>
    Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
  const dir = (p: TreePoint, q: TreePoint) => {
    const len = dist(p, q) || 1;
    return { x: (q.x - p.x) / len, y: (q.y - p.y) / len };
  };
  const radius: number[] = [0];
  for (let i = 1; i < m; i++) {
    const inShare = i - 1 === 0 ? 1 : 0.5;
    const outShare = i + 1 === m ? 1 : 0.5;
    // An end run keeps `CROSS_APPROACH` straight after the corner (a run too short for it is
    // rejected by `shapeOf`'s `short`; here the radius just never eats the approach).
    const inCap =
      i - 1 === 0 ? dist(w[0]!, w[1]!) - K.CROSS_APPROACH : Infinity;
    const outCap =
      i + 1 === m ? dist(w[m - 1]!, w[m]!) - K.CROSS_APPROACH : Infinity;
    radius.push(
      Math.max(
        0,
        Math.floor(
          Math.min(
            K.CORNER_RADIUS,
            dist(w[i - 1]!, w[i]!) * inShare,
            dist(w[i]!, w[i + 1]!) * outShare,
            inCap,
            outCap,
          ) * 100,
        ) / 100,
      ),
    );
  }
  radius.push(0);
  const points: TreePoint[] = [w[0]!];
  const straight = (p: TreePoint, q: TreePoint) => {
    points.push(
      { x: round2(p.x + (q.x - p.x) / 3), y: round2(p.y + (q.y - p.y) / 3) },
      {
        x: round2(p.x + (2 * (q.x - p.x)) / 3),
        y: round2(p.y + (2 * (q.y - p.y)) / 3),
      },
      q,
    );
  };
  let cur = w[0]!;
  for (let i = 1; i < m; i++) {
    const r = radius[i]!;
    if (r < 0.05) {
      // A sharp corner (two runs meeting at a point): a smaller arc's controls would collapse.
      straight(cur, w[i]!);
      cur = w[i]!;
      continue;
    }
    const din = dir(w[i - 1]!, w[i]!);
    const dout = dir(w[i]!, w[i + 1]!);
    let e = {
      x: round2(w[i]!.x - din.x * r),
      y: round2(w[i]!.y - din.y * r),
    };
    let x = {
      x: round2(w[i]!.x + dout.x * r),
      y: round2(w[i]!.y + dout.y * r),
    };
    // No straight stub shorter than 0.05 px (its rounded controls would collapse onto its ends).
    if (dist(cur, e) < 0.05) e = cur;
    if (i + 1 === m && dist(x, w[m]!) < 0.05) x = w[m]!;
    if (dist(cur, e) > 0) straight(cur, e);
    points.push(
      {
        x: round2(e.x + din.x * KAPPA * r),
        y: round2(e.y + din.y * KAPPA * r),
      },
      {
        x: round2(x.x - dout.x * KAPPA * r),
        y: round2(x.y - dout.y * KAPPA * r),
      },
      x,
    );
    cur = x;
  }
  if (dist(cur, w[m]!) > 0) straight(cur, w[m]!);
  const runs: StraightRun[] = [];
  for (let i = 1; i <= m; i++) {
    const p = w[i - 1]!;
    const q = w[i]!;
    const horizontal = p.y === q.y;
    const u0 = horizontal ? p.x : p.y;
    const u1 = horizontal ? q.x : q.y;
    const sign = u1 >= u0 ? 1 : -1;
    const a = u0 + sign * radius[i - 1]!;
    const b = u1 - sign * radius[i]!;
    runs.push({
      horizontal,
      line: horizontal ? p.y : p.x,
      from: Math.min(u0, u1),
      to: Math.max(u0, u1),
      a: Math.min(a, b),
      b: Math.max(a, b),
    });
  }
  return { points, runs };
}

/** Tests only, never re-exported by tree.ts. */
export const __internal = { fitLabel, labelPenalty };
