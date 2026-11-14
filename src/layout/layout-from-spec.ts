import {
  planSemanticLayout,
  dissolveSemanticGroups,
  crossDirection,
  heldBands,
  heldStages,
  stretched,
  type PeerBand,
  type StagePad,
  type StagePlan,
} from "./semantic-layout";
import {
  LAYOUT_RULES,
  planArchitectureLayout,
  zoneDirections,
  type LayoutPlanTrace,
} from "./layout-plan";
import type { SequenceLayout } from "../spec/flow-spec/sequence";
import type { ProcessLayout } from "../spec/flow-spec/process-layout";
import type { ErdLayout } from "../spec/flow-spec/erd-layout"; // DG-95
import type { ErdArrangement, ErdDetail } from "../spec/flow-spec/erd"; // DG-95
import type {
  TreeLayout,
  TreeLayoutVariant,
} from "../spec/flow-spec/tree-layout"; // DG-96
import { compactLayout } from "./compaction";
import { withRouteHops } from "./route-hops";
import {
  crosscutLifts,
  crosscutRoutes,
  estimateCrosscutLabel,
  stretchCrosscuts,
} from "./crosscut";
import { tidyRoutes } from "./route-tidy";
import { repairSemanticRoutes } from "./semantic-routing";
import { collapseGroup, type Edge, type Node } from "../compat/flow";
import {
  FLOW_EDGE_TYPE_KEY,
  type DataFlowEdgeData,
  type DataFlowEdgeRoute,
} from "../edges/data-flow-edge-data";
import {
  captionsApart,
  groupFlowLabels,
  routeMeeting,
} from "../edges/group-flow-labels";
import { labelInk, measureLabelCluster } from "../edges/edge-label-size";
import { floatsOnZone } from "../edges/zone-endpoint";
import { isZoneNode, ZONE_HEADER_HEIGHT } from "../nodes/zone-data";
import {
  labelPlacementOf,
  labelReserve,
  placeLabels,
  type LabelPlacementOutcome,
  type LabelPlacementRequest,
} from "./label-placement";
import {
  labelOverlaps,
  layoutGeometry,
  routeMetrics,
  type MetricNode,
} from "./layout-metrics";
import {
  fitZones,
  floorRun,
  keepFloors,
  zoneFloorsOf,
  type ZoneFloors,
} from "../nodes/use-zone-autofit";
import { ARCH_DEFINITIONS } from "../spec/compile/arch-definitions";
import { pickPort } from "../spec/flow-spec";
import { compositeHandle } from "../spec/compose/ports";
import { placeNotesBeside } from "./place-notes";
import {
  RANK_SPACING,
  runElk,
  type DiagramDirection,
  type ElkRouting,
  type RoutingHandle,
  type HandleAnchors,
} from "./run-elk";
import { zoneHeaderMinWidth } from "./zone-header-width";

export interface DiagramLayoutOptions {
  direction: DiagramDirection;
  /** Note id → the node or zone it annotates (DG-10 `view.noteAnchors`). */
  noteAnchors: Readonly<Record<string, string>>;
  /** Actual React Flow handle centers; named composite rows are not side midpoints. */
  handleAnchors?: HandleAnchors;
  /** DG-92: the sequence lens the `sequence` family draws (`compact` leaves out returns and bars). */
  sequenceLens?: "full" | "compact";
  /**
   * DG-95: the ERD family's view: the detail drawn (the view-mode switch, else the authored
   * `detail`), the arrangement and the star's centre, from `ErdCompileView`. Absent: defaults
   * (`columns`, `layered`, none). Every other family ignores it.
   */
  erd?: { detail?: ErdDetail; arrangement?: ErdArrangement; center?: string };
  /**
   * DG-96 T3: the tree family's variant (`TreeCompileView.variant`): `tidy` (layered along
   * `direction`) or `radial`. Absent: `tidy`. Every other family ignores it.
   */
  treeVariant?: TreeLayoutVariant;
  /**
   * DG-117: measures an edge's label cluster for ELK in place of `measureLabelCluster` (a DOM
   * probe with a no-DOM fallback), so a Node caller can inject an estimate. Same contract:
   * `groupSize` is the number of flows sharing one caption; `undefined` means no label box.
   * Absent: `measureLabelCluster`. Only the `layered` family's ELK path reads it.
   */
  measureLabel?: (
    data: DataFlowEdgeData,
    groupSize?: number,
  ) => LabelSize | undefined;
}

/** An edge label cluster's box, as ELK reserves it. */
export interface LabelSize {
  width: number;
  height: number;
}

export interface DiagramLayoutResult {
  nodes: Node[];
  edges: Edge[];
  /** `"dagre"`: ELK failed and flow fell back — treat as a failed layout. `"none"`: manual. */
  engine: "elk" | "dagre" | "none";
  ms: number;
  /** DG-92: the `sequence` family's sheets, size and geometry. Absent for every other family. */
  sequence?: SequenceLayout;
  /** DG-94: the `swimlane-layered` family's whole process layout. Absent for every other family. */
  process?: ProcessLayout;
  /** DG-95: the `erd` family's whole layout (export sizing and checks). Absent for every other family. */
  erd?: ErdLayout;
  /** DG-96: the `tree` family's whole layout (export sizing, story framing and checks). Absent for every other family. */
  tree?: TreeLayout;
  /**
   * DG-95 E5 refine 2: set when the family's `prepare` gave up waiting for a web face; resolves
   * when it has loaded, and the pane lays the scene out once more.
   */
  late?: Promise<void>;
  /**
   * Peer bands (`peerBands`): zone id → the extent ELK gave a band member along its parent's
   * flow (`width` in LR, `height` in TB). DG-06's auto-fit keeps a zone at least this large, as
   * it keeps the header width, so the equal bands survive it. Only the auto layout of the
   * `layered` family sets it; `layoutManual` and every other family leave it out.
   */
  zoneFloors?: ZoneFloors;
  /**
   * DG-117: the plan trace of the layout that produced this geometry (`planArchitectureLayout`):
   * zone id (`LAYOUT_PLAN_ROOT` for the diagram) → the rules that fired. Set by the `layered`
   * family's auto layout (the last pass when zones fold) and by `lane-grid` (region id → the
   * defaults and written fields applied); absent elsewhere.
   */
  plan?: LayoutPlanTrace;
  /** DG-117: edge id → the label box ELK reserved for it (the `layered` family's auto layout). */
  labelSizes?: Record<string, LabelSize>;
}

const depthOf = (node: Node, byId: ReadonlyMap<string, Node>): number => {
  let depth = 0;
  for (let p = node.parentId; p !== undefined; p = byId.get(p)?.parentId)
    depth += 1;
  return depth;
};

/**
 * Handles follow the direction of the innermost zone that holds both ends: an edge inside
 * a `direction: TB` zone leaves from the bottom port and enters on top, when both node
 * types have those ports (DG-10 `pickPort`). Group proxy edges (no handles) stay as they are.
 * DG-316: a flow in `turned` (a two-way flow the first layout pass wrapped round a box,
 * `turnedFlows`) takes the reverse ports, as a `direction: back` flow does, so it runs
 * against the layout direction and meets each box on the side facing its other end.
 */
export function followZoneDirection(
  nodes: readonly Node[],
  edges: Edge[],
  root: DiagramDirection,
  turned: ReadonlySet<string> = new Set(),
): Edge[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const own = zoneDirections(nodes, root);
  const support = planSemanticLayout(nodes, edges, root).supports;
  const chain = (id: string): string[] => {
    const out: string[] = [];
    for (
      let p = byId.get(id)?.parentId;
      p !== undefined;
      p = byId.get(p)?.parentId
    )
      out.push(p);
    return out;
  };
  return edges.map((edge) => {
    if (edge.sourceHandle == null || edge.targetHandle == null) return edge;
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source?.type || !target?.type) return edge;
    const targetChain = new Set(chain(edge.target));
    const common = chain(edge.source).filter((zone) => targetChain.has(zone));
    let direction =
      common.map((zone) => own.get(zone)).find((d) => d !== undefined) ?? root;
    const sourceChain = [source.id, ...chain(source.id)];
    const targetIds = [target.id, ...chain(target.id)];
    const sourceSupports = sourceChain.some((id) =>
      support.get(id)?.some((t) => targetIds.includes(t)),
    );
    const targetSupports = targetIds.some((id) =>
      support.get(id)?.some((t) => sourceChain.includes(t)),
    );
    if (sourceSupports || targetSupports) direction = crossDirection(direction);
    const backward =
      sourceSupports ||
      (!targetSupports &&
        (edge.data?.direction === "back" || turned.has(edge.id)));
    const choose = (node: Node, want: "input" | "output") => {
      const definition = ARCH_DEFINITIONS.get(node.type!);
      if (backward) {
        const vertical = direction === "TB";
        const key =
          want === "output"
            ? vertical
              ? "reverse-top"
              : "reverse-in"
            : vertical
              ? "reverse-bottom"
              : "reverse-out";
        if (definition?.targets?.[key]) return key;
        const sideKey = want === "output" ? "reverse-in" : "reverse-out";
        if (definition?.targets?.[sideKey]) return sideKey;
      }
      return pickPort(definition, want, direction);
    };
    const out = choose(source, "output");
    const inn = choose(target, "input");
    if (out === undefined || inn === undefined) return edge;
    const sourceHandle =
      compositeHandle(source, edge.data?.innerSource, "out") ?? `out:${out}`;
    const targetHandle =
      compositeHandle(target, edge.data?.innerTarget, "in") ?? `in:${inn}`;
    return sourceHandle === edge.sourceHandle &&
      targetHandle === edge.targetHandle
      ? edge
      : { ...edge, sourceHandle, targetHandle };
  });
}

/**
 * The side of `node` a handle sits on, from the arch definitions (the same table `pickPort`
 * reads). No handle id (a collapse proxy edge) → the first port of that direction, which is
 * the handle React Flow falls back to (each node renders its ports in definition order).
 */
function handleSide(
  node: Node | undefined,
  handle: string | null | undefined,
  want: "input" | "output",
  anchors?: HandleAnchors,
): RoutingHandle | undefined {
  const measured =
    node && handle ? anchors?.get(node.id)?.get(handle) : undefined;
  if (measured) return measured;
  // Named rows remain on their labeled left/right sides in either layout direction.
  if (
    node?.type === "arch/composite" &&
    handle?.startsWith(`${want === "input" ? "in" : "out"}:inner:`)
  )
    return want === "input" ? "left" : "right";
  const ports = Object.entries(
    ARCH_DEFINITIONS.get(node?.type ?? "")?.targets ?? {},
  ).filter(([, port]) => port.direction === want);
  const key = handle?.slice(handle.indexOf(":") + 1);
  return (handle == null ? ports[0] : ports.find(([name]) => name === key))?.[1]
    .side;
}

/**
 * Wave-2 review M2: ELK's labels and ports for the visible edges, with the handles they
 * will be drawn with (`followZoneDirection` runs here, before the layout, so a port and its
 * rendered handle agree). A zone end that floats on the border (`data.floating`) gets no
 * port: ELK attaches it to the border and `DataFlowEdge` accepts any border point.
 */
function edgeRouting(
  shown: readonly Node[],
  edges: readonly Edge[],
  direction: DiagramDirection,
  anchors?: HandleAnchors,
  measureLabel: DiagramLayoutOptions["measureLabel"] = measureLabelCluster,
  apart: ReadonlyMap<string, string> = new Map(),
  turned: ReadonlySet<string> = new Set(),
): Pick<ElkRouting, "labels" | "handles"> & {
  deferred: Map<string, DeferredLabel>;
} {
  const byId = new Map(shown.map((node) => [node.id, node]));
  const labels = new Map<
    string,
    {
      width: number;
      height: number;
      placement?: "HEAD" | "TAIL";
      reserve?: true;
    }
  >();
  // DG-119 E: the direction of the run a flow is laid out in, the nearest written direction
  // of a zone holding both ends (as `followZoneDirection`), else the diagram's.
  const own = zoneDirections(shown, direction);
  const zonesOf = (id: string) => {
    const out: string[] = [];
    let p = byId.get(id)?.parentId;
    while (p !== undefined) {
      out.push(p);
      p = byId.get(p)?.parentId;
    }
    return out;
  };
  const flowDirection = (edge: Edge): DiagramDirection => {
    const target = new Set(zonesOf(edge.target));
    return (
      zonesOf(edge.source)
        .filter((zone) => target.has(zone))
        .map((zone) => own.get(zone))
        .find((d) => d !== undefined) ?? direction
    );
  };
  const handles = new Map<
    string,
    { source?: RoutingHandle; target?: RoutingHandle }
  >();
  const deferred = new Map<string, DeferredLabel>();
  const directed = followZoneDirection(shown, [...edges], direction, turned);
  const groups = groupFlowLabels(directed, { apart });
  for (const edge of directed) {
    if (edge.type !== FLOW_EDGE_TYPE_KEY) continue;
    const data = (edge.data ?? {}) as DataFlowEdgeData;
    const group = groups.get(edge.id);
    const size =
      !group || group.ownerId === edge.id
        ? measureLabel(data, group?.memberIds.length)
        : undefined;
    // DG-119 C: a `beside` or `turn` label (`beside` is the default since DG-119 E) gets no
    // box in ELK; `placeDeferredLabels` places it after the layout. DG-119 E: ELK holds a
    // thin reserve for it instead (`labelReserve`), so its layer gap has room for it. A shared
    // caption stays ELK's, at the common port.
    const placement = labelPlacementOf(data);
    if (size && placement !== "center" && !group) {
      deferred.set(edge.id, { placement, size, data });
      const flow = flowDirection(edge);
      const along = labelReserve(
        { ...size, ink: labelInk(data, size) },
        flow,
        RANK_SPACING[flow],
      );
      labels.set(edge.id, {
        width: flow === "LR" ? along : 0,
        height: flow === "LR" ? 0 : along,
        reserve: true,
      });
    } else if (size)
      labels.set(edge.id, {
        ...size,
        // The shared caption belongs at the common port, not on the owner's branch.
        placement: group
          ? group.endpoint === "target"
            ? "HEAD"
            : "TAIL"
          : undefined,
      });
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    const floats = (node: Node | undefined) =>
      floatsOnZone(data) && node !== undefined && isZoneNode(node);
    handles.set(edge.id, {
      source: floats(source)
        ? undefined
        : handleSide(source, edge.sourceHandle, "output", anchors),
      target: floats(target)
        ? undefined
        : handleSide(target, edge.targetHandle, "input", anchors),
    });
  }
  return { labels, handles, deferred };
}

/** DG-119 C: a `beside` or `turn` label left out of ELK, to place after the layout. */
interface DeferredLabel {
  placement: "beside" | "turn";
  size: LabelSize;
  data: DataFlowEdgeData;
}

/**
 * DG-119 C: place every deferred label next to its route (`placeLabels`) against the laid-out
 * scene: visible leaf boxes, expanded zones (border and `ZONE_HEADER_HEIGHT` header strip),
 * ELK's label boxes and every route. A flow that falls back to `numbered` gets the index any
 * flow with the same text already has, else the next free one, in flow order; its size is
 * measured as a numbered cluster by the same `measureLabel` (DOM probe or estimate) that
 * sized the label, so the browser and the layout report agree.
 */
function placeDeferredLabels(
  nodes: readonly Node[],
  edges: readonly Edge[],
  routes: ReadonlyMap<string, DataFlowEdgeRoute>,
  deferred: ReadonlyMap<string, DeferredLabel>,
  measureLabel: NonNullable<DiagramLayoutOptions["measureLabel"]>,
): {
  routes: ReadonlyMap<string, DataFlowEdgeRoute>;
  outcomes: LabelPlacementOutcome[];
} {
  if (deferred.size === 0) return { routes, outcomes: [] };
  const geo = layoutGeometry(nodes as unknown as MetricNode[]);
  const parents = new Set(
    geo.visible.map((n) => n.parentId).filter((id) => id !== undefined),
  );
  const asBox = (id: string) => {
    const b = geo.box(id);
    return { id, x: b.x, y: b.y, width: b.w, height: b.h };
  };
  const scene = {
    nodes: geo.leaves.map((n) => asBox(n.id)),
    zones: geo.visible
      .filter((n) => n.type === "arch/zone" && parents.has(n.id))
      .map((n) => ({ ...asBox(n.id), header: ZONE_HEADER_HEIGHT })),
    labels: [...routes]
      .filter(([id, route]) => route.label && !deferred.has(id))
      .map(([id, route]) => ({ id, ...route.label! })),
    routes: [...routes].map(([id, route]) => ({ id, points: route.points })),
  };
  // Indices the compiler already gave (`labelMode: numbered`), by text.
  const indexOf = new Map<string, number>();
  let last = 0;
  for (const edge of edges) {
    const data = (edge.data ?? {}) as DataFlowEdgeData;
    if (data.labelMode !== "numbered" || data.labelIndex === undefined)
      continue;
    if (data.label) indexOf.set(data.label, data.labelIndex);
    last = Math.max(last, data.labelIndex);
  }
  const given = new Map<string, number>();
  const requests: LabelPlacementRequest[] = [];
  for (const edge of edges) {
    const want = deferred.get(edge.id);
    const route = routes.get(edge.id);
    if (!want || !route || route.points.length < 2) continue;
    const { data } = want;
    requests.push({
      id: edge.id,
      placement: want.placement,
      size: { ...want.size, ink: labelInk(data, want.size) },
      points: route.points,
      numberedSize: () => {
        const label = data.label?.trim() ? data.label : undefined;
        if (!label) return undefined;
        const index = indexOf.get(label) ?? ++last;
        indexOf.set(label, index);
        given.set(edge.id, index);
        const numbered: DataFlowEdgeData = {
          ...data,
          labelMode: "numbered",
          labelIndex: index,
        };
        const size = measureLabel(numbered, 1) ?? want.size;
        return { ...size, ink: labelInk(numbered, size) };
      },
    });
  }
  const outcomes = placeLabels(requests, scene);
  const placed = new Map(routes);
  for (const o of outcomes) {
    const index = o.applied === "numbered" ? given.get(o.id) : undefined;
    placed.set(o.id, {
      ...routes.get(o.id)!,
      label: o.box,
      labelInk: o.ink,
      labelPlaced: o.applied,
      ...(index !== undefined ? { labelIndex: index } : {}),
    });
  }
  return { routes: placed, outcomes };
}

/**
 * Each edge with ELK's route in `data.route`, or without one when ELK did not route it
 * (hidden, lifted to a separate zone, manual layout) — a route from an older layout would
 * not match the new boxes.
 */
function withRoutes(
  edges: Edge[],
  routes: ReadonlyMap<string, DataFlowEdgeRoute>,
): Edge[] {
  return edges.map((edge) => {
    const route = routes.get(edge.id);
    // DG-119 C: a `beside`/`turn` label that fell back is drawn and listed as `numbered`.
    if (route?.labelPlaced === "numbered" && route.labelIndex !== undefined)
      return {
        ...edge,
        data: {
          ...edge.data,
          route,
          labelMode: "numbered",
          labelIndex: route.labelIndex,
        },
      };
    if (route) return { ...edge, data: { ...edge.data, route } };
    if (!edge.data || !("route" in edge.data)) return edge;
    const { route: _stale, ...data } = edge.data;
    return { ...edge, data };
  });
}

/**
 * One ELK pass over what is VISIBLE: hidden nodes and edges are left out, a collapsed zone
 * is a leaf (its `width`/`height` from `collapseGroup`, 220×48, widened to its header's
 * minimum — wave-2 review M5; `measured` still holds the expanded size until React Flow
 * re-measures), a zone is a group only while it has a visible child (at least as wide as its
 * header), and annotation space is reserved before ranking the main flow.
 */
/**
 * A compaction that costs a label its place (it falls back to numbered) stands only when it
 * saves at least this share of the extent across the flow.
 */
const COMPACTION_LABEL_TRADE = 0.2;

interface VisibleLayout {
  nodes: Node[];
  engine: "elk" | "dagre";
  ms: number;
  routes: ReadonlyMap<string, DataFlowEdgeRoute>;
  zoneFloors: ZoneFloors;
  plan: LayoutPlanTrace;
  labelSizes: Record<string, LabelSize>;
  /** DG-316: the two-way flows laid out on reverse ports (`followZoneDirection`). */
  turned: ReadonlySet<string>;
}

/**
 * DG-316 (GitHub issue 13): the two-way flows (`direction: both`) whose laid-out route meets
 * one of its boxes from across it: the layout ran it in the written order, so it left or
 * entered on the side facing away from its other end and wrapped round the box. A two-way
 * flow has no direction of its own, so the next pass runs it the other way. `edges` carry
 * `data.route`.
 */
export function turnedFlows(edges: readonly Edge[]): Set<string> {
  const turned = new Set<string>();
  for (const edge of edges) {
    const data = edge.data as DataFlowEdgeData | undefined;
    if (
      edge.type !== FLOW_EDGE_TYPE_KEY ||
      data?.direction !== "both" ||
      data.route?.crosscut ||
      edge.sourceHandle == null ||
      edge.targetHandle == null
    )
      continue;
    if (
      routeMeeting(edge, "source")?.endsWith(":across") ||
      routeMeeting(edge, "target")?.endsWith(":across")
    )
      turned.add(edge.id);
  }
  return turned;
}

/**
 * DG-316 (GitHub issue 13): the layout reads its own routes once and lays the visible scene
 * out again when they show one of two things. A two-way flow that wrapped round a box
 * (`turnedFlows`) runs the other way, so it meets each box on the side facing its other end.
 * Equal captions are shared before the routes exist, at a common box; flows of a shared
 * caption that meet that box at different places (`captionsApart`: another side, or from
 * across it) then share only with flows at their own place, so every caption gets the room
 * and position its own flows need, and the routes record the place (`route.labelApart`) so
 * the canvas groups the same way. At most three passes; a diagram that needs neither is one.
 */
async function layoutVisible(
  nodes: Node[],
  edges: Edge[],
  options: DiagramLayoutOptions,
): Promise<VisibleLayout> {
  const routed = (layout: VisibleLayout) =>
    withRoutes(
      followZoneDirection(
        layout.nodes,
        edges,
        options.direction,
        layout.turned,
      ),
      layout.routes,
    );
  const first = await layoutVisiblePass(
    nodes,
    edges,
    options,
    new Map(),
    new Set(),
  );
  if (first.engine !== "elk") return first;
  let ms = first.ms;
  let layout = first;
  const turned = turnedFlows(routed(first));
  if (turned.size > 0) {
    const next = await layoutVisiblePass(
      nodes,
      edges,
      options,
      new Map(),
      turned,
    );
    // Dagre (ELK failed) has no routes to draw the turned ports with.
    if (next.engine === "elk") {
      layout = next;
      ms += next.ms;
    }
  }
  const apart = captionsApart(routed(layout));
  if (apart.size > 0) {
    const next = await layoutVisiblePass(
      nodes,
      edges,
      options,
      apart,
      layout.turned,
    );
    if (next.engine === "elk") {
      const routes = new Map(next.routes);
      for (const [id, place] of apart) {
        const route = routes.get(id);
        if (route) routes.set(id, { ...route, labelApart: place });
      }
      layout = { ...next, routes };
      ms += next.ms;
    }
  }
  return { ...layout, ms };
}

async function layoutVisiblePass(
  nodes: Node[],
  edges: Edge[],
  options: DiagramLayoutOptions,
  apart: ReadonlyMap<string, string>,
  turned: ReadonlySet<string>,
): Promise<VisibleLayout> {
  const started = performance.now();
  const originalShown = nodes.filter((node) => !node.hidden);
  const layoutPlan = planArchitectureLayout(nodes, edges, {
    direction: options.direction,
    noteAnchors: options.noteAnchors,
    collapsedHeaderWidth: (zone, _byId, count) =>
      isZoneNode(zone)
        ? zoneHeaderMinWidth({
            data: zone.data,
            collapsed: true,
            count,
          })
        : 0,
  });
  const {
    nodes: shown,
    annotations,
    semantic,
    virtual,
    composition,
    chipWidth,
    zoneDirection,
  } = layoutPlan.constraints;
  const visible = new Set(shown.map((node) => node.id));
  const shownById = new Map(shown.map((node) => [node.id, node]));
  const children = new Map<string, string[]>();
  for (const node of shown) {
    if (node.parentId === undefined || !visible.has(node.parentId)) continue;
    children.set(node.parentId, [
      ...(children.get(node.parentId) ?? []),
      node.id,
    ]);
  }
  const groups = shown
    .filter(
      (node) =>
        isZoneNode(node) && !node.data.collapsed && children.has(node.id),
    )
    .map((zone) => ({ id: zone.id, children: children.get(zone.id) ?? [] }));
  const visibleEdges = edges.filter(
    (edge) =>
      !edge.hidden && visible.has(edge.source) && visible.has(edge.target),
  );
  // DG-232: flows lifted to a crosscut bar never reach ELK, the repair, the tidy pass or the
  // label placement: `crosscutRoutes` draws each lift once the boxes are final.
  const crosscuts = semantic.decisions.crosscuts ?? [];
  const lifts = crosscutLifts(originalShown, visibleEdges, crosscuts);
  const lifted = new Set(lifts.flatMap((lift) => lift.flows));
  const shownEdges = lifted.size
    ? visibleEdges.filter((edge) => !lifted.has(edge.id))
    : visibleEdges;
  const layoutEdges = shownEdges;
  const zoneMinWidth = new Map(
    groups.map(({ id }) => {
      const zone = shownById.get(id)!;
      const data = isZoneNode(zone) ? zone.data : undefined;
      const width = data
        ? zoneHeaderMinWidth({
            data,
            collapsed: false,
          })
        : 0;
      return [id, width] as const;
    }),
  );

  const { deferred, ...routing } = edgeRouting(
    originalShown,
    shownEdges,
    options.direction,
    options.handleAnchors,
    options.measureLabel,
    apart,
    turned,
  );
  const layoutHandles = annotations.active
    ? new Map(
        shownEdges.map((edge) => {
          const handles = routing.handles.get(edge.id);
          return [
            edge.id,
            {
              source: annotations.layoutHandle(edge.source, handles?.source),
              target: annotations.layoutHandle(edge.target, handles?.target),
            },
          ];
        }),
      )
    : routing.handles;
  const shownParent = new Map(shown.map((node) => [node.id, node.parentId]));
  const elk = (
    bands: readonly PeerBand[],
    pads: ReadonlyMap<string, StagePad> = new Map(),
  ) => {
    const minWidth = new Map(zoneMinWidth);
    const minHeight = new Map<string, number>();
    const align = new Map<string, "LEFT" | "TOP">();
    for (const band of bands) {
      const sized = new Set(stretched(band));
      for (const id of band.ids) {
        // DG-120: a single-rank member of an automatic band (`PeerBand.own`) keeps its own
        // extent; it only keeps to the band's leading border.
        if (sized.has(id)) {
          if (band.axis === "width")
            minWidth.set(id, Math.max(minWidth.get(id) ?? 0, band.extent));
          else minHeight.set(id, band.extent);
        }
        // A member with a note of its own sits in a layout-only envelope (`noteEnvelopes`):
        // the envelope is what shares the parent's layer, so it keeps to the edge as well.
        for (
          let wrapper: string | undefined = id;
          wrapper !== undefined && (wrapper === id || virtual.has(wrapper));
          wrapper = shownParent.get(wrapper)
        )
          align.set(wrapper, band.axis === "width" ? "LEFT" : "TOP");
      }
    }
    return runElk(shown, layoutEdges, {
      direction: options.direction,
      zoneDirection,
      composition,
      virtualGroups: virtual,
      groups,
      // DG-122 C acts; DG-233 root stages (which switch acts off) take the same partitions.
      actPartitions:
        semantic.decisions.stages?.partitions ??
        semantic.decisions.acts?.partitions,
      reverse: turned,
      routing: {
        ...routing,
        handles: layoutHandles,
        zoneMinWidth: minWidth,
        zoneMinHeight: minHeight,
        zoneAlign: align,
        ...(pads.size ? { stagePads: pads } : {}),
      },
    });
  };
  let result = await elk([]);
  const groupIds = new Set(groups.map((group) => group.id));
  // Peer bands (`peerBands`): stacked zone peers get one extent along the flow and one
  // leading border, from a second ELK pass with that extent as their minimum size, kept to
  // the leading edge of their layer, so every route and label is still ELK's own for the
  // final boxes. Automatic ones (no flow joins them; no arrangement, or `parallel` by
  // default) and written ones (`peers: equal | compare`, under any arrangement, DG-120). A
  // single-rank member of an automatic band keeps its own extent (`PeerBand.own`). A parent a
  // support tier regrouped keeps its layout. Only when the first pass left their extents or
  // leading borders unequal.
  const bands =
    result.engine === "elk"
      ? layoutPlan.proposeBands(result.nodes, shownEdges, groupIds)
      : [];
  const banded = new Map<
    string,
    { axis: "width" | "height"; extent: number; ids: readonly string[] }
  >();
  const held = new Set<PeerBand>();
  let stageOutcomes: Parameters<typeof layoutPlan.recordStages>[0] = [];
  // Each pass is checked (`heldBands`): a band ELK no longer stacks, or did not size alike, is
  // dropped and the others are laid out once more; with none left, the first pass stands.
  for (let pending = bands; pending.length;) {
    const next = await elk(pending);
    if (next.engine !== "elk") break;
    const kept = heldBands(
      dissolveSemanticGroups(next.nodes, annotations.main, virtual),
      pending,
    );
    if (kept.length === pending.length) {
      result = next;
      const laid = new Map(result.nodes.map((node) => [node.id, node]));
      for (const band of kept) {
        held.add(band);
        const { axis, ids } = band;
        const sized = stretched(band);
        const extent = Math.max(
          0,
          ...sized.map((id) => laid.get(id)?.[axis] ?? 0),
        );
        for (const id of sized) banded.set(id, { axis, extent, ids });
      }
      break;
    }
    pending = kept;
  }
  // DG-120 B: stage columns for `peers: compare` (`stageColumns`). From the layout the band
  // passes kept, each compared sibling's ranks are mapped onto shared columns; one more pass
  // pads each rank member (`ElkRouting.stagePads`) so it sits centred in its column, every
  // route and label still ELK's own. Its bands are the held ones with each compare band
  // raised to the padded extent (`StagePlan.extent`), plus one for a compare set the first
  // pass had already given one extent (no band then). Kept only when every column's centres
  // agree within 1 px and every band holds (`heldStages`, `heldBands`); else that pass is
  // dropped and the compare zones keep one extent without stage columns.
  const heldList = bands.filter((band) => held.has(band));
  const stagePlans: StagePlan[] =
    result.engine === "elk"
      ? layoutPlan.proposeStages(result.nodes, heldList)
      : [];
  if (stagePlans.length) {
    const same = (a: readonly string[], b: readonly string[]) =>
      a.length === b.length && a.every((id, i) => id === b[i]);
    const stageBands: PeerBand[] = [
      ...heldList.map((band) => {
        const plan = stagePlans.find((p) => same(p.ids, band.ids));
        return plan
          ? { ...band, extent: Math.max(band.extent, plan.extent) }
          : band;
      }),
      ...stagePlans
        .filter((plan) => !heldList.some((band) => same(plan.ids, band.ids)))
        .map((plan): PeerBand => ({
          axis: plan.axis,
          ids: plan.ids,
          extent: plan.extent,
          source: "compare",
          own: [],
        })),
    ];
    const pads = new Map<string, StagePad>();
    for (const plan of stagePlans)
      for (const [id, pad] of plan.pads) {
        // The ELK node that sits in the sibling's layer: a member with a note of its own
        // sits in a layout-only envelope (`noteEnvelopes`), which takes the pad.
        let member = id;
        while (virtual.has(shownParent.get(member) ?? ""))
          member = shownParent.get(member)!;
        pads.set(member, pad);
      }
    const next = await elk(stageBands, pads);
    const laid =
      next.engine === "elk"
        ? dissolveSemanticGroups(next.nodes, annotations.main, virtual)
        : [];
    const outcomes = stagePlans.map((plan) => {
      const { held: kept, centres } = heldStages(laid, plan);
      return {
        plan,
        held: kept,
        centres: centres.map((column) => Object.values(column)[0] ?? 0),
      };
    });
    const ok =
      next.engine === "elk" &&
      outcomes.every((o) => o.held) &&
      heldBands(laid, stageBands).length === stageBands.length;
    if (ok) {
      result = next;
      const placed = new Map(result.nodes.map((node) => [node.id, node]));
      for (const band of stageBands) {
        const { axis, ids } = band;
        const sized = stretched(band);
        const extent = Math.max(
          0,
          ...sized.map((id) => placed.get(id)?.[axis] ?? 0),
        );
        for (const id of sized) banded.set(id, { axis, extent, ids });
      }
    }
    // Recorded after the bands (below), so the trace reads band, then stages.
    stageOutcomes = outcomes.map((o) => ({ ...o, held: ok && o.held }));
  }
  layoutPlan.recordBands(
    bands,
    bands
      .filter((band) => held.has(band))
      .map((band) => ({
        ...band,
        extent: banded.get(stretched(band)[0] ?? "")?.extent ?? band.extent,
      })),
  );
  layoutPlan.recordStages(stageOutcomes);
  // `restore` refits a zone that holds a note to its children; a band member keeps the
  // band's extent ELK gave it (its leading border and children do not move).
  const dissolved = annotations
    .restore(
      dissolveSemanticGroups(result.nodes, annotations.main, virtual),
      result.nodes,
    )
    .map((node) => {
      const band = banded.get(node.id);
      return band && (node[band.axis] ?? 0) < band.extent
        ? { ...node, [band.axis]: band.extent }
        : node;
    });
  const needsRepair =
    annotations.active ||
    semantic.virtual.size > 0 ||
    originalShown.some(
      (n) => semantic.composition.get(n.id)?.arrangement !== n.data.arrangement,
    );
  /** Final boxes, repaired routes and placed labels for one laid-out tree. */
  const finish = (
    tree: readonly Node[],
    elkRoutes: ReadonlyMap<string, DataFlowEdgeRoute>,
    repair: boolean,
    stale: ReadonlySet<string> = new Set(),
  ) => {
    const placed = new Map(tree.map((node) => [node.id, node]));
    const repaired = repair
      ? repairSemanticRoutes([...tree], shownEdges, elkRoutes, routing, stale)
      : elkRoutes;
    // Detours shortened where the shorter path is clear (`route-tidy.ts`).
    const { routes: checked, tidied } = tidyRoutes(
      [...tree],
      shownEdges,
      repaired,
    );
    // Only position (and a group's size) is taken from ELK. Its `extent: "parent"`
    // (layout-flow-elk.ts:359) would clamp a drag at the zone edge, which DG-06's
    // auto-fit needs to cross, and its per-direction `source/targetPosition` is unused.
    const laidNodes = nodes.map((node) => {
      const laid = placed.get(node.id);
      if (!laid) return node;
      return groupIds.has(node.id) &&
        laid.width !== undefined &&
        laid.height !== undefined
        ? {
            ...node,
            position: laid.position,
            width: laid.width,
            height: laid.height,
          }
        : chipWidth.has(node.id)
          ? { ...node, position: laid.position, width: chipWidth.get(node.id) }
          : { ...node, position: laid.position };
    });
    // DG-119 C: `beside` and `turn` labels, placed against the final boxes and routes.
    const { routes, outcomes } = placeDeferredLabels(
      laidNodes,
      shownEdges,
      checked,
      deferred,
      options.measureLabel ?? measureLabelCluster,
    );
    return { laidNodes, routes, outcomes, tidied };
  };
  let finished = finish(dissolved, result.routes, needsRepair);
  // Cross-axis compaction (`compaction.ts`): the stacks that define a container's extent
  // slide into free room beside their layer, zones shrink to their content, and the routes
  // follow; the repair router then checks every route that moved. A compaction that would
  // cost a label its place (one more numbered fallback) is dropped: the layout before stands.
  const compacted = compactLayout(dissolved, shownEdges, result.routes, {
    direction: options.direction,
    fixed: new Set([
      ...[...composition].filter(([, c]) => c.arrangement).map(([id]) => id),
      // DG-232: a crosscut bar's parent keeps its stack (the bar stays across the content).
      ...crosscuts.map((bar) => bar.parentId),
    ]),
    keepExtent: new Set(banded.keys()),
    labelled: new Set(
      [...routing.labels]
        .filter(([id, label]) => !label.reserve && !deferred.has(id))
        .map(([id]) => id),
    ),
  });
  if (compacted.moves.length > 0) {
    const tight = finish(compacted.nodes, compacted.routes, true);
    // The compacted layout stands only when it costs nothing a reader would notice: no label
    // newly numbered, no more labels over boxes or other routes, no more routes through boxes.
    const numbered = (outcomes: readonly LabelPlacementOutcome[]) =>
      outcomes.filter((o) => o.applied === "numbered").map((o) => o.id);
    const lost = numbered(tight.outcomes).filter(
      (id) => !numbered(finished.outcomes).includes(id),
    );
    const quality = (laid: typeof finished) => {
      const geo = layoutGeometry(laid.laidNodes as unknown as MetricNode[]);
      const routed = withRoutes(shownEdges, laid.routes);
      const overlaps = labelOverlaps(routed, geo);
      return (
        overlaps.nodes +
        overlaps.routes +
        routeMetrics(routed, geo).segmentsThroughNodes
      );
    };
    const worse = quality(tight) > quality(finished);
    // The extent across the flow (the canvas height in LR, width in TB) before and after.
    const extentOf = (laid: typeof finished) => {
      const geo = layoutGeometry(laid.laidNodes as unknown as MetricNode[]);
      const roots = geo.visible.filter((n) => n.parentId === undefined);
      const ends = roots.map((n) => {
        const b = geo.box(n.id);
        return options.direction === "LR" ? b.y + b.h : b.x + b.w;
      });
      const starts = roots.map((n) => {
        const b = geo.box(n.id);
        return options.direction === "LR" ? b.y : b.x;
      });
      return Math.max(...ends) - Math.min(...starts);
    };
    const saved = 1 - extentOf(tight) / Math.max(1, extentOf(finished));
    const kept =
      !worse && (lost.length === 0 || saved >= COMPACTION_LABEL_TRADE);
    if (kept) finished = tight;
    layoutPlan.recordCompaction(compacted.moves, {
      kept,
      numbered: lost,
      collided: worse,
      saved,
    });
  }
  let { laidNodes, routes } = finished;
  const { outcomes } = finished;
  const crosscutFloors: [string, { width: number } | { height: number }][] = [];
  if (crosscuts.length) {
    // DG-232: each bar across its parent's content, then the lifted flows to it.
    const stretch = stretchCrosscuts(laidNodes, crosscuts);
    laidNodes = stretch.nodes;
    crosscutFloors.push(...stretch.floors);
    const measure = options.measureLabel ?? measureLabelCluster;
    const drawn = crosscutRoutes(
      laidNodes,
      lifts,
      crosscuts,
      visibleEdges,
      (data) => {
        const size = measure(data) ?? estimateCrosscutLabel(data);
        // DG-119 C: placed by the drawn row of its cluster, like every `beside` label.
        return size && { ...size, ink: labelInk(data, size) };
      },
    );
    if (drawn.size) routes = new Map([...routes, ...drawn]);
    const trace = layoutPlan.trace;
    for (const { crosscut, from, to } of stretch.stretched)
      trace[crosscut]?.push({
        rule: LAYOUT_RULES.crosscutStretched,
        detail: `The bar spans the content: ${Math.round(from)} px to ${Math.round(to)} px along the flow.`,
      });
    for (const lift of lifts)
      trace[lift.crosscut]?.push({
        rule: LAYOUT_RULES.crosscutLifted,
        detail: `${lift.flows.length} flows (${lift.flows.map((id) => `\`${id}\``).join(", ")}) ${lift.contentEnd === "source" ? "to" : "from"} the bar drawn as one route to the content's border, with one label.`,
      });
  }
  layoutPlan.recordLabels(outcomes, shownEdges);
  return {
    engine: result.engine,
    ms: Math.round(performance.now() - started),
    turned,
    // DG-235: crossing hops on the final routes (`route-hops.ts`), drawing only.
    // DG-232: lifted routes too (`visibleEdges`); a drawnBy flow has no points, so no hops.
    routes: withRouteHops(visibleEdges, routes),
    // DG-118: keyed by this run (`floorRun`), with each floor's band members, so a floor never
    // outlives the run or the band that produced it (`keepFloors`, `fitZones`).
    zoneFloors: zoneFloorsOf(
      [
        ...[...banded].map(
          ([id, { axis, extent }]) => [id, { [axis]: extent }] as const,
        ),
        ...crosscutFloors,
      ],
      floorRun(nodes, options.direction),
      new Map([...banded].map(([id, { ids }]) => [id, ids])),
    ),
    plan: layoutPlan.trace,
    // ELK's own labels only: a reserve (DG-119 E) is not a label box.
    labelSizes: Object.fromEntries(
      [...routing.labels]
        .filter(([, label]) => !label.reserve)
        .map(([id, { width, height }]) => [id, { width, height }]),
    ),
    nodes: laidNodes,
  };
}

/**
 * Full auto layout (plan D6). Pass 1 lays out everything expanded, so `collapseGroup`
 * snapshots real positions for a later expand; then every zone in `collapse` is folded,
 * deepest first; pass 2 lays out only what is visible, so parents shrink round the chips.
 * `nodes` must be measured (React Flow's `getNodes()` once `useNodesInitialized()`).
 */
export async function layoutDiagram(
  nodes: Node[],
  edges: Edge[],
  options: DiagramLayoutOptions & { collapse: readonly string[] },
): Promise<DiagramLayoutResult> {
  const first = await layoutVisible(nodes, edges, options);
  if (first.engine === "dagre")
    return { ...first, edges: withRoutes(edges, new Map()) };
  const byId = new Map(first.nodes.map((node) => [node.id, node]));
  const fold = options.collapse
    .map((id) => byId.get(id))
    .filter((node): node is Node => node !== undefined && isZoneNode(node))
    .sort((a, b) => depthOf(b, byId) - depthOf(a, byId));
  let graph = { nodes: first.nodes, edges };
  for (const zone of fold)
    graph = collapseGroup(graph.nodes, graph.edges, zone.id);
  if (fold.length === 0) {
    return {
      nodes: first.nodes,
      engine: first.engine,
      ms: first.ms,
      edges: withRoutes(
        followZoneDirection(
          first.nodes,
          edges,
          options.direction,
          first.turned,
        ),
        first.routes,
      ),
      zoneFloors: first.zoneFloors,
      plan: first.plan,
      labelSizes: first.labelSizes,
    };
  }
  const second = await layoutVisible(graph.nodes, graph.edges, options);
  return {
    nodes: second.nodes,
    edges: withRoutes(
      followZoneDirection(
        second.nodes,
        graph.edges,
        options.direction,
        second.turned,
      ),
      second.routes,
    ),
    engine: second.engine,
    ms: first.ms + second.ms,
    // A zone the text folds keeps the floor pass 1 gave it: its unfold restores that size.
    zoneFloors: keepFloors(second.zoneFloors, first.zoneFloors, second.nodes),
    plan: second.plan,
    labelSizes: second.labelSizes,
  };
}

/** After a zone was collapsed or expanded on the canvas: pass 2 only, over what is visible. */
export async function relayoutVisible(
  nodes: Node[],
  edges: Edge[],
  options: DiagramLayoutOptions,
): Promise<DiagramLayoutResult> {
  const result = await layoutVisible(nodes, edges, options);
  return {
    nodes: result.nodes,
    engine: result.engine,
    ms: result.ms,
    edges: withRoutes(
      followZoneDirection(
        result.nodes,
        edges,
        options.direction,
        result.turned,
      ),
      result.routes,
    ),
    zoneFloors: result.zoneFloors,
    plan: result.plan,
    labelSizes: result.labelSizes,
  };
}

/**
 * `layout: manual`: positions are the text's (DG-10), relative to the parent. Notes move
 * beside their anchors, zones wrap their children (DG-06 `fitZones`), then the text's
 * collapsed zones fold. No ELK.
 */
export function layoutManual(
  nodes: Node[],
  edges: Edge[],
  options: DiagramLayoutOptions & { collapse: readonly string[] },
): DiagramLayoutResult {
  const t0 = performance.now();
  const placed = fitZones(
    placeNotesBeside(nodes, options.noteAnchors, options.direction),
  );
  const byId = new Map(placed.map((node) => [node.id, node]));
  let graph = { nodes: placed, edges };
  const fold = options.collapse
    .map((id) => byId.get(id))
    .filter((node): node is Node => node !== undefined && isZoneNode(node))
    .sort((a, b) => depthOf(b, byId) - depthOf(a, byId));
  for (const zone of fold)
    graph = collapseGroup(graph.nodes, graph.edges, zone.id);
  return {
    nodes: graph.nodes,
    edges: withRoutes(
      followZoneDirection(graph.nodes, graph.edges, options.direction),
      new Map(),
    ),
    engine: "none",
    ms: Math.round(performance.now() - t0),
  };
}
