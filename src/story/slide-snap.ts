/**
 * Snapping for the slide editor's box drag and resize (DG-225 step 4; RS-18 template contract
 * §1, §4; PLAN-presentations §2). Pure geometry: no React, no DOM, no source text. The editor
 * passes the proposed rectangle of the box being dragged and the rectangles it may snap to, all
 * in canvas px (the 1920 × 1080 logical canvas), plus the current screen scale; it gets back
 * the snapped rectangle and the guide lines to draw. Writing the result into the source is
 * slide-source-edit.ts's job (`setBoxGeometry`), after `toRegionPercent`.
 *
 * Rules (binding design):
 * - Candidate lines: a region's edges and centre, a sibling box's edges and centre, a fixed
 *   chrome zone's edges (chrome "contributes its edges to the editor's snap lines", §4).
 * - The threshold is 8 screen px, converted to canvas px through `scale` (screen px per canvas
 *   px), so snapping feels the same at every zoom.
 * - At most one snap per axis: the nearest line wins; on a tie the earlier target in `targets`
 *   wins, then the earlier anchor (start, centre, end).
 * - Fixed chrome cannot be moved or resized: a request whose subject is chrome is refused.
 */

/** A rectangle in canvas px. */
export interface SnapRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type SnapTargetKind = "region" | "sibling" | "chrome";

/** Something a box may snap to: a region of the layout, another box, or a fixed chrome zone. */
export interface SnapTarget {
  kind: SnapTargetKind;
  /** The region name, the sibling box id or the chrome zone name. */
  id: string;
  rect: SnapRect;
}

/** What is being dragged: a box of the slide, or (always refused) a fixed chrome zone. */
export type SnapSubject =
  { kind: "box"; id: string } | { kind: "chrome"; id: string };

/**
 * How an axis moves: `move` (the whole box: its start, centre and end may snap), `start` (the
 * left or top edge is being resized), `end` (the right or bottom edge), `none` (no snapping).
 */
export type SnapAxisMode = "move" | "start" | "end" | "none";

export interface SnapRequest {
  subject: SnapSubject;
  /** The proposed rectangle, canvas px, after applying the pointer delta. */
  rect: SnapRect;
  /** Per axis; defaults to `move` on both. */
  mode?: { x?: SnapAxisMode; y?: SnapAxisMode };
  targets: readonly SnapTarget[];
  /** Screen px per canvas px; must be a positive finite number. */
  scale: number;
  /** Screen px; defaults to `SNAP_THRESHOLD_PX` (8). */
  threshold?: number;
}

export type SnapAnchor = "start" | "centre" | "end";

/** One guide line to draw: where it is (canvas px) and what it came from. */
export interface SnapGuide {
  axis: "x" | "y";
  at: number;
  anchor: SnapAnchor;
  target: { kind: SnapTargetKind; id: string; anchor: SnapAnchor };
}

export type SnapResult =
  | { ok: true; rect: SnapRect; guides: SnapGuide[] }
  | { ok: false; reason: "fixed-chrome" | "invalid-request"; message: string };

/** The snap threshold in screen px (binding design: 8 px). */
export const SNAP_THRESHOLD_PX = 8;

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const rectValid = (rect: SnapRect | undefined): rect is SnapRect =>
  !!rect &&
  finite(rect.x) &&
  finite(rect.y) &&
  finite(rect.w) &&
  finite(rect.h);

function linesOf(
  target: SnapTarget,
  axis: "x" | "y",
): { at: number; anchor: SnapAnchor }[] {
  const start = axis === "x" ? target.rect.x : target.rect.y;
  const size = axis === "x" ? target.rect.w : target.rect.h;
  const lines: { at: number; anchor: SnapAnchor }[] = [
    { at: start, anchor: "start" },
  ];
  // Chrome contributes edges only (§4); regions and siblings also their centre.
  if (target.kind !== "chrome")
    lines.push({ at: start + size / 2, anchor: "centre" });
  lines.push({ at: start + size, anchor: "end" });
  return lines;
}

/**
 * Snaps one axis: returns the new start and size and the guide, or null when nothing is within
 * the threshold.
 */
function snapAxis(
  axis: "x" | "y",
  start: number,
  size: number,
  mode: SnapAxisMode,
  targets: readonly SnapTarget[],
  limit: number,
): { start: number; size: number; guide: SnapGuide } | null {
  if (mode === "none") return null;
  const anchors: { at: number; anchor: SnapAnchor }[] =
    mode === "move"
      ? [
          { at: start, anchor: "start" },
          { at: start + size / 2, anchor: "centre" },
          { at: start + size, anchor: "end" },
        ]
      : mode === "start"
        ? [{ at: start, anchor: "start" }]
        : [{ at: start + size, anchor: "end" }];
  let best: {
    delta: number;
    guide: SnapGuide;
  } | null = null;
  for (const target of targets)
    for (const line of linesOf(target, axis))
      for (const own of anchors) {
        const delta = line.at - own.at;
        if (Math.abs(delta) > limit) continue;
        // A resize may not turn the box inside out.
        if (mode === "start" && size - delta < 0) continue;
        if (mode === "end" && size + delta < 0) continue;
        if (best && Math.abs(delta) >= Math.abs(best.delta)) continue;
        best = {
          delta,
          guide: {
            axis,
            at: line.at,
            anchor: own.anchor,
            target: { kind: target.kind, id: target.id, anchor: line.anchor },
          },
        };
      }
  if (!best) return null;
  if (mode === "move")
    return { start: start + best.delta, size, guide: best.guide };
  if (mode === "start")
    return {
      start: start + best.delta,
      size: size - best.delta,
      guide: best.guide,
    };
  return { start, size: size + best.delta, guide: best.guide };
}

/**
 * Snaps a proposed box rectangle to the nearest region, sibling or chrome line on each axis.
 * A sibling target with the subject's own id is ignored (the box does not snap to itself).
 */
export function snapBox(request: SnapRequest): SnapResult {
  if (request.subject?.kind === "chrome")
    return {
      ok: false,
      reason: "fixed-chrome",
      message: `Fixed chrome ${request.subject.id} belongs to the template; a slide cannot move or resize it.`,
    };
  const threshold = request.threshold ?? SNAP_THRESHOLD_PX;
  if (
    !rectValid(request.rect) ||
    !finite(request.scale) ||
    request.scale <= 0 ||
    !finite(threshold) ||
    threshold < 0
  )
    return {
      ok: false,
      reason: "invalid-request",
      message:
        "The rectangle, scale and threshold must be finite; the scale above zero.",
    };
  const limit = threshold / request.scale;
  const targets = request.targets.filter(
    (target) =>
      rectValid(target.rect) &&
      !(target.kind === "sibling" && target.id === request.subject.id),
  );
  const rect = { ...request.rect };
  const guides: SnapGuide[] = [];
  const x = snapAxis(
    "x",
    rect.x,
    rect.w,
    request.mode?.x ?? "move",
    targets,
    limit,
  );
  if (x) {
    rect.x = x.start;
    rect.w = x.size;
    guides.push(x.guide);
  }
  const y = snapAxis(
    "y",
    rect.y,
    rect.h,
    request.mode?.y ?? "move",
    targets,
    limit,
  );
  if (y) {
    rect.y = y.start;
    rect.h = y.size;
    guides.push(y.guide);
  }
  return { ok: true, rect, guides };
}

/** A box rectangle in canvas px as per cent of its region (the unit the source stores, §1). */
export function toRegionPercent(
  rect: SnapRect,
  region: SnapRect,
): { x: number; y: number; w: number; h: number } {
  return {
    x: ((rect.x - region.x) / region.w) * 100,
    y: ((rect.y - region.y) / region.h) * 100,
    w: (rect.w / region.w) * 100,
    h: (rect.h / region.h) * 100,
  };
}

/** A box's per-cent geometry as a rectangle in canvas px inside `region`. */
export function toCanvasRect(
  geometry: { x: number; y: number; w: number; h: number },
  region: SnapRect,
): SnapRect {
  return {
    x: region.x + (geometry.x / 100) * region.w,
    y: region.y + (geometry.y / 100) * region.h,
    w: (geometry.w / 100) * region.w,
    h: (geometry.h / 100) * region.h,
  };
}
