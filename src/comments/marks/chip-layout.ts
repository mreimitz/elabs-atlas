/**
 * DG-207-b — chip placement, one layout step per surface (design update 2026-10-24). Chips sit
 * in whitespace: the gutter above the drawing for targets in its upper half, below it for the
 * rest, kept inside the canvas. Targets whose anchor points are closer than 24 px on screen
 * collapse into one cluster (an avatar stack with a count); their marks stay drawn. Chips in a
 * gutter never overlap: they keep their order along the drawing and wrap into further rows
 * outward when one row is full. Pure and deterministic (ties break on the thread number), so
 * the same geometry always lays out the same way. React-free.
 */
import { FACE_SIZES } from "../../managed/person-face-parts";
import type { Box, MarkTarget, Point } from "./types";

export const CLUSTER_DISTANCE = 24;
/** A chip's fixed size: the avatar, a name line and a two-line clamp of the first line. */
export const CHIP_WIDTH = 224;
export const CHIP_HEIGHT = 64;
/** A cluster's face stack: one face and its margin high, and each further face (up to three)
 * adds a step to its width. The step is the stack's own for ringed faces of 24 px: the face and
 * 6% of it (`[data-ringed]`, `src/index.css`; the geometry test reads that rule). */
export const CLUSTER_SIZE = 32;
export const CLUSTER_STEP = FACE_SIZES.sm * 1.06;
export const CLUSTER_AVATARS = 3;

/** The width of a cluster of `count` threads. */
export function clusterWidth(count: number): number {
  return CLUSTER_SIZE + (Math.min(count, CLUSTER_AVATARS) - 1) * CLUSTER_STEP;
}
/** Space between the drawing and its gutter row, between chips, and to the canvas edge. */
export const GUTTER_GAP = 28;
export const CHIP_GAP = 8;
export const EDGE_MARGIN = 8;
/** An arrow stops this short of its target; a frame hugs its box with this slack. */
export const ARROW_SHORT = 4;
export const FRAME_SLACK = 6;

export interface ChipPlacement {
  /** The cluster's targets, by thread number; one for a plain chip. */
  targets: MarkTarget[];
  cluster: boolean;
  /** DG-208: "right" is a document's margin column, beside the text. */
  gutter: "top" | "bottom" | "right";
  x: number;
  y: number;
  width: number;
  height: number;
}

const centre = (box: Box): Point => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
});

const byNumber = (a: MarkTarget, b: MarkTarget) =>
  a.thread.number - b.thread.number || a.thread.id.localeCompare(b.thread.id);

/** Groups of targets whose anchor points chain within `CLUSTER_DISTANCE` of each other. */
export function clusterTargets(targets: readonly MarkTarget[]): MarkTarget[][] {
  const sorted = [...targets].sort(byNumber);
  const parent = sorted.map((_, index) => index);
  const find = (i: number): number =>
    parent[i] === i ? i : (parent[i] = find(parent[i]!));
  const points = sorted.map((target) => centre(target.box));
  for (let i = 0; i < sorted.length; i++)
    for (let j = i + 1; j < sorted.length; j++)
      if (
        Math.hypot(points[i]!.x - points[j]!.x, points[i]!.y - points[j]!.y) <
        CLUSTER_DISTANCE
      )
        parent[find(j)] = find(i);
  const groups = new Map<number, MarkTarget[]>();
  sorted.forEach((target, index) => {
    const root = find(index);
    groups.set(root, [...(groups.get(root) ?? []), target]);
  });
  return [...groups.values()];
}

/** One gutter's row positions: keep order, push apart, pull back inside, wrap when full. */
function placeRow(
  items: { desired: number; width: number }[],
  canvasWidth: number,
): { x: number; row: number }[] {
  const out: { x: number; row: number }[] = [];
  let row = 0;
  let start = 0;
  const right = canvasWidth - EDGE_MARGIN;
  const settle = (from: number, to: number) => {
    // Pull the row back from the right edge, then keep it off the left one.
    let limit = right;
    for (let i = to - 1; i >= from; i--) {
      out[i]!.x = Math.min(out[i]!.x, limit - items[i]!.width);
      limit = out[i]!.x - CHIP_GAP;
    }
    let floor = EDGE_MARGIN;
    for (let i = from; i < to; i++) {
      out[i]!.x = Math.max(out[i]!.x, floor);
      floor = out[i]!.x + items[i]!.width + CHIP_GAP;
    }
  };
  let next = EDGE_MARGIN;
  items.forEach((item, index) => {
    let x = Math.max(item.desired, next);
    if (x + item.width > right && index > start) {
      settle(start, index);
      row += 1;
      start = index;
      x = Math.max(item.desired, EDGE_MARGIN);
    }
    out.push({ x, row });
    next = x + item.width + CHIP_GAP;
  });
  settle(start, items.length);
  return out;
}

/**
 * Where each chip or cluster sits, in screen pixels of the canvas. `sheet` is the drawing's
 * extent on screen (null: lay out against the canvas itself); `canvas` the canvas's size.
 */
export function layoutChips(
  targets: readonly MarkTarget[],
  sheet: Box | null,
  canvas: { width: number; height: number },
): ChipPlacement[] {
  const area = sheet ?? {
    x: 0,
    y: 0,
    width: canvas.width,
    height: canvas.height,
  };
  const middle = area.y + area.height / 2;
  const groups = clusterTargets(targets).map((group) => {
    const points = group.map((target) => centre(target.box));
    const x = points.reduce((sum, point) => sum + point.x, 0) / points.length;
    const y = points.reduce((sum, point) => sum + point.y, 0) / points.length;
    const cluster = group.length > 1;
    const width = cluster ? clusterWidth(group.length) : CHIP_WIDTH;
    const height = cluster ? CLUSTER_SIZE : CHIP_HEIGHT;
    return {
      group,
      cluster,
      gutter: (y < middle ? "top" : "bottom") as "top" | "bottom",
      desired: x - width / 2,
      width,
      height,
    };
  });
  const placements: ChipPlacement[] = [];
  for (const gutter of ["top", "bottom"] as const) {
    const items = groups
      .filter((group) => group.gutter === gutter)
      .sort(
        (a, b) => a.desired - b.desired || byNumber(a.group[0]!, b.group[0]!),
      );
    const rows = placeRow(items, canvas.width);
    items.forEach((item, index) => {
      const { x, row } = rows[index]!;
      const step = (CHIP_HEIGHT + CHIP_GAP) * row;
      const top =
        gutter === "top"
          ? area.y -
            GUTTER_GAP -
            CHIP_HEIGHT -
            step +
            (CHIP_HEIGHT - item.height)
          : area.y + area.height + GUTTER_GAP + step;
      const y = Math.min(
        Math.max(top, EDGE_MARGIN),
        canvas.height - item.height - EDGE_MARGIN,
      );
      placements.push({
        targets: item.group,
        cluster: item.cluster,
        gutter,
        x,
        y,
        width: item.width,
        height: item.height,
      });
    });
  }
  return placements;
}

/**
 * DG-208 — a document's chips: one column in the right margin, each chip at the height of its
 * mark (a highlight's first line, a bracket's top), pushed down below the one above so none
 * overlaps (the marker prototype's `place(y) = max(y, lastBottom + 8)`). `column` is the
 * column's left edge (`marginColumn`); `compact` draws every chip in its avatar form. Targets
 * closer than 24 px cluster as on a canvas. Pure; ties break on the thread number.
 */
export function layoutMarginChips(
  targets: readonly MarkTarget[],
  column: number,
  compact = false,
): ChipPlacement[] {
  const groups = clusterTargets(targets).map((group) => {
    const cluster = compact || group.length > 1;
    const first = group[0]!;
    const desired = Math.min(...group.map(chipTop));
    return {
      group,
      cluster,
      desired,
      width: cluster ? clusterWidth(group.length) : CHIP_WIDTH,
      height: cluster ? CLUSTER_SIZE : CHIP_HEIGHT,
      first,
    };
  });
  groups.sort((a, b) => a.desired - b.desired || byNumber(a.first, b.first));
  const placements: ChipPlacement[] = [];
  let bottom = EDGE_MARGIN - CHIP_GAP;
  for (const item of groups) {
    const y = Math.max(item.desired, bottom + CHIP_GAP, EDGE_MARGIN);
    bottom = y + item.height;
    placements.push({
      targets: item.group,
      cluster: item.cluster,
      gutter: "right",
      x: column,
      y,
      width: item.width,
      height: item.height,
    });
  }
  return placements;
}

/** DG-208 — room between the text's right edge and a full chip column (the bracket and its
 * leader), and before a compact one (the bracket only). */
export const COLUMN_GAP = 40;
export const COMPACT_GAP = 24;

/** Where a document's chip column goes, `null` when no chip fits beside the text. */
export interface MarginColumn {
  x: number;
  /** Too narrow for a full chip: every chip is drawn as its avatar (the cluster form). */
  compact: boolean;
}

/**
 * DG-208 — the chip column right of the text's edge, never over the text: full chips when the
 * margin holds one, the avatar form when it holds the widest avatar stack, otherwise none (the
 * marks stay and open their threads; in a split view the panel lists every thread). Pure.
 */
export function marginColumn(width: number, edge: number): MarginColumn | null {
  const full = edge + COLUMN_GAP;
  if (full + CHIP_WIDTH + EDGE_MARGIN <= width)
    return { x: full, compact: false };
  const compact = edge + COMPACT_GAP;
  if (compact + clusterWidth(CLUSTER_AVATARS) + EDGE_MARGIN <= width)
    return { x: compact, compact: true };
  return null;
}

/**
 * Where a document chip would sit (the prototype): a highlight's or an underline's first line, a
 * bracket's top; a chart part's chip hangs below the axis, level with no bar.
 */
function chipTop(target: MarkTarget): number {
  if (target.axis !== undefined) return target.axis + 6;
  if (target.kind === "highlight")
    return (target.lines?.[0] ?? target.box).y - 6;
  if (target.kind === "underline" || target.kind === "strike")
    return (target.lines?.[0] ?? target.box).y - 8;
  return target.box.y - 2;
}

/** Where a connector leaves its chip: the middle of the side facing the drawing. */
export function connectorStart(placement: ChipPlacement): Point {
  // DG-208: a margin chip's leader meets it beside its first line (the prototype's top + 18).
  if (placement.gutter === "right")
    return { x: placement.x - 4, y: placement.y + 18 };
  return {
    x: placement.x + placement.width / 2,
    y:
      placement.gutter === "top" ? placement.y + placement.height : placement.y,
  };
}

/** Where the ray from `from` towards the box's centre leaves the box. */
function boxExit(from: Point, box: Box): Point {
  const c = centre(box);
  const dx = from.x - c.x;
  const dy = from.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const sx = box.width / 2 / Math.abs(dx || 1e-9);
  const sy = box.height / 2 / Math.abs(dy || 1e-9);
  const t = Math.min(sx, sy, 1);
  return { x: c.x + dx * t, y: c.y + dy * t };
}

/** A circle mark's radii around a small target (the prototype's 10 and 8 px of air). */
export function circleRadii(box: Box): { rx: number; ry: number } {
  return { rx: box.width / 2 + 10, ry: box.height / 2 + 8 };
}

/** A frame's box: the target with `FRAME_SLACK` of air on every side. */
export function frameBox(box: Box): Box {
  return {
    x: box.x - FRAME_SLACK,
    y: box.y - FRAME_SLACK,
    width: box.width + FRAME_SLACK * 2,
    height: box.height + FRAME_SLACK * 2,
  };
}

/**
 * Where a connector from `from` ends: an arrow `ARROW_SHORT` before the target's box; a
 * leader on the frame's or the circle's outline.
 */
export function connectorEnd(from: Point, target: MarkTarget): Point {
  if (target.kind === "frame") return boxExit(from, frameBox(target.box));
  const c = centre(target.box);
  if (target.kind === "circle") {
    const { rx, ry } = circleRadii(target.box);
    const angle = Math.atan2((from.y - c.y) / ry, (from.x - c.x) / rx);
    return { x: c.x + Math.cos(angle) * rx, y: c.y + Math.sin(angle) * ry };
  }
  const edge = boxExit(from, target.box);
  const dx = from.x - edge.x;
  const dy = from.y - edge.y;
  const length = Math.hypot(dx, dy);
  if (length <= ARROW_SHORT) return edge;
  return {
    x: edge.x + (dx / length) * ARROW_SHORT,
    y: edge.y + (dy / length) * ARROW_SHORT,
  };
}
