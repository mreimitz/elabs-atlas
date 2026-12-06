/**
 * DG-532 study (candidate A): snapping for board objects, in board units. The logic of
 * `src/story/slide-snap.ts` (edge and centre lines, one snap per axis, a screen threshold
 * converted through the zoom) generalized to an unbounded board, plus what DG-545 asks for:
 * equal-gap targets, a 16-unit grid, and hysteresis (capture at 8 screen px, release at 12).
 * `slide-snap.ts` itself is unchanged for its callers.
 *
 * Pure geometry: no React, no DOM. The caller passes the proposed rectangle (pointer delta
 * applied, before snapping), the rectangles it may snap to, the zoom (screen px per board unit)
 * and what the previous frame held; it gets back the snapped rectangle, the guides to draw and
 * the state to pass into the next frame. The released rectangle is the last snapped one, so a
 * release lands exactly on the displayed target.
 *
 * Rules (DG-545 "Snapping and guides", DG-532 proposed defaults):
 * - Targets per axis: another object's start edge, centre and end edge; an equal gap to a row
 *   (or column) of neighbours that overlap the subject on the other axis; then the grid.
 * - Capture when within `capturePx` / zoom board units; a target held in the previous frame is
 *   kept while within `releasePx` / zoom, then the object follows the pointer again.
 * - Object lines and gaps win over the grid; among them the nearest wins, ties go to the earlier
 *   target, then edge before centre before gap.
 * - A candidate whose result has more than two decimals is skipped (invariant 1): what is shown
 *   is what is stored.
 */

export interface BoardRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BoardSnapTarget {
  id: string;
  rect: BoardRect;
}

/** `move`: the whole box; `start` / `end`: that edge is being resized; `none`: no snapping. */
export type BoardAxisMode = "move" | "start" | "end" | "none";

export type BoardSnapAnchor = "start" | "centre" | "end";

export type BoardGuide =
  | {
      kind: "line";
      axis: "x" | "y";
      /** Board units: where the line is. */
      at: number;
      /** The subject's anchor that sits on the line, and the target's. */
      anchor: BoardSnapAnchor;
      target: { id: string; anchor: BoardSnapAnchor };
      /** The extent of the line on the other axis, across the subject and the target. */
      from: number;
      to: number;
    }
  | {
      kind: "gap";
      axis: "x" | "y";
      /** The subject's new start on this axis. */
      at: number;
      /** The equal gap, board units. */
      gap: number;
      /** The gaps to mark: [start, end] on this axis; `cross` is where on the other axis. */
      spans: [number, number][];
      cross: number;
      targets: string[];
    }
  | { kind: "grid"; axis: "x" | "y"; at: number };

/** What the previous frame held per axis: the key of the snapped candidate. */
export interface BoardSnapState {
  x?: string;
  y?: string;
}

export interface BoardSnapRequest {
  rect: BoardRect;
  targets: readonly BoardSnapTarget[];
  /** Screen px per board unit; positive and finite. */
  zoom: number;
  mode?: { x?: BoardAxisMode; y?: BoardAxisMode };
  previous?: BoardSnapState;
  /** Screen px; default 8. */
  capturePx?: number;
  /** Screen px; default 12. */
  releasePx?: number;
  /** Board units; default 16; 0 turns the grid off. */
  grid?: number;
}

export interface BoardSnapResult {
  rect: BoardRect;
  guides: BoardGuide[];
  state: BoardSnapState;
}

export const BOARD_SNAP_CAPTURE_PX = 8;
export const BOARD_SNAP_RELEASE_PX = 12;
export const BOARD_GRID_UNITS = 16;

interface Candidate {
  key: string;
  /** The new start and size on this axis. */
  start: number;
  size: number;
  /** How far the snapped edge or anchor moves, board units. */
  delta: number;
  /** Lower wins on equal distance. */
  rank: number;
  grid: boolean;
  guide: BoardGuide;
}

const finite = (value: number) => Number.isFinite(value);
const exact2 = (value: number) =>
  Math.abs(Math.round(value * 100) / 100 - value) < 1e-9;
const clean = (value: number) => {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
};

function along(rect: BoardRect, axis: "x" | "y") {
  return axis === "x"
    ? { start: rect.x, size: rect.w, crossStart: rect.y, crossSize: rect.h }
    : { start: rect.y, size: rect.h, crossStart: rect.x, crossSize: rect.w };
}

const ANCHOR_RANK: Record<BoardSnapAnchor, number> = {
  start: 0,
  centre: 1,
  end: 2,
};

function lineCandidates(
  axis: "x" | "y",
  rect: BoardRect,
  mode: BoardAxisMode,
  targets: readonly BoardSnapTarget[],
): Candidate[] {
  const own = along(rect, axis);
  const anchors: { anchor: BoardSnapAnchor; at: number }[] =
    mode === "move"
      ? [
          { anchor: "start", at: own.start },
          { anchor: "centre", at: own.start + own.size / 2 },
          { anchor: "end", at: own.start + own.size },
        ]
      : mode === "start"
        ? [{ anchor: "start", at: own.start }]
        : [{ anchor: "end", at: own.start + own.size }];
  const out: Candidate[] = [];
  targets.forEach((target, index) => {
    const other = along(target.rect, axis);
    const lines: { anchor: BoardSnapAnchor; at: number }[] = [
      { anchor: "start", at: other.start },
      { anchor: "centre", at: other.start + other.size / 2 },
      { anchor: "end", at: other.start + other.size },
    ];
    for (const line of lines)
      for (const mine of anchors) {
        const delta = line.at - mine.at;
        let start = own.start;
        let size = own.size;
        if (mode === "move") start += delta;
        else if (mode === "start") {
          start += delta;
          size -= delta;
        } else size += delta;
        if (size <= 0 || !exact2(start) || !exact2(size)) continue;
        const crossFrom = Math.min(own.crossStart, other.crossStart);
        const crossTo = Math.max(
          own.crossStart + own.crossSize,
          other.crossStart + other.crossSize,
        );
        out.push({
          key: `line:${target.id}:${line.anchor}:${mine.anchor}`,
          start,
          size,
          delta,
          rank:
            index * 100 +
            ANCHOR_RANK[mine.anchor] * 10 +
            ANCHOR_RANK[line.anchor],
          grid: false,
          guide: {
            kind: "line",
            axis,
            at: line.at,
            anchor: mine.anchor,
            target: { id: target.id, anchor: line.anchor },
            from: crossFrom,
            to: crossTo,
          },
        });
      }
  });
  return out;
}

/** Equal-gap positions along one axis among targets overlapping the subject on the other. */
function gapCandidates(
  axis: "x" | "y",
  rect: BoardRect,
  targets: readonly BoardSnapTarget[],
): Candidate[] {
  const own = along(rect, axis);
  const row = targets
    .map((target) => ({ id: target.id, ...along(target.rect, axis) }))
    .filter(
      (t) =>
        t.crossStart < own.crossStart + own.crossSize &&
        t.crossStart + t.crossSize > own.crossStart,
    )
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const cross = own.crossStart + own.crossSize / 2;
  const out: Candidate[] = [];
  for (let i = 0; i + 1 < row.length; i++) {
    const p = row[i]!;
    const q = row[i + 1]!;
    const pEnd = p.start + p.size;
    const gap = q.start - pEnd;
    if (gap < 0) continue;
    // After the pair: the subject continues the row at the same gap.
    const after = q.start + q.size + gap;
    // Before the pair.
    const before = p.start - gap - own.size;
    // Between the pair, centred.
    const inner = (q.start - pEnd - own.size) / 2;
    const options: {
      key: string;
      start: number;
      gap: number;
      spans: [number, number][];
    }[] = [
      {
        key: `gap:${p.id}:${q.id}:after`,
        start: after,
        gap,
        spans: [
          [pEnd, q.start],
          [q.start + q.size, after],
        ],
      },
      {
        key: `gap:${p.id}:${q.id}:before`,
        start: before,
        gap,
        spans: [
          [before + own.size, p.start],
          [pEnd, q.start],
        ],
      },
    ];
    if (inner >= 0)
      options.push({
        key: `gap:${p.id}:${q.id}:between`,
        start: pEnd + inner,
        gap: inner,
        spans: [
          [pEnd, pEnd + inner],
          [pEnd + inner + own.size, q.start],
        ],
      });
    for (const option of options) {
      if (!exact2(option.start) || !exact2(option.gap)) continue;
      out.push({
        key: option.key,
        start: option.start,
        size: own.size,
        delta: option.start - own.start,
        rank: 1_000_000 + i,
        grid: false,
        guide: {
          kind: "gap",
          axis,
          at: option.start,
          gap: option.gap,
          spans: option.spans,
          cross,
          targets: [p.id, q.id],
        },
      });
    }
  }
  return out;
}

function gridCandidates(
  axis: "x" | "y",
  rect: BoardRect,
  mode: BoardAxisMode,
  grid: number,
): Candidate[] {
  if (!(grid > 0)) return [];
  const own = along(rect, axis);
  const edge = mode === "end" ? own.start + own.size : own.start;
  const out: Candidate[] = [];
  for (const at of [
    Math.floor(edge / grid) * grid,
    Math.ceil(edge / grid) * grid,
  ]) {
    const delta = at - edge;
    let start = own.start;
    let size = own.size;
    if (mode === "move") start += delta;
    else if (mode === "start") {
      start += delta;
      size -= delta;
    } else size += delta;
    if (size <= 0) continue;
    out.push({
      key: `grid:${at}`,
      start,
      size,
      delta,
      rank: 2_000_000,
      grid: true,
      guide: { kind: "grid", axis, at },
    });
  }
  return out;
}

function pick(
  candidates: Candidate[],
  previousKey: string | undefined,
  capture: number,
  release: number,
): Candidate | null {
  const held = previousKey
    ? candidates.find(
        (c) => c.key === previousKey && Math.abs(c.delta) <= release,
      )
    : undefined;
  // A held object target stays until released; a held grid line yields to an object target.
  if (held && !held.grid) return held;
  let best: Candidate | null = null;
  for (const candidate of candidates) {
    if (candidate.grid) continue;
    if (Math.abs(candidate.delta) > capture) continue;
    if (
      !best ||
      Math.abs(candidate.delta) < Math.abs(best.delta) ||
      (Math.abs(candidate.delta) === Math.abs(best.delta) &&
        candidate.rank < best.rank)
    )
      best = candidate;
  }
  if (best) return best;
  if (held) return held;
  for (const candidate of candidates) {
    if (!candidate.grid || Math.abs(candidate.delta) > capture) continue;
    if (!best || Math.abs(candidate.delta) < Math.abs(best.delta))
      best = candidate;
  }
  return best;
}

/**
 * Snaps a proposed rectangle. Returns the rectangle unchanged (and no state) when the request
 * is invalid or snapping is off on both axes.
 */
export function snapBoardRect(request: BoardSnapRequest): BoardSnapResult {
  const { rect, zoom } = request;
  const capturePx = request.capturePx ?? BOARD_SNAP_CAPTURE_PX;
  const releasePx = Math.max(
    capturePx,
    request.releasePx ?? BOARD_SNAP_RELEASE_PX,
  );
  const grid = request.grid ?? BOARD_GRID_UNITS;
  if (
    ![rect.x, rect.y, rect.w, rect.h, zoom, capturePx, releasePx].every(
      finite,
    ) ||
    zoom <= 0
  )
    return { rect: { ...rect }, guides: [], state: {} };
  const capture = capturePx / zoom;
  const release = releasePx / zoom;
  const targets = request.targets.filter((t) =>
    [t.rect.x, t.rect.y, t.rect.w, t.rect.h].every(finite),
  );
  const out = { ...rect };
  const guides: BoardGuide[] = [];
  const state: BoardSnapState = {};
  for (const axis of ["x", "y"] as const) {
    const mode = request.mode?.[axis] ?? "move";
    if (mode === "none") continue;
    const candidates = [
      ...lineCandidates(axis, rect, mode, targets),
      ...(mode === "move" ? gapCandidates(axis, rect, targets) : []),
      ...gridCandidates(axis, rect, mode, grid),
    ];
    const chosen = pick(candidates, request.previous?.[axis], capture, release);
    if (!chosen) continue;
    if (axis === "x") {
      out.x = clean(chosen.start);
      out.w = clean(chosen.size);
    } else {
      out.y = clean(chosen.start);
      out.h = clean(chosen.size);
    }
    guides.push(chosen.guide);
    state[axis] = chosen.key;
  }
  // Planted regression (DG-532 "snap-offset"): the stored box is one unit off the drawn guide.
  if (
    typeof window !== "undefined" &&
    import.meta.env.DEV &&
    new URLSearchParams(window.location.search).get("wb-plant") ===
      "snap-offset"
  ) {
    if (state.x !== undefined) out.x = clean(out.x + 1);
    if (state.y !== undefined) out.y = clean(out.y + 1);
  }
  return { rect: out, guides, state };
}
