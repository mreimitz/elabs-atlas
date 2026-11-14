import type { Edge } from "../compat/flow";
import type { DataFlowEdgeData } from "./data-flow-edge-data";
import { measureLabelCluster } from "./edge-label-size";
import { polylineMidpoint, SNAP_TOLERANCE } from "./route-path";
import {
  groupOverlappingLabels,
  type LabelBox,
  type OverlapGroup,
} from "./overlap-label-groups";

/** Several labels that would stack, drawn as one chip at their centre. */
export interface ProxyLabelGroup extends OverlapGroup {
  x: number;
  y: number;
  /** Member captions, in member order, for the hover list. */
  labels: string[];
}

/** Size assumed when a caption cannot be measured (no DOM): a typical one-line chip. */
const FALLBACK = { width: 120, height: 24 };

/** A live node box in flow coordinates. */
export interface NodeBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Whether `edge` is a visible flow that shows a caption (any mix of open and folded zones). */
function isCaption(edge: Edge): boolean {
  const data = edge.data as DataFlowEdgeData | undefined;
  return (
    !edge.hidden && typeof data?.label === "string" && data.label.trim() !== ""
  );
}

/** Distance from `p` to the box (0 inside it). */
function boxDistance(p: { x: number; y: number }, box: NodeBox): number {
  const dx = Math.max(box.x - p.x, 0, p.x - (box.x + box.width));
  const dy = Math.max(box.y - p.y, 0, p.y - (box.y + box.height));
  return Math.hypot(dx, dy);
}

/**
 * Whether the layout's route still meets both live end boxes, the test `fitRoute` applies when
 * the edge is drawn: a route whose ends are further than `SNAP_TOLERANCE` from the live boxes
 * (a zone folded or opened, auto-fit, a drag since that layout) is dropped for the smooth
 * step, and its caption then sits on the midpoint between the nodes, not where ELK put it.
 * Ends routed to a separate zone (`via`) are not checked here.
 */
function routeFits(
  route: NonNullable<DataFlowEdgeData["route"]>,
  source: NodeBox | undefined,
  target: NodeBox | undefined,
): boolean {
  const first = route.points[0];
  const last = route.points[route.points.length - 1];
  if (!first || !last) return false;
  if (
    !route.via?.source &&
    source &&
    boxDistance(first, source) > SNAP_TOLERANCE
  )
    return false;
  if (
    !route.via?.target &&
    target &&
    boxDistance(last, target) > SNAP_TOLERANCE
  )
    return false;
  return true;
}

/**
 * Flows into a folded zone share its border, and any flow whose route no longer fits is drawn
 * as a smooth step; both can put captions on the same few pixels. This finds the visible
 * captions that overlap, whatever mix of open and folded zones the diagram is in, and returns
 * one group per stack (edge id → group). A caption sits where ELK put it (`route.label`) while
 * the route still fits the live end boxes (`boxOf`, when given), else on the route's midpoint,
 * else midway between the two end nodes (`centreOf`). It is recomputed from the edges and
 * boxes as they are now, so a fold re-groups. `skip` lists edges that draw no caption of their
 * own (members of an equal-caption group).
 */
export function proxyLabelGroups(
  edges: readonly Edge[],
  centreOf: (nodeId: string) => { x: number; y: number } | undefined,
  skip: ReadonlySet<string> = new Set(),
  boxOf?: (nodeId: string) => NodeBox | undefined,
): Map<string, ProxyLabelGroup> {
  const boxes: LabelBox[] = [];
  const labelOf = new Map<string, string>();
  for (const edge of edges) {
    if (skip.has(edge.id) || !isCaption(edge)) continue;
    const data = edge.data as DataFlowEdgeData;
    let at: { x: number; y: number } | undefined;
    const route =
      data.route &&
      (!boxOf || routeFits(data.route, boxOf(edge.source), boxOf(edge.target)))
        ? data.route
        : undefined;
    if (route?.label)
      at = {
        x: route.label.x + route.label.width / 2,
        y: route.label.y + route.label.height / 2,
      };
    else if (route && route.points.length >= 2)
      at = polylineMidpoint(route.points);
    else {
      const a = centreOf(edge.source);
      const b = centreOf(edge.target);
      if (a && b) at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
    if (!at) continue;
    const size = measureLabelCluster(data) ?? FALLBACK;
    boxes.push({ id: edge.id, ...at, width: size.width, height: size.height });
    labelOf.set(edge.id, data.label as string);
  }
  const at = new Map(boxes.map((b) => [b.id, b]));
  const result = new Map<string, ProxyLabelGroup>();
  for (const group of groupOverlappingLabels(boxes)) {
    const members = group.memberIds.map((id) => at.get(id)!);
    const full: ProxyLabelGroup = {
      ...group,
      x: members.reduce((sum, m) => sum + m.x, 0) / members.length,
      y: members.reduce((sum, m) => sum + m.y, 0) / members.length,
      labels: group.memberIds.map((id) => labelOf.get(id) ?? id),
    };
    for (const id of group.memberIds) result.set(id, full);
  }
  return result;
}
