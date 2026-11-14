import type { Edge, Node } from "../compat/flow";
import type { RoutePoint } from "../edges/data-flow-edge-data";
import {
  drawableMark,
  routeLabelBox,
  routePoints,
  withLabelBox,
  type Rect,
} from "./route-geometry";

export const interpolate = (from: number, to: number, progress: number) =>
  from + (to - from) * progress;

/** Re-sample both polylines by distance so routes with different bend counts can morph. */
function sample(points: RoutePoint[], progress: number): RoutePoint {
  const lengths = points
    .slice(1)
    .map((point, i) =>
      Math.hypot(point.x - points[i]!.x, point.y - points[i]!.y),
    );
  let distance = lengths.reduce((sum, length) => sum + length, 0) * progress;
  for (let i = 0; i < lengths.length; i++) {
    const length = lengths[i]!;
    if (distance <= length && length > 0) {
      const from = points[i]!,
        to = points[i + 1]!;
      return {
        x: interpolate(from.x, to.x, distance / length),
        y: interpolate(from.y, to.y, distance / length),
      };
    }
    distance -= length;
  }
  return points.at(-1)!;
}

function breakpoints(points: RoutePoint[]): number[] {
  const distances = [0];
  for (let i = 1; i < points.length; i++) {
    distances.push(
      distances[i - 1]! +
        Math.hypot(
          points[i]!.x - points[i - 1]!.x,
          points[i]!.y - points[i - 1]!.y,
        ),
    );
  }
  const length = distances.at(-1)!;
  return length ? distances.map((distance) => distance / length) : [0, 1];
}

const morphRect = (from: Rect, to: Rect, progress: number): Rect => ({
  x: interpolate(from.x, to.x, progress),
  y: interpolate(from.y, to.y, progress),
  width: interpolate(from.width, to.width, progress),
  height: interpolate(from.height, to.height, progress),
});

/**
 * A route label in between: its box (`routeLabelBox`, any of the label shapes) moves and resizes,
 * and is written back in the label's own shape (`withLabelBox`), so the target's text and font
 * are kept. A label that appears, goes away or has no box snaps to the target, so the morph
 * never writes a number it cannot interpolate into a renderer's data.
 */
function morphLabel(from: unknown, to: unknown, progress: number): unknown {
  const a = routeLabelBox(from);
  const b = routeLabelBox(to);
  return a && b ? withLabelBox(to, morphRect(a, b, progress)) : to;
}

/** A process default-flow mark: its point moves with the path, its angle is the target's. */
function morphMark(from: unknown, to: unknown, progress: number): unknown {
  const a = drawableMark(from);
  const b = drawableMark(to);
  if (!a || !b) return to;
  return {
    ...b,
    at: {
      x: interpolate(a.at.x, b.at.x, progress),
      y: interpolate(a.at.y, b.at.y, progress),
    },
  };
}

/**
 * One route in between: the polyline is re-sampled and interpolated; the label and a default
 * mark move with it (`morphLabel`, `morphMark`); every other field is the target's. Routes of
 * any kind pass through here (architecture, sequence, marketecture, process, ERD); the caller
 * has checked both point lists (`routePoints`), and nothing else is assumed about their shape.
 */
function morphRoute(
  from: Record<string, unknown>,
  fromPoints: RoutePoint[],
  to: Record<string, unknown>,
  toPoints: RoutePoint[],
  progress: number,
): Record<string, unknown> {
  const fractions = [
    ...new Set([...breakpoints(fromPoints), ...breakpoints(toPoints)]),
  ].sort((a, b) => a - b);
  const fromExtra = from;
  const toExtra = to;
  const out: Record<string, unknown> = {
    ...toExtra,
    points: fractions.map((fraction) => {
      const a = sample(fromPoints, fraction);
      const b = sample(toPoints, fraction);
      return {
        x: interpolate(a.x, b.x, progress),
        y: interpolate(a.y, b.y, progress),
      };
    }),
  };
  if ("label" in toExtra)
    out.label = morphLabel(fromExtra.label, toExtra.label, progress);
  if ("defaultMark" in toExtra)
    out.defaultMark = morphMark(
      fromExtra.defaultMark,
      toExtra.defaultMark,
      progress,
    );
  return out;
}

/** Only the new graph is rendered: there is never a second interactive graph underneath it. */
export function layoutFrame(
  before: { nodes: Node[]; edges: Edge[] },
  after: { nodes: Node[]; edges: Edge[] },
  progress: number,
  disclosure = false,
) {
  if (progress >= 1) return after;
  const oldNodes = new Map(before.nodes.map((node) => [node.id, node]));
  const oldEdges = new Map(before.edges.map((edge) => [edge.id, edge]));
  return {
    nodes: after.nodes.map((node) => {
      const old = oldNodes.get(node.id);
      if (!old || old.parentId !== node.parentId || old.hidden) {
        return {
          ...node,
          style: {
            ...node.style,
            opacity: disclosure
              ? Math.max(0, (progress - 0.6) / 0.4)
              : progress,
          },
        };
      }
      const width = old.width ?? old.measured?.width;
      const height = old.height ?? old.measured?.height;
      const targetWidth = node.width ?? node.measured?.width;
      const targetHeight = node.height ?? node.measured?.height;
      const resize =
        (old.type !== node.type || node.width !== undefined) &&
        targetWidth !== undefined &&
        targetHeight !== undefined &&
        width !== undefined &&
        height !== undefined;
      if (
        old.type === node.type &&
        old.position.x === node.position.x &&
        old.position.y === node.position.y &&
        (!resize || (width === targetWidth && height === targetHeight))
      )
        return node;
      return {
        ...node,
        position: {
          x: interpolate(old.position.x, node.position.x, progress),
          y: interpolate(old.position.y, node.position.y, progress),
        },
        ...(resize
          ? {
              width: interpolate(width!, targetWidth!, progress),
              height: interpolate(height!, targetHeight!, progress),
            }
          : {}),
      };
    }),
    edges: after.edges.map((edge) => {
      const old = oldEdges.get(edge.id);
      const from = old?.data?.route;
      const to = edge.data?.route;
      if (old && from === to) return edge;
      // Morph only two routes the morph can read (finite points, `routePoints`); anything else
      // fades in as the new edge does.
      const fromPoints = routePoints(from, 1);
      const toPoints = routePoints(to, 1);
      return fromPoints && toPoints
        ? {
            ...edge,
            data: {
              ...edge.data,
              route: morphRoute(
                from as Record<string, unknown>,
                fromPoints,
                to as Record<string, unknown>,
                toPoints,
                progress,
              ),
            },
          }
        : {
            ...edge,
            style: {
              ...edge.style,
              opacity: disclosure
                ? Math.max(0, (progress - 0.6) / 0.4)
                : progress,
            },
          };
    }),
  };
}

/** Evaluate the same cubic-bezier token used by the app's CSS transitions. */
export function motionProgress(easing: string, progress: number): number {
  if (progress <= 0 || progress >= 1) return progress;
  const match = /^cubic-bezier\(([^)]+)\)$/.exec(easing);
  if (!match) return progress;
  const values = match[1]!.split(",").map(Number);
  if (values.length !== 4 || values.some((value) => !Number.isFinite(value)))
    return progress;
  const [x1, y1, x2, y2] = values as [number, number, number, number];
  const coordinate = (t: number, a: number, b: number) =>
    3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
  let low = 0,
    high = 1;
  for (let i = 0; i < 16; i++) {
    const mid = (low + high) / 2;
    if (coordinate(mid, x1, x2) < progress) low = mid;
    else high = mid;
  }
  return coordinate((low + high) / 2, y1, y2);
}
