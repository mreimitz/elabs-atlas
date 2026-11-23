import type { Edge } from "../compat/flow";
import { FLOW_EDGE_TYPE_KEY } from "./data-flow-edge-data";
import type { DataFlowEdgeData, FlowKind } from "./data-flow-edge-data";
import { protocolCatalogKey } from "../spec/dialect/protocol";
import { flowMotionAttributes } from "../particles/profiles";

/** A shared caption; the member edges retain their own paths, IDs and selection. */
export interface FlowLabelGroup {
  ownerId: string;
  memberIds: string[];
  endpoint: "source" | "target";
  endpointId: string;
  handle: string | null;
}

interface Candidate extends Omit<FlowLabelGroup, "ownerId"> {
  key: string;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** CSS property insertion order does not change the rendered style. */
function styleKey(style: Edge["style"]) {
  return Object.entries(style ?? {}).sort(([a], [b]) => compare(a, b));
}

function motionKey(edge: Edge, data: DataFlowEdgeData, kind: FlowKind) {
  const motion = flowMotionAttributes({
    kind,
    schedule: data.schedule,
    animation: data.animation,
    frequency: data.frequency,
    edgeAnimated: edge.animated,
  });
  return [motion["data-motion"] ?? "none", motion["data-frequency"] ?? null];
}

function captionKey(edge: Edge) {
  const data = (edge.data ?? {}) as DataFlowEdgeData;
  const kind = data.kind ?? "data";
  return [
    data.label,
    kind,
    data.style ?? (kind === "control" ? "dotted" : "solid"),
    data.secure ?? "none",
    data.direction ?? "forward",
    data.protocol || "",
    data.protocolRef ?? "",
    data.protocolCatalog ? protocolCatalogKey(data.protocolCatalog) : null,
    data.protocolComponent
      ? [
          data.protocolComponent.path,
          data.protocolComponent.title,
          data.protocolComponent.icon,
          data.protocolComponent.description,
        ]
      : null,
    data.schedule || "",
    // DG-119 B: a shared caption draws one mode; equal numbered texts share their index.
    ...(data.labelMode ? [data.labelMode, data.labelIndex ?? null] : []),
    data.step ?? null,
    data.walkthrough?.map((step) => step.number) ?? null,
    // DG-243: the motion `DataFlowEdge` draws, so a still and a moving flow never share.
    motionKey(edge, data, kind),
    data.classes ?? [],
    edge.className ?? "",
    styleKey(edge.style),
  ];
}

/** A route segment shorter than this (flow px) says nothing about its direction. */
const MIN_SEGMENT = 0.5;

type RouteSide = "left" | "right" | "top" | "bottom";

/**
 * DG-316: the side of its `endpoint` box the laid-out route meets, read from the route's
 * segment at that end: a route that arrives travelling right meets the target's left side.
 * `null` without a usable route.
 */
function routeEndSide(
  edge: Edge,
  endpoint: "source" | "target",
): RouteSide | null {
  const points = (edge.data as DataFlowEdgeData | undefined)?.route?.points;
  if (!points || points.length < 2) return null;
  const ordered = endpoint === "source" ? points : [...points].reverse();
  const end = ordered[0]!;
  const next = ordered.find(
    (p) => Math.abs(p.x - end.x) + Math.abs(p.y - end.y) >= MIN_SEGMENT,
  );
  if (!next) return null;
  const dx = next.x - end.x;
  const dy = next.y - end.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? "right" : "left";
  return dy > 0 ? "bottom" : "top";
}

/**
 * DG-316: where a laid-out flow meets its `endpoint` box: the side, and whether its far end
 * lies across the box from that side. A flow from a box on the right that is wrapped round
 * into the left side comes from across; a fan-in from the left does not. `null` without a
 * route (before the layout, a manual layout, the dagre fallback).
 */
export function routeMeeting(
  edge: Edge,
  endpoint: "source" | "target",
): string | null {
  const side = routeEndSide(edge, endpoint);
  if (!side) return null;
  const points = (edge.data as DataFlowEdgeData).route!.points;
  const near = endpoint === "source" ? points[0]! : points[points.length - 1]!;
  const far = endpoint === "source" ? points[points.length - 1]! : points[0]!;
  const delta =
    side === "left" || side === "right" ? far.x - near.x : far.y - near.y;
  const across =
    Math.abs(delta) >= MIN_SEGMENT &&
    (side === "left" || side === "top" ? delta > 0 : delta < 0);
  return across ? `${side}:across` : side;
}

/**
 * DG-316 (GitHub issue 13): the flows of each shared caption whose laid-out routes do not
 * meet the common box at the same place (side, and from that side). Each such flow maps to
 * the place it meets the box; `layoutVisible` lays the diagram out again with these as
 * `apart`, so only flows that run together share a caption. `edges` carry `data.route`.
 */
export function captionsApart(edges: readonly Edge[]): Map<string, string> {
  const byId = new Map(edges.map((edge) => [edge.id, edge]));
  const apart = new Map<string, string>();
  for (const group of new Set(
    groupFlowLabels(edges, { apart: new Map() }).values(),
  )) {
    const places = group.memberIds.map(
      (id) => routeMeeting(byId.get(id)!, group.endpoint) ?? "unrouted",
    );
    if (new Set(places).size < 2) continue;
    group.memberIds.forEach((id, i) => apart.set(id, places[i]!));
  }
  return apart;
}

export interface GroupFlowLabelOptions {
  /**
   * DG-316: where each flow of a split caption meets the common box (`captionsApart`), for
   * the layout passes, which run before the routes exist; flows share only with flows at the
   * same place. Given, it replaces `route.labelApart`, which carries the same value on
   * laid-out edges for the canvas.
   */
  apart?: ReadonlyMap<string, string>;
}

/**
 * Share equal captions at a common source or target port. Greedy disjoint groups avoid
 * joining a chain or diamond into a caption that implies unrelated flows are the same.
 * The largest remaining group wins; ties prefer a target, then stable endpoint/edge IDs.
 * Neither the input edges nor their data are changed, and singletons have no map entry.
 * DG-232: a flow on a lifted crosscut route (`route.crosscut`) joins no group: the drawing
 * flow carries the route's one label itself and the flows it draws show nothing.
 * DG-316: flows the layout found at different places of the common box (`options.apart`, or
 * `route.labelApart` once laid out) share only with flows at the same place, and a flow that
 * writes `shareLabel: false` joins no group.
 */
export function groupFlowLabels(
  edges: readonly Edge[],
  options: GroupFlowLabelOptions = {},
): Map<string, FlowLabelGroup> {
  const candidates = new Map<string, Candidate>();
  for (const edge of edges) {
    const label = edge.data?.label;
    if (
      edge.hidden ||
      edge.type !== FLOW_EDGE_TYPE_KEY ||
      (edge.data as DataFlowEdgeData | undefined)?.route?.crosscut ||
      (edge.data as DataFlowEdgeData | undefined)?.shareLabel === false ||
      typeof label !== "string" ||
      !label.trim()
    ) {
      continue;
    }
    const caption = captionKey(edge);
    // The layout passes its own map, so a route left from an older layout never decides.
    const place =
      (options.apart
        ? options.apart.get(edge.id)
        : (edge.data as DataFlowEdgeData).route?.labelApart) ?? null;
    for (const endpoint of ["target", "source"] as const) {
      const endpointId = edge[endpoint];
      const handle =
        edge[endpoint === "source" ? "sourceHandle" : "targetHandle"] ?? null;
      const inner =
        edge.data?.[endpoint === "source" ? "innerSource" : "innerTarget"] ??
        null;
      const key = JSON.stringify([
        endpoint,
        endpointId,
        handle,
        inner,
        caption,
        place,
      ]);
      const existing = candidates.get(key);
      if (existing) existing.memberIds.push(edge.id);
      else
        candidates.set(key, {
          key,
          endpoint,
          endpointId,
          handle,
          memberIds: [edge.id],
        });
    }
  }

  const result = new Map<string, FlowLabelGroup>();
  let remaining = [...candidates.values()];
  while (remaining.length) {
    remaining = remaining
      .map((candidate) => ({
        ...candidate,
        memberIds: candidate.memberIds
          .filter((id) => !result.has(id))
          .sort(compare),
      }))
      .filter((candidate) => candidate.memberIds.length > 1)
      .sort(
        (a, b) =>
          b.memberIds.length - a.memberIds.length ||
          (a.endpoint === b.endpoint ? 0 : a.endpoint === "target" ? -1 : 1) ||
          compare(a.key, b.key),
      );
    const next = remaining.shift();
    if (!next) break;
    const group: FlowLabelGroup = {
      ownerId: next.memberIds[0]!,
      memberIds: next.memberIds,
      endpoint: next.endpoint,
      endpointId: next.endpointId,
      handle: next.handle,
    };
    for (const id of group.memberIds) result.set(id, group);
  }
  return result;
}
