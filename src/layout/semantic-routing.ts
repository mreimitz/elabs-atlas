import type { Edge, Node } from "../compat/flow";
import type {
  DataFlowEdgeRoute,
  RoutePoint,
} from "../edges/data-flow-edge-data";
import {
  disclosureRouteIsClear,
  routeDisclosureEdge,
} from "./disclosure-routing";
import type { ElkRouting, RoutingHandle } from "./run-elk";

/**
 * Remove virtual routing proxies and route to the actual authored ports after composition.
 * ELK routes an edge across a separately laid-out zone's border through hierarchical ports
 * (`decorateElkGraph`), end to end; a route that stops at a lifted zone (`route.via`) only
 * comes from `runElk`'s fallback, and is redrawn here like a missing or colliding one.
 */
export function repairSemanticRoutes(
  nodes: Node[],
  edges: Edge[],
  routes: ReadonlyMap<string, DataFlowEdgeRoute>,
  routing: Pick<ElkRouting, "labels" | "handles">,
  /**
   * Routes to draw again even though they are clear: ELK drew them round a border that the
   * compaction (`compaction.ts`) moved since. The old route stands if no new one can be drawn.
   */
  stale: ReadonlySet<string> = new Set(),
) {
  const current = new Map(nodes.map((n) => [n.id, n]));
  const result = new Map<string, DataFlowEdgeRoute>();
  const labels: { x: number; y: number; width: number; height: number }[] = [];
  const endpoint = (
    id: string,
    handle: RoutingHandle | undefined,
    target: boolean,
  ) => {
    const node = current.get(id)!;
    let x = node.position.x,
      y = node.position.y;
    for (
      let p = current.get(node.parentId ?? "");
      p;
      p = current.get(p.parentId ?? "")
    ) {
      x += p.position.x;
      y += p.position.y;
    }
    const width = node.width ?? node.measured?.width ?? 0,
      height = node.height ?? node.measured?.height ?? 0;
    const side =
      typeof handle === "object"
        ? handle.side
        : (handle ?? (target ? "left" : "right"));
    const p =
      typeof handle === "object"
        ? { x: x + handle.x, y: y + handle.y }
        : {
            x: x + (side === "left" ? 0 : side === "right" ? width : width / 2),
            y:
              y +
              (side === "top" ? 0 : side === "bottom" ? height : height / 2),
          };
    const stub: RoutePoint = {
      x: p.x + (side === "left" ? -24 : side === "right" ? 24 : 0),
      y: p.y + (side === "top" ? -24 : side === "bottom" ? 24 : 0),
    };
    return { p, stub };
  };
  // Reserve usable ELK labels first; repair only connections whose routes used a proxy
  // or whose geometry crosses another box. All coordinates are already absolute.
  const pending: Edge[] = [];
  for (const edge of edges) {
    const route = routes.get(edge.id);
    const handles = routing.handles.get(edge.id);
    const matches = (
      id: string,
      handle: RoutingHandle | undefined,
      point: RoutePoint | undefined,
      target: boolean,
    ) => {
      if (!point) return false;
      if (current.get(id)?.type === "arch/zone") return true;
      const wanted = endpoint(id, handle, target).p;
      return Math.hypot(wanted.x - point.x, wanted.y - point.y) < 1;
    };
    if (
      route &&
      !route.via &&
      !stale.has(edge.id) &&
      matches(edge.source, handles?.source, route.points[0], false) &&
      matches(edge.target, handles?.target, route.points.at(-1), true) &&
      disclosureRouteIsClear(edge, route, current, labels)
    ) {
      result.set(edge.id, route);
      if (route.label) labels.push(route.label);
    } else pending.push(edge);
  }
  for (const edge of pending) {
    const handles = routing.handles.get(edge.id);
    const source = endpoint(edge.source, handles?.source, false),
      target = endpoint(edge.target, handles?.target, true);
    // DG-119 E: a reserve (`labelReserve`) is room, not a label to route round.
    const held = routing.labels.get(edge.id);
    const size = held?.reserve ? undefined : held;
    const seed: DataFlowEdgeRoute = {
      points: [source.p, source.stub, target.stub, target.p],
      ...(size
        ? { label: { x: 0, y: 0, width: size.width, height: size.height } }
        : {}),
    };
    const repaired = routeDisclosureEdge(
      { ...edge, data: { ...edge.data, route: seed } },
      current,
      current,
      labels,
      { portStub: 12, preserveDeployment: true, captionDetours: true },
    );
    if (repaired && (!size || repaired.label)) result.set(edge.id, repaired);
    else {
      // A valid real-zone ELK route is still preferable to a dangling virtual endpoint.
      const original = routes.get(edge.id);
      if (
        original &&
        (!original.via?.source || current.has(original.via.source)) &&
        (!original.via?.target || current.has(original.via.target))
      )
        result.set(edge.id, original);
    }
  }
  return result;
}
