import type { FlowDirection, FlowKind } from "./data-flow-edge-data";
import { FLOW_STROKE_WIDTH, flowEndMarks } from "./edge-style";

/** A point of a drawn route, in flow coordinates. */
interface EndPoint {
  x: number;
  y: number;
}

/** Radius of the open source circle, in flow px (about the size of a node's port dot). */
export const SOURCE_DOT_RADIUS = 3;

/**
 * DG-242 — where a flow's open circle stands: the end of its DRAWN route it leaves from
 * (`flowEndMarks`), so it sits on a node's border, on a zone's border (a floating end) and at the
 * content border of a lifted crosscut route alike. None for `direction: both`. The node's own
 * ports no longer light for a drawn flow (`nodes/port-visibility.ts`): the edge draws this
 * circle, inside its own SVG group, so the canvas, the viewer and the PNG/SVG export (which
 * leaves React Flow's handles out) all show it.
 */
export function flowSourceDot(
  points: readonly EndPoint[],
  kind: FlowKind = "data",
  direction: FlowDirection = "forward",
): EndPoint | undefined {
  const { dot } = flowEndMarks(kind, direction);
  if (!dot || points.length < 2) return undefined;
  const point = dot === "source" ? points[0]! : points[points.length - 1]!;
  return { x: point.x, y: point.y };
}

/** An SVG circle as a path, so the walk-through's `path[data-dimmed]` fade reaches it too. */
function circlePath({ x, y }: EndPoint, r: number): string {
  return `M ${x - r} ${y} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z`;
}

/**
 * The open circle itself: a ring in the flow's own stroke (gray, or the focal accent) and width,
 * filled with the node fill so the line does not show through it. Theme tokens only.
 */
export function FlowSourceDot({
  at,
  stroke,
  dimmed,
}: {
  at: EndPoint | undefined;
  stroke: string;
  dimmed?: boolean;
}) {
  if (!at) return null;
  return (
    <path
      data-slot="flow-source-dot"
      data-dimmed={dimmed || undefined}
      d={circlePath(at, SOURCE_DOT_RADIUS)}
      fill="var(--flow-node)"
      stroke={stroke}
      strokeWidth={FLOW_STROKE_WIDTH}
      pointerEvents="none"
    />
  );
}
