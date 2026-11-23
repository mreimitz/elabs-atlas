import type {
  DataFlowEdgeData,
  DataFlowEdgeRoute,
  RoutePoint,
} from "./data-flow-edge-data";

/** A box on the canvas, absolute flow coordinates. */
export interface RefitBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * DG-241: what a lifted crosscut route (DG-232, `layout/crosscut.ts`) was laid out against,
 * so the canvas can refit it when a box moves before the next layout (a drag, a resize).
 * `bar`, `content` and `members` are node ids; `contentSide` and `barSide` the laid-out
 * borders across the flow (y in LR, x in TB), `served` the laid-out middle of the members
 * along it.
 */
export interface CrosscutFit {
  bar: string;
  content: string[];
  members: string[];
  direction: "LR" | "TB";
  contentEnd: "source" | "target";
  contentSide: number;
  barSide: number;
  served: number;
}

/** Below this (flow px) a border has not moved. */
const STILL = 0.5;
/** The route keeps this far inside the stretch the content and the bar share (as laid out). */
const INSET = 12;

const union = (boxes: readonly RefitBox[]): RefitBox => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  };
};

/**
 * DG-241: the lifted route `route` refitted to the boxes as they stand now (`live`, by node
 * id). The route keeps its place relative to what it joins: its content end moves with the
 * content's border, its bar end with the bar's, and its place along the flow with the middle
 * of the members it serves, kept within the stretch the content and the bar share. The label
 * moves with the route. Nothing moved: `route` itself, so the laid-out drawing stays exact.
 * A route that is no drawing crosscut route, or a box not on the canvas: `route` too.
 */
export function refitCrosscutRoute(
  route: DataFlowEdgeRoute,
  live: (id: string) => RefitBox | undefined,
): DataFlowEdgeRoute {
  const fit = route.crosscutFit;
  if (!fit || route.points.length !== 2) return route;
  const boxes = (ids: readonly string[]) => {
    const found = ids.map(live);
    return found.every((b): b is RefitBox => b !== undefined) && found.length
      ? found
      : undefined;
  };
  const content = boxes(fit.content);
  const members = boxes(fit.members);
  const bar = live(fit.bar);
  if (!content || !members || !bar) return route;
  const lr = fit.direction === "LR";
  const span = union(content);
  const served = union(members);
  const after =
    (lr ? bar.y : bar.x) >=
    (lr ? span.y + span.height : span.x + span.width) - 1;
  const contentSide = after
    ? lr
      ? span.y + span.height
      : span.x + span.width
    : lr
      ? span.y
      : span.x;
  const barSide = after
    ? lr
      ? bar.y
      : bar.x
    : lr
      ? bar.y + bar.height
      : bar.x + bar.width;
  const middle = lr
    ? served.x + served.width / 2
    : served.y + served.height / 2;
  const lo = Math.max(lr ? span.x : span.y, lr ? bar.x : bar.y) + INSET;
  const hi =
    Math.min(
      lr ? span.x + span.width : span.y + span.height,
      lr ? bar.x + bar.width : bar.y + bar.height,
    ) - INSET;
  const dContent = contentSide - fit.contentSide;
  const dBar = barSide - fit.barSide;
  const dAlong = middle - fit.served;
  const [p0, p1] = route.points as [RoutePoint, RoutePoint];
  const at0 = lr ? p0.x : p0.y;
  const still =
    Math.abs(dContent) < STILL &&
    Math.abs(dBar) < STILL &&
    Math.abs(dAlong) < STILL;
  if (still && at0 >= lo - STILL && at0 <= hi + STILL) return route;
  const wanted = at0 + dAlong;
  // Content dragged clear of the bar along the flow shares no stretch with it: the route then
  // keeps to the bar's own extent, so its arrowhead still lands on the bar.
  const [from, to] =
    lo <= hi
      ? [lo, hi]
      : [
          (lr ? bar.x : bar.y) + INSET,
          (lr ? bar.x + bar.width : bar.y + bar.height) - INSET,
        ];
  const at = from > to ? (from + to) / 2 : Math.min(to, Math.max(from, wanted));
  const [dFrom, dTo] =
    fit.contentEnd === "source" ? [dContent, dBar] : [dBar, dContent];
  const across0 = lr ? p0.y : p0.x;
  const across1 = lr ? p1.y : p1.x;
  const point = (along: number, across: number): RoutePoint =>
    lr ? { x: along, y: across } : { x: across, y: along };
  // The label keeps its place beside the route: along the flow with the route, across it with
  // the middle of its two ends.
  const shiftAlong = at - at0;
  const shiftAcross = (dFrom + dTo) / 2;
  const move = <B extends { x: number; y: number }>(box: B): B => ({
    ...box,
    x: box.x + (lr ? shiftAlong : shiftAcross),
    y: box.y + (lr ? shiftAcross : shiftAlong),
  });
  // Bridges were placed for the laid-out route; a moved route draws none until the next layout.
  const { hops: _hops, ...rest } = route;
  return {
    ...rest,
    points: [point(at, across0 + dFrom), point(at, across1 + dTo)],
    ...(route.label && { label: move(route.label) }),
    ...(route.labelInk && { labelInk: move(route.labelInk) }),
  };
}

/** DG-241: a flow a lifted crosscut route draws besides its own, as the canvas holds it. */
export interface LiftedFlow {
  id: string;
  selected: boolean;
  data: DataFlowEdgeData;
  /** The titles of its two ends, for its story markers. */
  source: string;
  target: string;
}

/**
 * DG-241: the other flows the drawing flow `ownId` of a lifted crosscut route draws (`flows`,
 * `route.crosscut.flows`), in that order, as the canvas holds them: the route shows them
 * selected and carries their story markers, since they draw nothing themselves.
 */
export function liftedFlows(
  ownId: string,
  flows: readonly string[] | undefined,
  edge: (
    id: string,
  ) =>
    | { selected?: boolean; data?: unknown; source: string; target: string }
    | undefined,
  title: (nodeId: string) => string,
): LiftedFlow[] {
  const out: LiftedFlow[] = [];
  for (const id of flows ?? []) {
    if (id === ownId) continue;
    const found = edge(id);
    if (!found) continue;
    out.push({
      id,
      selected: found.selected === true,
      data: (found.data ?? {}) as DataFlowEdgeData,
      source: title(found.source),
      target: title(found.target),
    });
  }
  return out;
}

/** DG-241: two `liftedFlows` results draw the same (one store read to the next). */
export function sameLiftedFlows(
  a: readonly LiftedFlow[],
  b: readonly LiftedFlow[],
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (flow, i) =>
        flow.id === b[i]!.id &&
        flow.selected === b[i]!.selected &&
        flow.data === b[i]!.data &&
        flow.source === b[i]!.source &&
        flow.target === b[i]!.target,
    )
  );
}

/** How many story markers a flow draws (`EdgeStoryMarkers`): one per walk-through step. */
const markerCount = (data: DataFlowEdgeData) =>
  data.walkthrough?.length ?? (data.step !== undefined ? 1 : 0);

/**
 * DG-241: the marker rows above the markers of `lifted[index]` on a lifted route: the drawing
 * flow's own (`own`), then those of the lifted flows before it, so none stands on another.
 */
export function liftedMarkerRows(
  own: DataFlowEdgeData,
  lifted: readonly LiftedFlow[],
  index: number,
): number {
  return lifted
    .slice(0, index)
    .reduce((rows, flow) => rows + markerCount(flow.data), markerCount(own));
}
