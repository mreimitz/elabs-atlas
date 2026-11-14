/**
 * DG-119 C — `labelPlacement: beside | turn`: a flow's label cluster placed by Atlas after ELK.
 * `beside` is the default since DG-119 E.
 *
 * A `beside` or `turn` label gets no box of its own in ELK, only a thin reserve along the flow
 * (`labelReserve`, DG-119 E) that widens its layer gap by at most `LABEL_RESERVE_MAX`, so it
 * no longer adds its whole size to the rank spacing. Once the routes are known,
 * `placeLabels` puts each such cluster next to its route and checks it against the scene:
 *
 *   - `beside`: along the route's segments, longest first (ties: route order). For each
 *     segment, the first side (above a horizontal segment, right of a vertical one), then the
 *     other; on each side centred on the segment, then flush with its start, then its end.
 *   - `turn`: at the outside corner of each bend, first bend first. A route with no bend has
 *     no turn: it takes the `beside` candidates instead.
 *
 * Placement works on the cluster's ink (`LabelExtent.ink`: a label-only cluster draws only the
 * top row of its `[1fr auto 1fr]` grid), so the drawn text, not the empty rows, sits next to
 * the route; the cluster box handed back is the ink moved to its place in the cluster.
 *
 * A candidate ink box (offset `LABEL_GAP` from the segment or the corner) is clear when, grown by
 * `LABEL_CLEARANCE`, it meets no visible leaf node box (the flow's own ends included), no
 * zone header strip, no other label box (ELK's, and the ones placed before it), no segment of
 * any route (its own included), and crosses no zone border (it is wholly inside or wholly
 * outside every expanded zone). The first clear candidate wins. When none is clear the flow
 * falls back to `numbered` (`labelMode: numbered`, DG-119 B): its circled index is centred on
 * the midpoint of the first segment (longest first) where it is clear of the same obstacles
 * (its own route excepted, no clearance), else of the first where it is clear of every node box
 * (DG-119 E), else of the longest; the legend lists the text and
 * the outcome says why. A
 * cluster with no label text (only a kind glyph, protocol chip or schedule) cannot be
 * numbered: it is drawn on that midpoint as it is (`midpoint`).
 *
 * Deterministic: requests are placed in the order given (the flows' order), each placed box
 * becomes an obstacle for the next, and every tie is broken by route order. Pure: no DOM, no
 * React, no runtime import; boxes and routes are absolute flow coordinates.
 */

/** Where a flow's label cluster goes. `center`: ELK places it between the ranks (today). */
export type LabelPlacement = "center" | "beside" | "turn";

/** What a `beside` or `turn` request ended as. */
export type AppliedPlacement = "beside" | "turn" | "numbered" | "midpoint";

export interface PlacementPoint {
  x: number;
  y: number;
}

/** A box by its top-left corner and size (the shape of `DataFlowEdgeRoute.label`). */
export interface PlacementBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A cluster's size and the part of it that has ink (default: all of it). */
export interface LabelExtent {
  width: number;
  height: number;
  /** The ink's offset from the cluster's top and its height. */
  ink?: { dy: number; height: number };
}

export interface LabelPlacementRequest {
  id: string;
  placement: "beside" | "turn";
  /** The cluster's size, as the cluster would be drawn (`measureLabel`), and its ink. */
  size: LabelExtent;
  /** The route ELK gave the flow: start, bend points, end. */
  points: readonly PlacementPoint[];
  /**
   * The cluster's size as a `numbered` label, asked only when the flow falls back (so the
   * caller can hand out the next free index then, in placement order); `undefined` when the
   * flow has no label text to number (it then falls back to `midpoint`).
   */
  numberedSize?: () => LabelExtent | undefined;
}

/** Everything a placed label must stay clear of. */
export interface LabelPlacementScene {
  /** Visible leaf node boxes (nodes, notes, collapsed zones), with their ids. */
  nodes: readonly (PlacementBox & { id: string })[];
  /** Expanded zones: the box (for the border check) and the header strip height. */
  zones: readonly (PlacementBox & { id: string; header: number })[];
  /** Label boxes already on the canvas (ELK's `center` labels). */
  labels: readonly (PlacementBox & { id: string })[];
  /** Every routed flow's points, its own included. */
  routes: readonly { id: string; points: readonly PlacementPoint[] }[];
}

export interface LabelPlacementOutcome {
  id: string;
  requested: "beside" | "turn";
  applied: AppliedPlacement;
  /** The cluster's box (its centre is where the cluster is drawn). */
  box: PlacementBox;
  /** The part of `box` with ink, the box every collision was checked with. */
  ink: PlacementBox;
  /** Index of the anchor segment (`points[i]` to `points[i + 1]`) or of the bend point. */
  anchor: number;
  /** `beside`: the side of the segment. `turn`: always `outside`. */
  side?: "above" | "below" | "left" | "right" | "outside";
  /** A `turn` request on a route with no bend, placed by the `beside` rules. */
  straight?: boolean;
  /** Candidates tried before the outcome (1 = the first fitted). */
  tried: number;
  /** Fallback only: what blocked the first candidate, in plain words. */
  reason?: string;
}

/** Distance between the route (segment or corner) and the label box, px. */
export const LABEL_GAP = 6;
/** Clearance a placed label keeps from every obstacle, px. */
export const LABEL_CLEARANCE = 4;

/**
 * DG-119 E: the most a `beside` or `turn` label may widen the layer gap its flow crosses, px
 * along the flow (owner decision 2026-10-10: a modest gap, so most labels fit as words).
 *
 * Without a reservation the label sits in a plain rank gap (32 px LR, 24 px TB) and most
 * labels fell back to numbers. With one, the flow gets a thin ELK label of this thickness and
 * no extent across the flow, so ELK gives it a layer of its own with a rank gap on each side,
 * as for a `center` label but without the label's own size: the two node layers sit
 * `2 × rank gap + reserve` apart. `labelReserve` asks only what the label needs, capped here.
 *
 * Sized from the corpus and the layout-quality fixtures (166 label clusters, estimate sizing,
 * 2026-10-11): widths p50 98, p75 114, p90 128 px; ink heights p50 16, p75 28, p90 60 px.
 * LR 48 fits a label up to about 104 px wide on a straight line, about 60% of them, and keeps
 * a reserved gap under the 2 × 32 + 98 px a median `center` label takes. TB 24 covers the
 * p90 ink height (60 px needs 20). Doubling the cap (96 / 48) moved answers-peers only from 4
 * to 7 labels in words in LR (labels 138-183 px wide), not worth the extra width.
 */
export const LABEL_RESERVE_MAX: Readonly<Record<"LR" | "TB", number>> = {
  LR: 48,
  TB: 24,
};

/**
 * DG-119 E: the thickness along the flow to reserve for a deferred label so it fits beside a
 * straight segment across a layer gap of `2 × rankGap + reserve`: its extent along the flow
 * (width in LR, ink height in TB) plus `LABEL_CLEARANCE` at both ends, less the two rank gaps
 * it gets anyway, between 0 and `LABEL_RESERVE_MAX`.
 */
export function labelReserve(
  size: LabelExtent,
  direction: "LR" | "TB",
  rankGap: number,
): number {
  const along =
    direction === "LR" ? size.width : (size.ink?.height ?? size.height);
  const need = Math.ceil(along + 2 * LABEL_CLEARANCE - 2 * rankGap);
  return Math.max(0, Math.min(LABEL_RESERVE_MAX[direction], need));
}

interface Segment {
  index: number;
  a: PlacementPoint;
  b: PlacementPoint;
  length: number;
  horizontal: boolean;
}

function segmentsOf(points: readonly PlacementPoint[]): Segment[] {
  const out: Segment[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    const length = dx + dy;
    if (length === 0) continue;
    out.push({ index: i, a, b, length, horizontal: dx >= dy });
  }
  return out;
}

/** Longest first; equal lengths in route order. */
const byLength = (segments: Segment[]) =>
  [...segments].sort((s, t) => t.length - s.length || s.index - t.index);

const grow = (box: PlacementBox, by: number): PlacementBox => ({
  x: box.x - by,
  y: box.y - by,
  width: box.width + 2 * by,
  height: box.height + 2 * by,
});

const overlaps = (a: PlacementBox, b: PlacementBox) =>
  a.x < b.x + b.width &&
  a.x + a.width > b.x &&
  a.y < b.y + b.height &&
  a.y + a.height > b.y;

const contains = (outer: PlacementBox, inner: PlacementBox) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

/** An axis-aligned (or any) segment meets the box: its bbox overlaps for orthogonal routes. */
function segmentMeets(
  a: PlacementPoint,
  b: PlacementPoint,
  box: PlacementBox,
): boolean {
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  return (
    x1 >= box.x &&
    x0 <= box.x + box.width &&
    y1 >= box.y &&
    y0 <= box.y + box.height
  );
}

const centred = (cx: number, cy: number, w: number, h: number) => ({
  x: cx - w / 2,
  y: cy - h / 2,
  width: w,
  height: h,
});

interface Candidate {
  box: PlacementBox;
  anchor: number;
  side: NonNullable<LabelPlacementOutcome["side"]>;
}

/** The `beside` candidates, in the order they are tried. */
function besideCandidates(
  points: readonly PlacementPoint[],
  size: { width: number; height: number },
): Candidate[] {
  const { width: w, height: h } = size;
  const out: Candidate[] = [];
  for (const s of byLength(segmentsOf(points))) {
    if (s.horizontal) {
      const y = s.a.y;
      const lo = Math.min(s.a.x, s.b.x);
      const hi = Math.max(s.a.x, s.b.x);
      const along = [(lo + hi) / 2, lo + w / 2, hi - w / 2];
      for (const side of ["above", "below"] as const) {
        const cy =
          side === "above" ? y - LABEL_GAP - h / 2 : y + LABEL_GAP + h / 2;
        for (const cx of along)
          out.push({ box: centred(cx, cy, w, h), anchor: s.index, side });
      }
    } else {
      const x = s.a.x;
      const lo = Math.min(s.a.y, s.b.y);
      const hi = Math.max(s.a.y, s.b.y);
      const along = [(lo + hi) / 2, lo + h / 2, hi - h / 2];
      for (const side of ["right", "left"] as const) {
        const cx =
          side === "right" ? x + LABEL_GAP + w / 2 : x - LABEL_GAP - w / 2;
        for (const cy of along)
          out.push({ box: centred(cx, cy, w, h), anchor: s.index, side });
      }
    }
  }
  return out;
}

const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0);

/** The `turn` candidates: the outside corner of each bend, first bend first. */
function turnCandidates(
  points: readonly PlacementPoint[],
  size: { width: number; height: number },
): Candidate[] {
  const { width: w, height: h } = size;
  const out: Candidate[] = [];
  for (let i = 1; i + 1 < points.length; i++) {
    const prev = points[i - 1]!;
    const p = points[i]!;
    const next = points[i + 1]!;
    // Incoming direction d1 (prev → p), outgoing d2 (p → next). The inside of the corner lies
    // towards -d1 and d2; the outside towards d1 and -d2.
    const d1 = { x: sign(p.x - prev.x), y: sign(p.y - prev.y) };
    const d2 = { x: sign(next.x - p.x), y: sign(next.y - p.y) };
    const ox = d1.x - d2.x;
    const oy = d1.y - d2.y;
    // Not a right-angle turn (collinear or a zero-length leg): no corner to sit in.
    if (ox === 0 || oy === 0 || Math.abs(ox) > 1 || Math.abs(oy) > 1) continue;
    const cx = p.x + ox * (LABEL_GAP + w / 2);
    const cy = p.y + oy * (LABEL_GAP + h / 2);
    out.push({ box: centred(cx, cy, w, h), anchor: i, side: "outside" });
  }
  return out;
}

const named = (id: string) => `\`${id}\``;

/** What `box` runs into, in plain words, or `undefined` when it is clear. */
function blocker(
  box: PlacementBox,
  scene: LabelPlacementScene,
  placed: readonly (PlacementBox & { id: string })[],
  /** The numbered fallback: on its own route by design, so that route is no obstacle. */
  onRoute?: string,
): string | undefined {
  const g = grow(box, onRoute === undefined ? LABEL_CLEARANCE : 0);
  for (const n of scene.nodes) if (overlaps(g, n)) return `node ${named(n.id)}`;
  for (const z of scene.zones) {
    if (overlaps(g, { x: z.x, y: z.y, width: z.width, height: z.header }))
      return `the header of zone ${named(z.id)}`;
    if (overlaps(box, z) && !contains(z, box))
      return `the border of zone ${named(z.id)}`;
  }
  for (const l of scene.labels)
    if (overlaps(g, l)) return `the label of ${named(l.id)}`;
  for (const l of placed)
    if (overlaps(g, l)) return `the label of ${named(l.id)}`;
  for (const r of scene.routes)
    if (r.id !== onRoute)
      for (let i = 0; i + 1 < r.points.length; i++)
        if (segmentMeets(r.points[i]!, r.points[i + 1]!, g))
          return `the route of ${named(r.id)}`;
  return undefined;
}

/** Each segment's midpoint, longest segment first (route order breaks a tie). */
function midpoints(
  points: readonly PlacementPoint[],
): { point: PlacementPoint; index: number }[] {
  const out = byLength(segmentsOf(points)).map((s) => ({
    point: { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 },
    index: s.index,
  }));
  return out.length ? out : [{ point: points[0] ?? { x: 0, y: 0 }, index: 0 }];
}

const inkOf = (size: LabelExtent) => ({
  width: size.width,
  height: size.ink?.height ?? size.height,
});

/** The cluster box whose ink is `ink`. */
const clusterBox = (ink: PlacementBox, size: LabelExtent): PlacementBox => ({
  x: ink.x,
  y: ink.y - (size.ink?.dy ?? 0),
  width: size.width,
  height: size.height,
});

/**
 * Place every request in order (see the module comment). `scene.labels` holds ELK's label
 * boxes; each placed box joins the obstacles for the requests after it.
 */
export function placeLabels(
  requests: readonly LabelPlacementRequest[],
  scene: LabelPlacementScene,
): LabelPlacementOutcome[] {
  const placed: (PlacementBox & { id: string })[] = [];
  const outcomes: LabelPlacementOutcome[] = [];
  for (const req of requests) {
    const inked = inkOf(req.size);
    const turns =
      req.placement === "turn" ? turnCandidates(req.points, inked) : [];
    const straight = req.placement === "turn" && turns.length === 0;
    const candidates =
      req.placement === "turn" && !straight
        ? turns
        : besideCandidates(req.points, inked);
    let first: string | undefined;
    let chosen: Candidate | undefined;
    let tried = 0;
    for (const c of candidates) {
      tried++;
      const hit = blocker(c.box, scene, placed);
      if (hit === undefined) {
        chosen = c;
        break;
      }
      first ??= hit;
    }
    if (chosen) {
      placed.push({ ...chosen.box, id: req.id });
      outcomes.push({
        id: req.id,
        requested: req.placement,
        applied: straight ? "beside" : req.placement,
        box: clusterBox(chosen.box, req.size),
        ink: chosen.box,
        anchor: chosen.anchor,
        side: chosen.side,
        ...(straight ? { straight } : {}),
        tried,
      });
      continue;
    }
    // The fallback sits on the route: the first segment midpoint (longest first) clear of
    // every node, header, label and other route. DG-119 E: else the first clear `beside`
    // place for the numbered cluster, else the first midpoint clear of every node box, so a
    // number hides no node where it can avoid it; else the longest segment's midpoint.
    const numbered = req.numberedSize?.();
    const size = numbered ?? req.size;
    const ink = inkOf(size);
    const mids: {
      index: number;
      box: PlacementBox;
      side?: Candidate["side"];
    }[] = midpoints(req.points).map((m) => ({
      index: m.index,
      box: centred(m.point.x, m.point.y, ink.width, ink.height),
    }));
    const beside = () => {
      const c = besideCandidates(req.points, ink).find(
        (c) => blocker(c.box, scene, placed) === undefined,
      );
      return c && { index: c.anchor, box: c.box, side: c.side };
    };
    const mid =
      mids.find((m) => blocker(m.box, scene, placed, req.id) === undefined) ??
      (numbered ? beside() : undefined) ??
      [
        ...mids,
        ...besideCandidates(req.points, ink).map((c) => ({
          index: c.anchor,
          box: c.box,
          side: c.side,
        })),
      ].find((m) => !scene.nodes.some((n) => overlaps(m.box, n))) ??
      mids[0]!;
    placed.push({ ...mid.box, id: req.id });
    const where =
      req.placement === "turn" && !straight ? "its bends" : "its segments";
    outcomes.push({
      id: req.id,
      requested: req.placement,
      applied: numbered ? "numbered" : "midpoint",
      box: clusterBox(mid.box, size),
      ink: mid.box,
      anchor: mid.index,
      ...(mid.side ? { side: mid.side } : {}),
      tried,
      reason:
        candidates.length === 0
          ? "the route has no segment to sit beside"
          : `no place beside ${where} is clear: the first runs into ${first}`,
    });
  }
  return outcomes;
}

/**
 * A flow's requested placement from its edge data. DG-119 E (owner decision 2026-10-11): an
 * absent (or unknown) value is `beside`, for every diagram; only a written `center` keeps
 * ELK's label between the ranks, the look before DG-119.
 */
export function labelPlacementOf(
  data: { labelPlacement?: unknown } | undefined,
): LabelPlacement {
  const value = data?.labelPlacement;
  return value === "center" || value === "turn" ? value : "beside";
}
