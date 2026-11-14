import { NODE_SPACING } from "./spacing";
import {
  layoutFlowElk,
  type Edge,
  type FlowElkEngine,
  type FlowElkGraph,
  type FlowLayoutElkResult,
  type Node,
} from "../compat/flow";
import type { DataFlowEdgeRoute } from "../edges/data-flow-edge-data";
import { ZONE_MIN_HEIGHT } from "../nodes/zone-data";
import { repairSemanticRoutes } from "./semantic-routing";
import { effectiveZoneDirection } from "./zone-direction";

export type DiagramDirection = "LR" | "TB";

const ELK_DIRECTION: Record<DiagramDirection, string> = {
  LR: "RIGHT",
  TB: "DOWN",
};

type ElkEdge = NonNullable<FlowElkGraph["edges"]>[number];

/** The side of a node a handle sits on (the arch definitions' `FlowPortDefinition.side`). */
export type HandleSide = "left" | "right" | "top" | "bottom";

/** A measured named handle, relative to its node; ordinary handles need only their side. */
export interface HandleAnchor {
  id: string;
  side: HandleSide;
  x: number;
  y: number;
}
export type RoutingHandle = HandleSide | HandleAnchor;
export type HandleAnchors = ReadonlyMap<
  string,
  ReadonlyMap<string, HandleAnchor>
>;

interface Size {
  width: number;
  height: number;
  placement?: "HEAD" | "TAIL";
  /**
   * DG-119 E: not a label ELK places but room held for one Atlas places after the layout
   * (`labelPlacement: beside | turn`, `labelReserve`): ELK lays it out like a label, so the
   * flow's layer gap widens, and its box is never handed back as the route's label.
   */
  reserve?: true;
}

/** DG-119 E: the id suffix of a reserve label (`Size.reserve`) in the ELK graph. */
const RESERVE_SUFFIX = "::reserve";

/**
 * Wave-2 review M2/M5 — what ELK needs besides boxes, so its routes and label positions are
 * usable as drawn:
 *
 * - `labels`: edge id → its label cluster's size (`measureLabelCluster`). ELK reserves room
 *   for it and places it ON the edge (`edgeLabels.inline`), clear of nodes and other labels.
 * - `handles`: edge id → the side each LEAF end leaves/enters by (its rendered handle). ELK
 *   gets a port there (`FIXED_POS`, the handle's own point: the middle of that side), so a
 *   route starts and ends where React Flow draws the handle. A zone end with a visible child
 *   (an ELK compound node) gets no port: ELK attaches the edge to the zone's border.
 * - `zoneMinWidth`: zone id → its header's minimum width (`zoneHeaderMinWidth`), for zones
 *   ELK sizes from their children (`elk.nodeSize.constraints: [MINIMUM_SIZE]`). A peer band
 *   (`peerBands`) raises it to the band's width.
 * - `zoneMinHeight`: zone id → a minimum height above `ZONE_MIN_HEIGHT`, the same way; a TB
 *   peer band sets it to the band's height.
 * - `zoneAlign`: zone id → the edge of its layer it keeps to (`elk.alignment`, final
 *   coordinates): a peer band's leading border (`LEFT` in LR, `TOP` in TB). Without it ELK
 *   places a node narrower than its layer by its share of outgoing ports, so two bands under a
 *   wider sibling of the same layer could start at different points.
 * - `stagePads`: ELK node id → room ELK keeps before and after it along `axis` (DG-120 B,
 *   `peers: compare` stage columns). Each side gets an unconnected zero-size port pushed out
 *   by `elk.port.borderOffset`; ELK counts it in the node's margin, so the node's layer is
 *   that much wider and the node sits further along, while the node's box, its handle ports
 *   and every route stay ELK's own (an edge runs straight through the room to its port).
 *   ELK ignores an input `elk.margins` (it computes margins itself; checked in isolation).
 *
 * P4: library gap — `layoutFlowElk` takes no edge label sizes, ports or group minimum sizes
 * and returns the input edges (no `sections`, no label positions); DG-11-layout.md,
 * "Wave-2 review additions".
 */
export interface ElkRouting {
  labels: ReadonlyMap<string, Size>;
  handles: ReadonlyMap<
    string,
    { source?: RoutingHandle; target?: RoutingHandle }
  >;
  zoneMinWidth: ReadonlyMap<string, number>;
  zoneMinHeight?: ReadonlyMap<string, number>;
  zoneAlign?: ReadonlyMap<string, "LEFT" | "TOP">;
  stagePads?: ReadonlyMap<string, StagePadding>;
}

/** Room before (`lead`) and after (`trail`) a node along `axis` (`ElkRouting.stagePads`). */
export interface StagePadding {
  axis: "width" | "height";
  lead: number;
  trail: number;
}

/** The ELK JSON parts `FlowElkGraph` does not type: ports, edge labels and sections. */
interface ElkPort {
  id: string;
  /** Unset on a `FIXED_SIDE` port: ELK places it on its side. */
  x?: number;
  y?: number;
  width: number;
  height: number;
  layoutOptions?: Record<string, string>;
}
interface ElkLabel {
  id: string;
  text: string;
  x?: number;
  y?: number;
  width: number;
  height: number;
  layoutOptions?: Record<string, string>;
}
interface ElkSection {
  id: string;
  startPoint: { x: number; y: number };
  endPoint: { x: number; y: number };
  bendPoints?: { x: number; y: number }[];
  incomingSections?: string[];
  outgoingSections?: string[];
}
type ElkRoutedEdge = ElkEdge & { labels?: ElkLabel[]; sections?: ElkSection[] };
type ElkRoutedNode = Omit<FlowElkGraph, "children" | "edges"> & {
  ports?: ElkPort[];
  children?: ElkRoutedNode[];
  edges?: ElkRoutedEdge[];
};

/** Edge id → the separate zone each lifted end was re-targeted to (the `lift` fallback). */
type Lifted = Map<string, { source?: string; target?: string }>;

/**
 * One ELK edge of a connection split where it crosses the border of a zone ELK lays out in a
 * run of its own (`decorateElkGraph`): the connection's edge id, the segment's place in the
 * chain (from the ELK source end), the chain's length, and whether the label rides on it.
 */
export interface ElkSegment {
  edge: string;
  index: number;
  count: number;
  label: boolean;
  /** A bridge (the bridged zone's port id): no ELK edge; `collectRoutes` draws it. */
  bridge?: string;
}

/**
 * A port of a bridged parallel zone (`decorateElkGraph`): ELK connects it outside the zone
 * only, and the route runs straight on to `attach` — a branch's own port, or a leaf
 * branch's handle — across the zone's empty border strip.
 */
export interface ElkBridge {
  zone: string;
  side: string;
  attach: { port: string } | { node: string; handle?: RoutingHandle };
}

/** How `decorateElkGraph` lets an edge cross a separately laid-out zone's border. */
export interface CrossingOptions {
  /**
   * `ports` (the default): split the edge into one segment per run, joined at hierarchical
   * ports. `lift`: re-target its end to the outermost separate zone (the former behaviour,
   * kept as `runElk`'s fallback when ELK rejects the port graph).
   */
  crossing?: "ports" | "lift";
  /** Filled with every segment of a split edge: segment id → its place. */
  segments?: Map<string, ElkSegment>;
  /**
   * Filled with the stages of a start-aligned arrangement that got hierarchical ports and
   * so no alignment ports (stage id → arrangement zone id); `refineLayout` aligns them.
   */
  unanchored?: Map<string, string>;
  /** Filled with every bridged zone port: port id → what it bridges to. */
  bridges?: Map<string, ElkBridge>;
}

/** What an ELK edge stands for: its rendered edge, which ends are that edge's own, its label. */
interface EdgeRole {
  id: string;
  source: boolean;
  target: boolean;
  label: boolean;
}

/** Where an edge enters (`in`) and leaves (`out`) a node of a run, per layout direction. */
const FLOW_SIDE: Record<DiagramDirection, { in: string; out: string }> = {
  LR: { in: "WEST", out: "EAST" },
  TB: { in: "NORTH", out: "SOUTH" },
};

const ELK_SIDE: Record<HandleSide, string> = {
  left: "WEST",
  right: "EAST",
  top: "NORTH",
  bottom: "SOUTH",
};

/** A handle's point on a `width`×`height` box: the middle of its side (React Flow's default). */
function portPoint(side: HandleSide, width: number, height: number) {
  switch (side) {
    case "left":
      return { x: 0, y: height / 2 };
    case "right":
      return { x: width, y: height / 2 };
    case "top":
      return { x: width / 2, y: 0 };
    case "bottom":
      return { x: width / 2, y: height };
  }
}

/**
 * Adds `routing` to a decorated graph (see `ElkRouting`): edge labels, fixed-position ports
 * on leaf ends, header minimum sizes on zones, and ROOT edge coordinates — elkjs 0.12 reads
 * `org.eclipse.elk.json.edgeCoords` per element, inherited from the JSON parent
 * (elk-worker.js:77392-77401; ROOT = `EdgeCoords.ROOT`, :68870), so every route point and
 * label position comes back in the root's coordinates, which are React Flow's absolute
 * ones. Node coordinates stay parent-relative (`shapeCoords` untouched) — `layoutFlowElk`
 * reads them that way. `roleOf` says which ends of an ELK edge are its rendered edge's own:
 * only those get a handle port. The inner ends of a split edge's segments are hierarchical
 * ports already, and a `lifted` end (the fallback) is a separate zone: ELK routes it to that
 * zone's border, and the edge joins the rest (`route.via`). A split edge's label rides on the
 * one segment `roleOf` marks.
 *
 * Wave-3 review m4: `turned` holds the zones ELK lays out inside a `DOWN` run of their parent
 * (`INCLUDE_CHILDREN`, not a separate zone). elkjs 0.12 applies such a compound node's
 * `elk.nodeSize.minimum` in the run's rotated frame — the header width came back as the
 * zone's HEIGHT and the width fell to the children's (TB lakehouse: Snowflake 160 × 372,
 * Databricks 160 × 274 for a 272/274 px header). DG-06's auto-fit then widened each zone to
 * its header in place, over its neighbour. Those zones get the minimum as `(height, width)`,
 * which ELK turns back into the intended box (checked in isolation; DG-11-layout.md).
 * P4: library gap — `layoutFlowElk` has no group minimum size; a `groups[].minSize` must
 * do this swap for a `DOWN`/`UP` graph.
 */
function attachRouting(
  graph: FlowElkGraph,
  routing: ElkRouting,
  roleOf: (edge: ElkEdge) => EdgeRole,
  turned: ReadonlySet<string>,
) {
  const root = graph as ElkRoutedNode;
  root.layoutOptions = {
    ...root.layoutOptions,
    "org.eclipse.elk.json.edgeCoords": "ROOT",
  };
  const byId = new Map<string, ElkRoutedNode>();
  const walk = (node: ElkRoutedNode) => {
    for (const child of node.children ?? []) {
      byId.set(child.id, child);
      walk(child);
    }
  };
  walk(root);

  const minHeight = routing.zoneMinHeight ?? new Map<string, number>();
  for (const id of new Set([
    ...routing.zoneMinWidth.keys(),
    ...minHeight.keys(),
  ])) {
    const zone = byId.get(id);
    if (!zone?.children?.length) continue;
    const width = routing.zoneMinWidth.get(id) ?? 0;
    const height = Math.max(ZONE_MIN_HEIGHT, minHeight.get(id) ?? 0);
    zone.layoutOptions = {
      ...zone.layoutOptions,
      "elk.nodeSize.constraints": "[MINIMUM_SIZE]",
      "elk.nodeSize.minimum": turned.has(id)
        ? `(${height}, ${width})`
        : `(${width}, ${height})`,
    };
  }
  for (const [id, alignment] of routing.zoneAlign ?? []) {
    const zone = byId.get(id);
    if (zone)
      zone.layoutOptions = {
        ...zone.layoutOptions,
        "elk.alignment": alignment,
      };
  }

  const portOf = (
    nodeId: string,
    anchor: RoutingHandle,
    kind: "in" | "out",
  ): string | undefined => {
    const node = byId.get(nodeId);
    if (!node || node.children?.length || !node.width || !node.height)
      return undefined;
    const side = typeof anchor === "string" ? anchor : anchor.side;
    const id = `${nodeId}::${kind}:${typeof anchor === "string" ? anchor : anchor.id}`;
    const ports = (node.ports ??= []);
    if (!ports.some((port) => port.id === id)) {
      ports.push({
        id,
        ...(typeof anchor === "string"
          ? portPoint(side, node.width, node.height)
          : { x: anchor.x, y: anchor.y }),
        width: 0,
        height: 0,
        layoutOptions: { "elk.port.side": ELK_SIDE[side] },
      });
    }
    node.layoutOptions = {
      ...node.layoutOptions,
      "elk.portConstraints": "FIXED_POS",
    };
    return id;
  };

  for (const edge of (root.edges ?? []) as ElkRoutedEdge[]) {
    const role = roleOf(edge);
    const label = role.label ? routing.labels.get(role.id) : undefined;
    if (label) {
      edge.labels = [
        {
          id: `${edge.id}${label.reserve ? RESERVE_SUFFIX : "::label"}`,
          // elkjs 0.12 lays out no label without `text`: it stays at (0, 0) and gets no
          // room (verified in isolation; the JSON importer builds it from `text`,
          // elk-worker.js:77222). The words themselves do not matter — the size does.
          text: edge.id,
          width: label.width,
          height: label.height,
          layoutOptions: {
            "elk.edgeLabels.placement": label.placement ?? "CENTER",
            "elk.edgeLabels.inline": "true",
          },
        },
      ];
    }
    const sides = routing.handles.get(role.id);
    const source = edge.sources[0];
    const target = edge.targets[0];
    const sourcePort =
      sides?.source && source && role.source
        ? portOf(source, sides.source, "out")
        : undefined;
    const targetPort =
      sides?.target && target && role.target
        ? portOf(target, sides.target, "in")
        : undefined;
    if (sourcePort) edge.sources = [sourcePort];
    if (targetPort) edge.targets = [targetPort];
  }

  for (const [id, pad] of routing.stagePads ?? []) {
    const node = byId.get(id);
    if (!node) continue;
    const lr = pad.axis === "width";
    const width = node.width ?? 0,
      height = node.height ?? 0;
    const ports = (node.ports ??= []);
    for (const [kind, room] of [
      ["lead", pad.lead],
      ["trail", pad.trail],
    ] as const) {
      const portId = `__stage-pad:${id}:${kind}`;
      if (room <= 0 || ports.some((port) => port.id === portId)) continue;
      const lead = kind === "lead";
      ports.push({
        id: portId,
        x: lr ? (lead ? -room : width + room) : width / 2,
        y: lr ? height / 2 : lead ? -room : height + room,
        width: 0,
        height: 0,
        layoutOptions: {
          "elk.port.side": lr
            ? lead
              ? "WEST"
              : "EAST"
            : lead
              ? "NORTH"
              : "SOUTH",
          "elk.port.borderOffset": String(room),
        },
      });
    }
    // A zone child (ELK sizes it later) or one that already has hierarchical ports gets or
    // keeps `FIXED_SIDE`: its pad ports have no position before ELK sizes it.
    if (!node.layoutOptions?.["elk.portConstraints"])
      node.layoutOptions = {
        ...node.layoutOptions,
        "elk.portConstraints": node.children?.length
          ? "FIXED_SIDE"
          : "FIXED_POS",
      };
  }
}

/** A section chain's points, start to end (one section in the usual case). */
function sectionPoints(sections: readonly ElkSection[]) {
  const byId = new Map(sections.map((section) => [section.id, section]));
  let section =
    sections.find((s) => !s.incomingSections?.length) ?? sections[0];
  const points: { x: number; y: number }[] = [];
  const seen = new Set<string>();
  while (section && !seen.has(section.id)) {
    seen.add(section.id);
    for (const point of [
      section.startPoint,
      ...(section.bendPoints ?? []),
      section.endPoint,
    ]) {
      const last = points[points.length - 1];
      if (
        !last ||
        Math.abs(last.x - point.x) > 0.01 ||
        Math.abs(last.y - point.y) > 0.01
      ) {
        points.push({ x: point.x, y: point.y });
      }
    }
    const next = section.outgoingSections?.[0];
    section = next === undefined ? undefined : byId.get(next);
  }
  return points;
}

const near = (a: number, b: number) => Math.abs(a - b) <= 0.5;

type Point = { x: number; y: number };

/**
 * A split edge's pieces (chain order: each segment's points, a bridge's side) → one
 * route: the shared point at every port once, a bridge as the straight line between its
 * neighbours (with one elbow should they not line up), and every point that is only a
 * straight pass dropped. `undefined` when a segment has no route or two segments neither
 * meet nor line up — `runElk` then hands the edge to `repairSemanticRoutes`.
 */
function joinSegments(
  pieces: readonly (readonly Point[] | string | undefined)[],
) {
  const points: Point[] = [];
  let bridge: string | undefined;
  for (const piece of pieces) {
    if (typeof piece === "string") {
      bridge = piece;
      continue;
    }
    if (!piece?.length) return undefined;
    const last = points.at(-1);
    const first = piece[0]!;
    if (last && !(near(last.x, first.x) && near(last.y, first.y))) {
      // A zone ELK grew after routing its content (a zone directly inside a separate one
      // reads its minimum size one way in its own run and the other way in its parent's:
      // 12 px in the connected-pair fixture, TB) moved its far-side ports on, off the
      // inner route's end but in line with it: the route runs on to the port.
      if (!bridge && !near(last.x, first.x) && !near(last.y, first.y))
        return undefined;
      // Off line (a refining pass failed): cross the strip in the bridge's own direction.
      if (bridge && !near(last.x, first.x) && !near(last.y, first.y)) {
        if (bridge === "WEST" || bridge === "EAST") {
          const x = (last.x + first.x) / 2;
          points.push({ x, y: last.y }, { x, y: first.y });
        } else {
          const y = (last.y + first.y) / 2;
          points.push({ x: last.x, y }, { x: first.x, y });
        }
      }
    }
    points.push(...piece);
    bridge = undefined;
  }
  const route: Point[] = [];
  for (const point of points) {
    const last = route.at(-1);
    if (last && near(last.x, point.x) && near(last.y, point.y)) continue;
    const before = route.at(-2);
    if (
      before &&
      last &&
      ((near(before.x, last.x) && near(last.x, point.x)) ||
        (near(before.y, last.y) && near(last.y, point.y)))
    )
      route.pop();
    route.push(point);
  }
  return route.length >= 2 ? route : undefined;
}

/** An ELK edge label's box, once ELK has placed it. */
function labelBox(edge: ElkRoutedEdge | undefined) {
  const label = edge?.labels?.[0];
  return label &&
    !label.id?.endsWith(RESERVE_SUFFIX) &&
    label.x !== undefined &&
    label.y !== undefined
    ? {
        label: {
          x: label.x,
          y: label.y,
          width: label.width,
          height: label.height,
        },
      }
    : {};
}

/**
 * Every routed edge in ELK's result → its route (points and label box, root coordinates).
 * A split edge's segments are joined into one route under the edge's own id.
 */
function collectRoutes(
  laidOut: ElkRoutedNode,
  lifted: Lifted,
  segments: ReadonlyMap<string, ElkSegment>,
  bridges: ReadonlyMap<string, ElkBridge> = new Map(),
) {
  const routes = new Map<string, DataFlowEdgeRoute>();
  const chains = new Map<string, (ElkRoutedEdge | string | undefined)[]>();
  const chainOf = (segment: ElkSegment) => {
    const chain =
      chains.get(segment.edge) ??
      Array.from({ length: segment.count }, () => undefined);
    chains.set(segment.edge, chain);
    return chain;
  };
  for (const segment of segments.values())
    if (segment.bridge) chainOf(segment)[segment.index] = segment.bridge;
  const walk = (node: ElkRoutedNode) => {
    for (const edge of node.edges ?? []) {
      const segment = segments.get(edge.id);
      if (segment) {
        chainOf(segment)[segment.index] = edge;
        continue;
      }
      if (!edge.sections?.length) continue;
      const via = lifted.get(edge.id);
      const points = sectionPoints(edge.sections);
      if (points.length < 2) continue;
      routes.set(edge.id, {
        points,
        ...labelBox(edge),
        ...(via ? { via } : {}),
      });
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(laidOut);
  const at = indexGraph(laidOut);
  for (const [id, chain] of chains) {
    const pieces: (Point[] | string | undefined)[] = chain.map((part) =>
      typeof part === "string"
        ? (bridges.get(part)?.side ?? "WEST")
        : part?.sections?.length
          ? sectionPoints(part.sections)
          : undefined,
    );
    // A bridge at either end runs from (or to) a leaf branch's handle.
    for (const [index, part] of [
      [0, chain[0]],
      [chain.length - 1, chain.at(-1)],
    ] as const) {
      const attach =
        typeof part === "string" ? bridges.get(part)?.attach : undefined;
      const point =
        attach && "node" in attach && at.handleAt(attach.node, attach.handle);
      if (!point) continue;
      if (index === 0) pieces.unshift([point]);
      else pieces.push([point]);
    }
    const points = joinSegments(pieces);
    if (!points) continue;
    const labelled = chain.find(
      (part): part is ElkRoutedEdge =>
        typeof part === "object" && segments.get(part.id)?.label === true,
    );
    routes.set(id, { points, ...labelBox(labelled) });
  }
  return routes;
}

/**
 * DG-13: break only real cycles. `layoutFlowElk` sets `MODEL_ORDER`, which reverses EVERY
 * edge whose target comes earlier in the input (elkjs 0.12 `ModelOrderCycleBreaker`), cycle
 * or not. The compiler emits zones before top-level `nodes:`, so an outside source (users,
 * a SaaS feed) was always laid out after the zone it feeds. `GREEDY_MODEL_ORDER` reverses
 * only what a cycle needs, still preferring the input order when it has to choose.
 *
 * P4: library gap — `layoutFlowElk` hard-codes the cycle-breaking strategy
 * (layout-flow-elk.ts:194); proposed: a `cycleBreaking` option.
 */
const CYCLE_BREAKING = {
  "elk.layered.cycleBreaking.strategy": "GREEDY_MODEL_ORDER",
} as const;

/**
 * The gap between two layers, per direction. Wave-2 review M2: ELK now places every edge
 * label itself — a label is a node of its own layer between the two it joins, and ELK keeps
 * this gap on BOTH sides of it (`nodeNodeBetweenLayers` applies to label dummies too) — so
 * the gap no longer has to hold a label (DG-13 had widened it to 120 px in LR for that).
 * Two node layers with labels between them sit `2 × gap + label` apart.
 */
export const RANK_SPACING: Readonly<Record<DiagramDirection, number>> = {
  LR: 32,
  TB: 24,
};

/**
 * DG-122 C: the gap between two layers at the root when story acts apply (twice `RANK_SPACING`),
 * so one act's band stands apart from the next. Zones inside keep their own spacing.
 */
export const ACT_GUTTER: Readonly<Record<DiagramDirection, number>> = {
  LR: RANK_SPACING.LR * 2,
  TB: RANK_SPACING.TB * 2,
};

/**
 * DG-122 C: root child → its act (`ActsDecision.partitions`) as an ELK partition, so acts follow
 * one another along the main flow, and the wider act gutter at the root. A root child that is a
 * layout-only wrapper (a note envelope) takes the act of the zone it holds; one in no act is
 * left unpartitioned (ELK places it by its flows). Nothing happens without partitions.
 */
export function applyActPartitions(
  graph: FlowElkGraph,
  partitions: ReadonlyMap<string, number> | undefined,
  direction: DiagramDirection,
): void {
  if (!partitions?.size) return;
  const find = (node: FlowElkGraph): number | undefined => {
    const own = partitions.get(node.id);
    if (own !== undefined) return own;
    for (const child of node.children ?? []) {
      const found = find(child);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  let any = false;
  for (const child of graph.children ?? []) {
    const partition = find(child);
    if (partition === undefined) continue;
    any = true;
    child.layoutOptions = {
      ...child.layoutOptions,
      "elk.partitioning.partition": String(partition),
    };
  }
  if (!any) return;
  graph.layoutOptions = {
    ...graph.layoutOptions,
    "elk.partitioning.activate": "true",
    "elk.layered.spacing.nodeNodeBetweenLayers": String(ACT_GUTTER[direction]),
  };
}

/**
 * Per-zone `direction:` and `arrangement:` for ELK. Under the root's `INCLUDE_CHILDREN` a
 * zone's own `elk.direction` is ignored, so a zone whose direction differs from its parent's,
 * or that has an arrangement, is laid out on its own (`SEPARATE_CHILDREN`). ELK lays out
 * each such zone, and each zone directly inside one, in a run of its own
 * (elk-worker.js:66386-66420, `layoutRecursively`), and rejects an edge that crosses a run's
 * border (`UnsupportedGraphException`) — or, for a zone directly inside a separate one,
 * silently returns it without a route.
 *
 * Phase 2: such an edge is split into one segment per run it passes through, joined at
 * hierarchical ports — one zero-size `FIXED_SIDE` port per edge on every run border it
 * crosses (`${zone}::in|out:${edge}`); `sideOf` (below) picks its side. Every segment is
 * then laid out and routed by the run it lives in, so the end nodes are placed knowing the
 * connection, and `collectRoutes` joins the segments into one route from the real source
 * handle to the real target handle. ELK only connects a run's own port to one of the run's
 * direct children (checked in isolation), so inside a zone directly under a separate one
 * the edge also gets a port on every zone between its end and that border. A parallel zone
 * whose crossings all run straight between its border and a branch is bridged instead: ELK
 * connects its ports outside only, `refineLayout` fixes them level with the branch, and the
 * route crosses the empty strip between the two in a straight line (`ElkBridge`).
 * `crossing.segments` receives each segment's place; the label rides on the segment in the
 * lowest run both ends share (on the first or last for a `TAIL`/`HEAD` label).
 *
 * `crossing.crossing: "lift"` is the former behaviour, `runElk`'s fallback: each crossing
 * end is lifted to the outermost separate zone that does not also hold the other end
 * (`lifted`), and `repairSemanticRoutes` redraws the rest. Edges between a zone and its own
 * descendant are dropped in both (nothing to lay out). Only the graph ELK sees changes — the
 * rendered edges are untouched.
 *
 * P4: library gap — `layoutFlowElk` takes one `direction` for the whole graph and no
 * per-group layout options (proposed: `groups[].layoutOptions` or a `decorateGraph` hook).
 */
export interface ZoneComposition {
  arrangement?: "sequence" | "parallel";
  align?: "start" | "center";
  /**
   * DG-122 C: a story act's layout-only group (`planActs`). Each zone in it is laid out in a run
   * of its own, so it keeps the shape it has outside an act.
   */
  act?: true;
}

export function decorateElkGraph(
  graph: FlowElkGraph,
  zoneDirection: ReadonlyMap<string, DiagramDirection>,
  rootDirection: DiagramDirection,
  routing?: ElkRouting,
  /** Filled with the edges re-targeted to a separate zone: edge id → the zone per end. */
  lifted: Map<string, { source?: string; target?: string }> = new Map(),
  composition: ReadonlyMap<string, ZoneComposition> = new Map(),
  crossing: CrossingOptions = {},
): FlowElkGraph {
  const viaPorts = crossing.crossing !== "lift";
  const segments = crossing.segments ?? new Map<string, ElkSegment>();
  const alignmentPorts = new Map<string, { source: string; target: string }>();
  const parentOf = new Map<string, string>();
  const byId = new Map<string, FlowElkGraph>();
  const containers: FlowElkGraph[] = [];
  const walk = (node: FlowElkGraph, parent: string | undefined) => {
    byId.set(node.id, node);
    if (parent !== undefined) parentOf.set(node.id, parent);
    if (node.children && node.children.length > 0) containers.push(node);
    for (const child of node.children ?? []) walk(child, node.id);
  };
  for (const child of graph.children ?? []) walk(child, undefined);

  const ancestors = (id: string): string[] => {
    const out: string[] = [];
    for (let p = parentOf.get(id); p !== undefined; p = parentOf.get(p))
      out.push(p);
    return out;
  };
  // DG-122: `zoneDirection` holds each zone's own axis already resolved (`zoneDirections`,
  // layout-plan.ts); the one rule (`zone-direction.ts`) folds it down the ELK tree.
  const directed = new Map(
    [...byId.keys()].map((id) => [
      id,
      {
        parentId: parentOf.get(id),
        data: { direction: zoneDirection.get(id) },
      },
    ]),
  );
  const effective = (id: string | undefined): DiagramDirection =>
    effectiveZoneDirection(directed, id, rootDirection);

  const layoutDirection = (id: string | undefined): DiagramDirection => {
    const direction = effective(id);
    return id !== undefined && composition.get(id)?.arrangement === "parallel"
      ? direction === "LR"
        ? "TB"
        : "LR"
      : direction;
  };
  graph.layoutOptions = { ...graph.layoutOptions, ...CYCLE_BREAKING };

  const separate = new Set(
    containers
      .filter(
        (zone) =>
          composition.get(zone.id)?.arrangement ||
          composition.get(parentOf.get(zone.id) ?? "")?.act ||
          layoutDirection(zone.id) !== layoutDirection(parentOf.get(zone.id)),
      )
      .map((zone) => zone.id),
  );

  // Phase 2: the hierarchical ports each crossing edge needs, and its segments.
  const hierarchical = new Map<string, { id: string; side: string }[]>();
  const planned: ElkEdge[] = [];
  if (viaPorts && separate.size > 0) {
    const runs = new Set(separate);
    for (const zone of containers) {
      const parent = parentOf.get(zone.id);
      if (parent !== undefined && separate.has(parent)) runs.add(zone.id);
    }
    /** The run `id` is laid out in (`undefined`: the root's). */
    const runOf = (id: string) => ancestors(id).find((zone) => runs.has(zone));
    const holds = (zone: string | undefined, id: string) =>
      zone === undefined || ancestors(id).includes(zone);
    /** The stage of arrangement `zone` that is or holds `id` (-1: none). */
    const stageOf = (zone: string, id: string) =>
      (byId.get(zone)?.children ?? []).findIndex(
        (child) => child.id === id || ancestors(id).includes(child.id),
      );
    const isZone = new Set(containers.map((zone) => zone.id));
    const parallel = (zone: string) =>
      composition.get(zone)?.arrangement === "parallel";
    /** The flow a zone's ports face as a branch: a parallel zone's authored, unturned one. */
    const ownFlow = (zone: string) =>
      parallel(zone) ? effective(zone) : layoutDirection(zone);
    const handleSide = (edge: ElkEdge, end: "source" | "target") => {
      const handle = routing?.handles.get(edge.id)?.[end];
      return handle === undefined
        ? undefined
        : ELK_SIDE[typeof handle === "string" ? handle : handle.side];
    };
    /** The zones an end leaves through on its way to `other`, innermost first. */
    const exits = (from: string, other: string) => {
      const out: string[] = [];
      let at = from;
      for (
        let run = runOf(at);
        run !== undefined && !holds(run, other);
        run = runOf(run)
      ) {
        for (const zone of ancestors(at)) {
          if (zone === run) break;
          out.push(zone);
        }
        out.push(run);
        at = run;
      }
      return out;
    };
    interface Plan {
      edge: ElkEdge;
      source: string;
      target: string;
      up: string[];
      down: string[];
    }
    const plans: (Plan | ElkEdge)[] = [];
    for (const edge of graph.edges ?? []) {
      const source = edge.sources[0];
      const target = edge.targets[0];
      if (source === undefined || target === undefined) continue;
      if (
        ancestors(source).includes(target) ||
        ancestors(target).includes(source)
      )
        continue;
      const up = exits(source, target);
      const down = exits(target, source);
      plans.push(
        up.length || down.length ? { edge, source, target, up, down } : edge,
      );
    }
    // Bridged parallel zones: every edge crossing the zone passes straight into or out of
    // one of its branches there — a branch's own port, or a leaf branch's handle, on the
    // side the zone's authored flow enters or leaves by, which is also the flow of the run
    // the zone sits in (else its ports would sit across that run, and every edge would
    // have to come round to them) unless that run is bridged too. Branches sit across that flow
    // each in a layer of its own, so the straight line between the zone's border and the
    // branch is clear: ELK connects the zone's port outside only, and `collectRoutes`
    // draws that line (a bridge). Inside, the zone is then laid out as if nothing crossed
    // it — an edge from its port to a branch would need a routing channel beside the
    // branch, which moved a start-aligned branch off the leading border by 10 px.
    const straight = new Map<string, boolean>();
    for (const plan of plans) {
      if (!("up" in plan)) continue;
      for (const [list, kind, end] of [
        [plan.up, "out", plan.source],
        [plan.down, "in", plan.target],
      ] as const)
        list.forEach((zone, i) => {
          if (!parallel(zone)) return;
          const inner = i > 0 ? list[i - 1]! : end;
          const side =
            i > 0
              ? FLOW_SIDE[ownFlow(inner)][kind]
              : isZone.has(inner)
                ? undefined
                : handleSide(plan.edge, kind === "out" ? "source" : "target");
          straight.set(
            zone,
            (straight.get(zone) ?? true) &&
              parentOf.get(inner) === zone &&
              side === FLOW_SIDE[effective(zone)][kind],
          );
        });
    }
    // `containers` is in pre-order: a zone's run is decided before the zone.
    const bridged = new Set<string>();
    for (const { id } of containers) {
      const run = runOf(id);
      if (
        straight.get(id) &&
        (effective(id) === layoutDirection(run) ||
          (run !== undefined && bridged.has(run)))
      )
        bridged.add(id);
    }
    /**
     * The side a crossing edge enters (`in`) or leaves (`out`) `zone` by. A bridged
     * parallel zone and its branches face the authored flow (see above). Otherwise the
     * flow side of the run `zone` sits in, turned round inside an arrangement when the
     * other end lies against the stage order — except that a zone flowing across that run
     * faces its own flow, since ELK places a port across a zone's flow at a level of its
     * own and so moves the node it feeds into a layer of its own (two peers fed that way
     * stopped sharing a layer; checked in isolation). Between two such sibling zones the
     * edge keeps the run's flow at both ends: facing their own flows, every such edge
     * would leave one zone at its far end and enter the next at its near end, which
     * staggers a chain of them (the Answers example in LR grew from 1033 to 2811 px). A
     * parallel zone that is not bridged keeps the run's flow too: its partitions already
     * give every branch a layer of its own, and facing its turned flow sent every edge
     * round its side (the Answers example in TB).
     */
    const sideOf = (
      zone: string,
      kind: "in" | "out",
      other: string,
      outward: string | undefined,
    ) => {
      if (bridged.has(zone)) return FLOW_SIDE[effective(zone)][kind];
      const run = runOf(zone);
      if (run !== undefined && bridged.has(run))
        return FLOW_SIDE[ownFlow(zone)][kind];
      const across = (id: string) =>
        layoutDirection(id) !== layoutDirection(runOf(id));
      const frame =
        across(zone) &&
        !parallel(zone) &&
        !(outward !== undefined && runOf(outward) === run && across(outward))
          ? layoutDirection(zone)
          : layoutDirection(run);
      let facing = kind;
      if (
        frame === layoutDirection(run) &&
        run !== undefined &&
        composition.get(run)?.arrangement
      ) {
        const own = stageOf(run, zone);
        const far = stageOf(run, other);
        if (own >= 0 && far >= 0 && (kind === "out" ? far < own : far > own))
          facing = kind === "out" ? "in" : "out";
      }
      return FLOW_SIDE[frame][facing];
    };
    const taken = new Set((graph.edges ?? []).map((edge) => edge.id));
    const segmentId = (id: string, index: number) => {
      let next = `${id}#${index}`;
      while (taken.has(next)) next += "#";
      taken.add(next);
      return next;
    };
    for (const plan of plans) {
      if (!("up" in plan)) {
        planned.push(plan);
        continue;
      }
      const { edge, source, target, up, down } = plan;
      const port = (
        zone: string,
        kind: "in" | "out",
        outward: string | undefined,
      ) => {
        const id = `${zone}::${kind}:${edge.id}`;
        const list = hierarchical.get(zone) ?? [];
        list.push({
          id,
          side: sideOf(zone, kind, kind === "out" ? target : source, outward),
        });
        hierarchical.set(zone, list);
        return id;
      };
      const chain = [source];
      /** Segment index → the bridged zone, its port and what it bridges to. */
      const bridges = new Map<
        number,
        { zone: string; port: string; inner: string }
      >();
      up.forEach((zone, i) => {
        const id = port(zone, "out", up[i + 1] ?? down.at(-1));
        if (bridged.has(zone))
          bridges.set(chain.length - 1, {
            zone,
            port: id,
            inner: chain.at(-1)!,
          });
        chain.push(id);
      });
      for (let j = down.length - 1; j >= 0; j--) {
        const zone = down[j]!;
        const id = port(zone, "in", down[j + 1] ?? up.at(-1));
        chain.push(id);
        if (bridged.has(zone))
          bridges.set(chain.length - 1, { zone, port: id, inner: "" });
      }
      chain.push(target);
      for (const [index, bridge] of bridges)
        if (!bridge.inner) bridge.inner = chain[index + 1]!;
      const placement = routing?.labels.get(edge.id)?.placement;
      let label =
        placement === "TAIL"
          ? 0
          : placement === "HEAD"
            ? chain.length - 2
            : up.length;
      while (bridges.has(label)) label += placement === "HEAD" ? -1 : 1;
      for (let index = 0; index < chain.length - 1; index++) {
        const id = segmentId(edge.id, index);
        const bridge = bridges.get(index);
        segments.set(id, {
          edge: edge.id,
          index,
          count: chain.length - 1,
          label: index === label,
          ...(bridge ? { bridge: bridge.port } : {}),
        });
        if (bridge) {
          const end =
            bridge.inner === source
              ? "source"
              : bridge.inner === target
                ? "target"
                : undefined;
          const handle = end && routing?.handles.get(edge.id)?.[end];
          crossing.bridges?.set(bridge.port, {
            zone: bridge.zone,
            side:
              hierarchical.get(bridge.zone)?.find((p) => p.id === bridge.port)
                ?.side ?? "WEST",
            attach: end
              ? { node: bridge.inner, ...(handle ? { handle } : {}) }
              : { port: bridge.inner },
          });
          continue;
        }
        planned.push({
          ...edge,
          id,
          sources: [chain[index]!],
          targets: [chain[index + 1]!],
        });
      }
    }
  }
  const authored = graph.edges?.length ?? 0;
  // Phase 2: a hierarchical port sits where its zone's own layout put it, so straightening
  // the root's edges between such ports staggers the root's zones across the flow (the
  // Answers example grew 35 % taller). As inside zones (below), let BK compact them.
  if (
    hierarchical.size > 0 &&
    (graph.children ?? []).filter((child) => child.children?.length).length >= 2
  )
    graph.layoutOptions = {
      ...graph.layoutOptions,
      "elk.layered.nodePlacement.bk.edgeStraightening": "NONE",
    };

  for (const zone of containers) {
    const direction = layoutDirection(zone.id);
    const intent = composition.get(zone.id);
    const options: Record<string, string> = {
      ...zone.layoutOptions,
      "elk.direction": ELK_DIRECTION[direction],
      // DG-13: ELK reads a zone's inner spacing from the zone, not the root — without these
      // a zone fell back to ELK's 20 px and a label covered its nodes' titles (the ClickHouse
      // example's Confluent zone). Each zone gets the spacing of its own direction.
      // P4: library gap — `layoutFlowElk` sets `nodeSpacing`/`rankSpacing` on the root only
      // (layout-flow-elk.ts:189); proposed: apply them to every group too.
      "elk.spacing.nodeNode": String(NODE_SPACING),
      "elk.layered.spacing.nodeNodeBetweenLayers": String(
        RANK_SPACING[direction],
      ),
    };
    // Straightening cross-zone edges can lift a shorter nested zone above a taller
    // sibling and enlarge their parent. Let BK compact these compound siblings;
    // retain the default preference in leaf-only zones and at the graph root.
    if (
      (zone.children ?? []).filter((child) => child.children?.length).length >=
      2
    ) {
      options["elk.layered.nodePlacement.bk.edgeStraightening"] = "NONE";
    }
    if (intent?.arrangement) {
      options["elk.partitioning.activate"] = "true";
      options["elk.layered.considerModelOrder.strategy"] = "NODES_AND_EDGES";
      // Phase 2: forcing the model order also turns a stage's fixed handle ports on the
      // sides across the flow round (4 of 36 in isolation, none without it); partitions
      // and the order edges below keep the stage order.
      if (!viaPorts)
        options["elk.layered.crossingMinimization.forceNodeModelOrder"] =
          "true";
      // Parallel branches progress across the primary axis; each branch retains
      // its own inherited flow direction. Sequence follows the primary axis.
      for (const [index, child] of (zone.children ?? []).entries()) {
        child.layoutOptions = {
          ...child.layoutOptions,
          "elk.partitioning.partition": String(index),
        };
      }
      // Keep disconnected stages in the same layout component. These constraints
      // exist only in the ELK input, never in the rendered relationship model.
      const children = zone.children ?? [];
      for (let index = 1; index < children.length; index++) {
        graph.edges ??= [];
        graph.edges.push({
          id: `__layout-order:${zone.id}:${index}`,
          sources: [children[index - 1]!.id],
          targets: [children[index]!.id],
          layoutOptions: { "elk.layered.priority.direction": "100" },
        });
      }
    }
    if (intent?.align === "start" && intent.arrangement) {
      options["elk.layered.nodePlacement.strategy"] = "NETWORK_SIMPLEX";
      // ELK aligns connected ports, not node borders. Zero-offset layout-only
      // ports make the ordering constraints align the leading borders themselves.
      // ELK still computes every node position and routes every real connection.
      const children = zone.children ?? [];
      const anchored = new Set<string>();
      for (const child of children) {
        // A stage with hierarchical ports keeps them `FIXED_SIDE`; zero-offset
        // alignment ports would need `FIXED_POS` (see `refineLayout`).
        if (viaPorts && hierarchical.has(child.id)) {
          crossing.unanchored?.set(child.id, zone.id);
          continue;
        }
        anchored.add(child.id);
        const routed = child as ElkRoutedNode;
        routed.ports ??= [];
        for (const kind of ["in", "out"] as const)
          routed.ports.push({
            id: `__layout-align:${zone.id}:${child.id}:${kind}`,
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            layoutOptions: {
              "elk.port.side":
                direction === "LR"
                  ? kind === "in"
                    ? "WEST"
                    : "EAST"
                  : kind === "in"
                    ? "NORTH"
                    : "SOUTH",
            },
          });
        child.layoutOptions = {
          ...child.layoutOptions,
          "elk.portConstraints": "FIXED_POS",
        };
      }
      for (let index = 1; index < children.length; index++) {
        const before = children[index - 1]!.id;
        const after = children[index]!.id;
        if (anchored.has(before) && anchored.has(after))
          alignmentPorts.set(`__layout-order:${zone.id}:${index}`, {
            source: `__layout-align:${zone.id}:${before}:out`,
            target: `__layout-align:${zone.id}:${after}:in`,
          });
      }
    }
    if (separate.has(zone.id)) {
      options["elk.algorithm"] = "layered";
      options["elk.hierarchyHandling"] = "SEPARATE_CHILDREN";
      Object.assign(options, CYCLE_BREAKING);
      // Phase 2: with partitions, a cycle and an external port, GREEDY_MODEL_ORDER throws
      // (`UnsupportedConfigurationException`, a LAST_SEPARATE layer constraint); MODEL_ORDER
      // breaks the same cycles along the stage order (checked in isolation).
      if (viaPorts && intent?.arrangement)
        options["elk.layered.cycleBreaking.strategy"] = "MODEL_ORDER";
    } else if (ancestors(zone.id).some((a) => separate.has(a))) {
      options["elk.hierarchyHandling"] = "INCLUDE_CHILDREN";
    }
    zone.layoutOptions = options;
  }
  for (const [id, list] of hierarchical) {
    const zone = byId.get(id) as ElkRoutedNode | undefined;
    if (!zone) continue;
    zone.ports = [
      ...(zone.ports ?? []),
      ...list.map(({ id: port, side }) => ({
        id: port,
        width: 0,
        height: 0,
        layoutOptions: { "elk.port.side": side },
      })),
    ];
    // Never FIXED_POS (the ports have no position yet) and never FREE (ELK would choose
    // the side, and a chain could double back at the border).
    zone.layoutOptions = {
      ...zone.layoutOptions,
      "elk.portConstraints": "FIXED_SIDE",
    };
  }
  // Zones sized inside their parent's `DOWN` run (see `attachRouting`).
  const turned = new Set(
    containers
      .filter((zone) => !separate.has(zone.id) && effective(zone.id) === "TB")
      .map((zone) => zone.id),
  );
  const roleOf = (edge: ElkEdge): EdgeRole => {
    const segment = segments.get(edge.id);
    if (segment)
      return {
        id: segment.edge,
        source: segment.index === 0,
        target: segment.index === segment.count - 1,
        label: segment.label,
      };
    const via = lifted.get(edge.id);
    return {
      id: edge.id,
      source: !via?.source,
      target: !via?.target,
      label: true,
    };
  };
  if (separate.size === 0) {
    if (routing) attachRouting(graph, routing, roleOf, turned);
    return graph;
  }

  const edges: ElkEdge[] = [];
  if (viaPorts) edges.push(...planned, ...(graph.edges ?? []).slice(authored));
  else {
    /** The outermost separate zone around `id` (or `id` itself) that does not hold `other`. */
    const lift = (id: string, other: string): string => {
      const otherChain = new Set([other, ...ancestors(other)]);
      let outermost = id;
      for (const candidate of [id, ...ancestors(id)]) {
        if (separate.has(candidate) && !otherChain.has(candidate))
          outermost = candidate;
      }
      return outermost;
    };
    for (const edge of graph.edges ?? []) {
      const source = edge.sources[0];
      const target = edge.targets[0];
      if (source === undefined || target === undefined) continue;
      if (
        ancestors(source).includes(target) ||
        ancestors(target).includes(source)
      )
        continue;
      const from = lift(source, target);
      const to = lift(target, source);
      if (from !== source || to !== target) {
        lifted.set(edge.id, {
          ...(from === source ? {} : { source: from }),
          ...(to === target ? {} : { target: to }),
        });
      }
      if (from !== to) edges.push({ ...edge, sources: [from], targets: [to] });
    }
  }
  const decorated = { ...graph, edges };
  if (routing) attachRouting(decorated, routing, roleOf, turned);
  for (const edge of decorated.edges ?? []) {
    const ports = alignmentPorts.get(edge.id);
    if (ports) {
      edge.layoutOptions = {
        ...edge.layoutOptions,
        "elk.layered.priority.straightness": "1000",
      };
      edge.sources = [ports.source];
      edge.targets = [ports.target];
    }
  }
  return decorated;
}

/** An ELK graph's nodes, parents, port owners and node origins (root coordinates). */
function indexGraph(root: ElkRoutedNode) {
  const nodes = new Map<string, ElkRoutedNode>();
  const parent = new Map<string, ElkRoutedNode>();
  const owner = new Map<string, string>();
  const origin = new Map<string, { x: number; y: number }>();
  const edges: ElkRoutedEdge[] = [...(root.edges ?? [])];
  const walk = (node: ElkRoutedNode, x: number, y: number) => {
    for (const child of node.children ?? []) {
      const at = { x: x + (child.x ?? 0), y: y + (child.y ?? 0) };
      nodes.set(child.id, child);
      parent.set(child.id, node);
      origin.set(child.id, at);
      for (const port of child.ports ?? []) owner.set(port.id, child.id);
      edges.push(...(child.edges ?? []));
      walk(child, at.x, at.y);
    }
  };
  walk(root, 0, 0);
  /** Whether `id` lies (strictly) inside `zone`. */
  const within = (id: string, zone: string) => {
    for (let p = parent.get(id); p; p = parent.get(p.id))
      if (p.id === zone) return true;
    return false;
  };
  /** An edge between nodes inside `zone`, or between one and a port of `zone` itself. */
  const inside = (edge: ElkEdge, zone: string) => {
    const ends = [edge.sources[0] ?? "", edge.targets[0] ?? ""];
    const deep = ends.map((end) => within(owner.get(end) ?? end, zone));
    const onBorder = ends.map((end) => owner.get(end) === zone);
    return (
      (deep[0] || deep[1]) &&
      (deep[0] || onBorder[0]) &&
      (deep[1] || onBorder[1])
    );
  };
  const ports = new Map<string, ElkPort>();
  for (const node of nodes.values())
    for (const port of node.ports ?? []) ports.set(port.id, port);
  /** A port's point (root coordinates). */
  const portAt = (id: string) => {
    const port = ports.get(id);
    const at = origin.get(owner.get(id) ?? "");
    return port && at
      ? { x: at.x + (port.x ?? 0), y: at.y + (port.y ?? 0) }
      : undefined;
  };
  /** A leaf's handle point (root coordinates), as `attachRouting` puts its port. */
  const handleAt = (id: string, handle: RoutingHandle | undefined) => {
    const node = nodes.get(id);
    const at = origin.get(id);
    if (!node || !at || handle === undefined) return undefined;
    const point =
      typeof handle === "string"
        ? portPoint(handle, node.width ?? 0, node.height ?? 0)
        : { x: handle.x, y: handle.y };
    return { x: at.x + point.x, y: at.y + point.y };
  };
  return { nodes, parent, origin, edges, within, inside, portAt, handleAt };
}

/** `edge` with every route point and its label moved by (`dx`, `dy`). */
function shiftEdge(edge: ElkRoutedEdge, dx: number, dy: number) {
  const move = (point: { x: number; y: number }) => ({
    x: point.x + dx,
    y: point.y + dy,
  });
  return {
    ...edge,
    ...(edge.sections
      ? {
          sections: edge.sections.map((section) => ({
            ...section,
            startPoint: move(section.startPoint),
            endPoint: move(section.endPoint),
            ...(section.bendPoints
              ? { bendPoints: section.bendPoints.map(move) }
              : {}),
          })),
        }
      : {}),
    ...(edge.labels
      ? {
          labels: edge.labels.map((label) =>
            label.x === undefined || label.y === undefined
              ? label
              : { ...label, x: label.x + dx, y: label.y + dy },
          ),
        }
      : {}),
  };
}

/**
 * The border of a `width`×`height` box nearest to (`x`, `y`); at a corner, the one a route
 * leaving the box towards `away` (a relative direction) crosses.
 */
function nearestSide(
  x: number,
  y: number,
  width: number,
  height: number,
  away?: { x: number; y: number },
) {
  const distance: [string, number][] = [
    ["WEST", Math.abs(x)],
    ["EAST", Math.abs(width - x)],
    ["NORTH", Math.abs(y)],
    ["SOUTH", Math.abs(height - y)],
  ];
  const closest = Math.min(...distance.map(([, d]) => d));
  const sides = distance.filter(([, d]) => d - closest <= 0.5).map(([s]) => s);
  const leaving =
    away &&
    (Math.abs(away.x) >= Math.abs(away.y)
      ? away.x < 0
        ? "WEST"
        : "EAST"
      : away.y < 0
        ? "NORTH"
        : "SOUTH");
  return leaving && sides.includes(leaving) ? leaving : sides[0]!;
}

/**
 * Turns each `ready` stage of `next` (a copy of the last pass's input) into a box of the
 * size `laid` gave it, with its ports `FIXED_POS` where `laid` put them, the alignment ports
 * of its arrangement, and an own port wherever an edge ended on the stage itself. Its inner
 * edges leave the graph (`moveContent` brings them back), and each ordering edge between two
 * stages that now both have alignment ports is moved onto them.
 */
function freezeStages(
  next: ElkRoutedNode,
  laid: ElkRoutedNode,
  ready: readonly string[],
  unanchored: ReadonlyMap<string, string>,
  anchored: (stage: string) => boolean,
) {
  const tree = indexGraph(next);
  const done = indexGraph(laid);
  const routed = new Map(done.edges.map((edge) => [edge.id, edge]));
  next.edges = (next.edges ?? []).filter(
    (edge) => !ready.some((stage) => tree.inside(edge, stage)),
  );
  for (const stage of ready) {
    const node = tree.nodes.get(stage);
    const box = done.nodes.get(stage);
    const origin = done.origin.get(stage);
    const parent = tree.parent.get(stage);
    const zone = unanchored.get(stage);
    if (!node || !box || !origin || !parent || zone === undefined) continue;
    const width = box.width ?? 0;
    const height = box.height ?? 0;
    const ports: ElkPort[] = (box.ports ?? []).map((port) => ({
      id: port.id,
      x: port.x ?? 0,
      y: port.y ?? 0,
      width: 0,
      height: 0,
      layoutOptions: {
        "elk.port.side":
          port.layoutOptions?.["elk.port.side"] ??
          nearestSide(port.x ?? 0, port.y ?? 0, width, height),
      },
    }));
    for (const edge of next.edges) {
      for (const end of ["sources", "targets"] as const) {
        if (edge[end][0] !== stage) continue;
        const points = sectionPoints(routed.get(edge.id)?.sections ?? []);
        const point = end === "sources" ? points[0] : points.at(-1);
        const toward = end === "sources" ? points[1] : points.at(-2);
        if (!point) continue;
        const x = point.x - origin.x;
        const y = point.y - origin.y;
        const id = `${stage}::end:${edge.id}`;
        ports.push({
          id,
          x,
          y,
          width: 0,
          height: 0,
          layoutOptions: {
            "elk.port.side": nearestSide(
              x,
              y,
              width,
              height,
              toward && { x: toward.x - point.x, y: toward.y - point.y },
            ),
          },
        });
        edge[end] = [id];
      }
    }
    const flow: DiagramDirection =
      tree.nodes.get(zone)?.layoutOptions?.["elk.direction"] === "DOWN"
        ? "TB"
        : "LR";
    for (const kind of ["in", "out"] as const)
      ports.push({
        id: `__layout-align:${zone}:${stage}:${kind}`,
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        layoutOptions: { "elk.port.side": FLOW_SIDE[flow][kind] },
      });
    const kept = Object.fromEntries(
      Object.entries(node.layoutOptions ?? {}).filter(([key]) =>
        ["elk.partitioning.partition", "elk.alignment"].includes(key),
      ),
    );
    parent.children = (parent.children ?? []).map((child) =>
      child.id === stage
        ? {
            id: stage,
            width,
            height,
            layoutOptions: { ...kept, "elk.portConstraints": "FIXED_POS" },
            ports,
          }
        : child,
    );
  }
  for (const zone of new Set(ready.map((stage) => unanchored.get(stage)))) {
    const children = (zone && tree.nodes.get(zone)?.children) || [];
    for (let index = 1; index < children.length; index++) {
      const before = children[index - 1]!.id;
      const after = children[index]!.id;
      if (!anchored(before) || !anchored(after)) continue;
      const edge = next.edges.find(
        (e) => e.id === `__layout-order:${zone}:${index}`,
      );
      if (!edge) continue;
      edge.sources = [`__layout-align:${zone}:${before}:out`];
      edge.targets = [`__layout-align:${zone}:${after}:in`];
      edge.layoutOptions = {
        ...edge.layoutOptions,
        "elk.layered.priority.straightness": "1000",
      };
    }
  }
}

/**
 * Puts the content and inner routes of every frozen stage (this pass's and earlier ones')
 * from `previous` into `result`. A stage inside another frozen one moves with it.
 */
function moveContent(
  result: ElkRoutedNode,
  previous: ElkRoutedNode,
  stages: readonly string[],
) {
  const now = indexGraph(result);
  const then = indexGraph(previous);
  const moved: ElkRoutedEdge[] = [];
  const outermost = stages.filter(
    (stage) => !stages.some((other) => then.within(stage, other)),
  );
  for (const stage of outermost) {
    const from = then.origin.get(stage);
    const to = now.origin.get(stage);
    const box = now.nodes.get(stage);
    const content = then.nodes.get(stage);
    if (!from || !to || !box || !content) continue;
    box.children = content.children;
    for (const edge of then.edges)
      if (then.inside(edge, stage))
        moved.push(shiftEdge(edge, to.x - from.x, to.y - from.y));
  }
  result.edges = [...(result.edges ?? []), ...moved];
}

/**
 * Puts each bridged zone's ports (`ElkBridge`) where its bridges run straight: on the
 * zone's border, level with what they bridge to in `laid` — innermost zone first, so a
 * bridge to a nested bridged zone's port uses that port's new place. The zone's content
 * does not move with it (no edge inside the zone touches these ports), so the next pass
 * lays it out the same. Returns whether any port was placed.
 */
function placeBridges(
  next: ElkRoutedNode,
  laid: ElkRoutedNode,
  bridges: ReadonlyMap<string, ElkBridge>,
) {
  const tree = indexGraph(next);
  const done = indexGraph(laid);
  const depth = (zone: string) => {
    let d = 0;
    for (let p = done.parent.get(zone); p; p = done.parent.get(p.id)) d++;
    return d;
  };
  const placed = new Map<string, Point>();
  for (const [id, bridge] of [...bridges].sort(
    ([, a], [, b]) => depth(b.zone) - depth(a.zone),
  )) {
    const box = done.nodes.get(bridge.zone);
    const origin = done.origin.get(bridge.zone);
    const attach =
      "port" in bridge.attach
        ? (placed.get(bridge.attach.port) ?? done.portAt(bridge.attach.port))
        : done.handleAt(bridge.attach.node, bridge.attach.handle);
    const zone = tree.nodes.get(bridge.zone);
    const port = zone?.ports?.find((p) => p.id === id);
    if (!box || !origin || !attach || !zone || !port) continue;
    const at =
      bridge.side === "WEST" || bridge.side === "EAST"
        ? {
            x: bridge.side === "WEST" ? 0 : (box.width ?? 0),
            y: attach.y - origin.y,
          }
        : {
            x: attach.x - origin.x,
            y: bridge.side === "NORTH" ? 0 : (box.height ?? 0),
          };
    placed.set(id, { x: origin.x + at.x, y: origin.y + at.y });
    port.x = at.x;
    port.y = at.y;
    zone.layoutOptions = {
      ...zone.layoutOptions,
      "elk.portConstraints": "FIXED_POS",
    };
  }
  return placed.size > 0;
}

/**
 * Passes after the first, on the port graph:
 *
 * - Start-aligned stages that got hierarchical ports (`CrossingOptions.unanchored`). Their
 *   zero-offset alignment ports need `FIXED_POS`, which hierarchical ports cannot have
 *   before ELK places them; and ELK also places a stage's alignment ports inside the stage,
 *   where an extra one on the out side rearranges the stage's content (checked in
 *   isolation). So each such stage is laid out once more as what the pass before made it:
 *   a box of its size, every port fixed where ELK put it, plus the alignment ports. The
 *   arrangement then aligns the boxes like any other stage, and the stage's content and
 *   inner routes are moved along from the pass before. A stage that holds another such
 *   stage waits for it (innermost first, one pass per level).
 * - Bridged parallel zones (`CrossingOptions.bridges`): their ports fixed where the
 *   bridges run straight (`placeBridges`), in the pass after their content is final and
 *   before any stage that holds them is frozen.
 *
 * Should a pass fail, the one before stands.
 */
async function refineLayout(
  engine: FlowElkEngine,
  input: ElkRoutedNode,
  output: ElkRoutedNode,
  unanchored: ReadonlyMap<string, string>,
  bridges: ReadonlyMap<string, ElkBridge>,
): Promise<ElkRoutedNode> {
  const tree = indexGraph(input);
  const stages = [...unanchored.keys()];
  const zones = [...new Set([...bridges.values()].map((b) => b.zone))];
  const frozen = new Set<string>();
  /** Bridged zones whose ports were fixed in a pass before this one. */
  const settled = new Set<string>();
  const holds = (zone: string, id: string) =>
    id === zone || tree.within(id, zone);
  let before = input;
  let laid = output;
  const pass = async (next: ElkRoutedNode) => {
    try {
      return (await engine.layout(next as FlowElkGraph)) as ElkRoutedNode;
    } catch (error) {
      console.warn(
        "Atlas layout: ELK rejected a refining pass; keeping the pass before.",
        error,
      );
      return undefined;
    }
  };
  // One pass at a time, innermost first. A bridged zone's ports are fixed once no stage
  // inside it is still to be aligned (its content is final); a stage is frozen once no
  // stage inside it is still to be aligned and every bridged zone in it has been fixed (a
  // frozen stage keeps its content as the pass before left it).
  for (;;) {
    const ready = stages.filter(
      (stage) =>
        !frozen.has(stage) &&
        !stages.some(
          (other) => !frozen.has(other) && tree.within(other, stage),
        ) &&
        !zones.some((zone) => !settled.has(zone) && holds(stage, zone)),
    );
    const placeable = zones.filter(
      (zone) =>
        !settled.has(zone) &&
        !stages.some((stage) => !frozen.has(stage) && tree.within(stage, zone)),
    );
    if (ready.length === 0 && placeable.length === 0) return laid;
    const next = structuredClone(before);
    if (ready.length)
      freezeStages(
        next,
        laid,
        ready,
        unanchored,
        (stage) =>
          !unanchored.has(stage) || frozen.has(stage) || ready.includes(stage),
      );
    if (placeable.length)
      placeBridges(
        next,
        laid,
        new Map([...bridges].filter(([, b]) => placeable.includes(b.zone))),
      );
    const pristine = structuredClone(next);
    const result = await pass(next);
    if (!result) return laid;
    for (const stage of ready) frozen.add(stage);
    for (const zone of placeable) settled.add(zone);
    moveContent(result, laid, [...frozen]);
    before = pristine;
    laid = result;
  }
}

let elk: Promise<FlowElkEngine> | undefined;

/**
 * One ELK instance, loaded on first use (keeps elkjs out of the first chunk); shared by the
 * layered path and the DG-94 `swimlane-layered` family. A failed load is not cached: the next
 * call tries the import again.
 */
export function loadElk(): Promise<FlowElkEngine> {
  elk ??= import("elkjs/lib/elk.bundled.js")
    .then(({ default: ELK }) => new ELK())
    .catch((error: unknown) => {
      elk = undefined;
      throw error;
    });
  return elk;
}

export interface RunElkOptions {
  direction: DiagramDirection;
  /** Zone id → its own `direction:` (zones without one inherit). */
  zoneDirection: ReadonlyMap<string, DiagramDirection>;
  composition?: ReadonlyMap<string, ZoneComposition>;
  virtualGroups?: ReadonlySet<string>;
  /** Compound nodes: zones that have at least one child in `nodes`. */
  groups: { id: string; children: string[] }[];
  /** Labels, ports and zone minimum widths (wave-2 review M2/M5). */
  routing?: ElkRouting;
  /** DG-122 C: root child id → its story act (`applyActPartitions`). */
  actPartitions?: ReadonlyMap<string, number>;
  /**
   * DG-316: flows ELK ranks against their written order, as it does a `direction: back` flow
   * (a two-way flow the first pass wrapped round a box, `turnedFlows`).
   */
  reverse?: ReadonlySet<string>;
}

export type RunElkResult = FlowLayoutElkResult & {
  ms: number;
  /** Edge id → ELK's route, for every edge ELK routed between its real ends. */
  routes: ReadonlyMap<string, DataFlowEdgeRoute>;
};

/**
 * One layout through flow's `layoutFlowElk`, with the per-zone decoration above: one ELK
 * pass, plus the refining passes (`refineLayout`: one per level of start-aligned stages and
 * bridged zones), plus one with lifted edges should ELK reject a graph that has ports. A
 * split edge whose segments do not join gets the repair router's route.
 * `engine === "dagre"` means ELK failed and flow fell back (it logs a warning) — the
 * caller treats that as a failed layout.
 */
export async function runElk(
  nodes: Node[],
  edges: Edge[],
  options: RunElkOptions,
): Promise<RunElkResult> {
  const t0 = performance.now();
  // P4: library gap — `layoutFlowElk` returns the input `edges` unchanged (no bend points,
  // no label positions; DG-03-elk-nested.md gap 2). The wrapper below keeps ELK's own
  // result, and `collectRoutes` reads each edge's sections and label from it.
  let laidOut: ElkRoutedNode | undefined;
  const lifted: Lifted = new Map();
  const segments = new Map<string, ElkSegment>();
  const bridges = new Map<string, ElkBridge>();
  // Arrangements get other options with ports (`decorateElkGraph`).
  const arranged = options.groups.some(
    ({ id }) => options.composition?.get(id)?.arrangement,
  );
  const edgeById = new Map(edges.map((edge) => [edge.id, edge]));
  // Written reverse arrows retain IDs and rendering semantics, but layout ranks by the
  // actual information direction. Fixed handles and returned polylines remain truthful.
  const reversed = new Set(
    edges
      .filter((e) => e.data?.direction === "back" || options.reverse?.has(e.id))
      .map((e) => e.id),
  );
  const layoutEdges = edges.map((e) =>
    reversed.has(e.id) ? { ...e, source: e.target, target: e.source } : e,
  );
  const routing = options.routing
    ? {
        ...options.routing,
        labels: new Map(
          [...options.routing.labels].map(([id, label]) => [
            id,
            reversed.has(id) && label.placement
              ? {
                  ...label,
                  placement:
                    label.placement === "HEAD"
                      ? ("TAIL" as const)
                      : ("HEAD" as const),
                }
              : label,
          ]),
        ),
        handles: new Map(
          [...options.routing.handles].map(([id, h]) => [
            id,
            reversed.has(id) ? { source: h.target, target: h.source } : h,
          ]),
        ),
      }
    : undefined;
  const result = await layoutFlowElk(nodes, layoutEdges, {
    direction: options.direction,
    groups: options.groups,
    edgeRouting: "orthogonal",
    nodeSpacing: NODE_SPACING,
    rankSpacing: RANK_SPACING[options.direction],
    loadEngine: async () => {
      const engine = await loadElk();
      const attempt = async (
        graph: FlowElkGraph,
        crossing: "ports" | "lift",
      ) => {
        lifted.clear();
        segments.clear();
        const unanchored = new Map<string, string>();
        bridges.clear();
        const decorated = decorateElkGraph(
          graph,
          options.zoneDirection,
          options.direction,
          routing,
          lifted,
          options.composition,
          { crossing, segments, unanchored, bridges },
        );
        const removeVirtualPadding = (node: FlowElkGraph) => {
          if (options.virtualGroups?.has(node.id))
            node.layoutOptions = {
              ...node.layoutOptions,
              "elk.padding": "[top=0,left=0,bottom=0,right=0]",
              "elk.nodeSize.minimum": "(0,0)",
            };
          for (const child of node.children ?? []) removeVirtualPadding(child);
        };
        removeVirtualPadding(decorated);
        applyActPartitions(decorated, options.actPartitions, options.direction);
        for (const edge of decorated.edges ?? []) {
          const original = edgeById.get(segments.get(edge.id)?.edge ?? edge.id);
          if (original) {
            edge.layoutOptions = {
              ...edge.layoutOptions,
              "elk.layered.priority.direction":
                original.data?.layoutRole === "primary"
                  ? "10"
                  : original.data?.layoutRole === "secondary" ||
                      ["control", "access", "network"].includes(
                        String(original.data?.kind),
                      )
                    ? "0"
                    : "10",
            };
          }
        }
        const first =
          unanchored.size || bridges.size
            ? (structuredClone(decorated) as ElkRoutedNode)
            : undefined;
        const out = (await engine.layout(decorated)) as ElkRoutedNode;
        laidOut = first
          ? await refineLayout(engine, first, out, unanchored, bridges)
          : out;
        return laidOut as FlowElkGraph;
      };
      return {
        // Phase 2 safety net: should ELK reject the hierarchical-port graph, lay the same
        // input out once more the former way (crossing ends lifted to the separate zone,
        // `route.via`) before `layoutFlowElk` falls back to dagre.
        layout: async (graph) => {
          const pristine = structuredClone(graph);
          try {
            return await attempt(graph, "ports");
          } catch (error) {
            // Without a split edge, a bridge or an arrangement the lifted graph is the same
            // graph: no second try.
            if (!segments.size && !bridges.size && !arranged) throw error;
            console.warn(
              "Atlas layout: ELK rejected the hierarchical-port graph; laying it out again with lifted edges.",
              error,
            );
            return attempt(pristine, "lift");
          }
        },
      };
    },
  });
  const routes =
    result.engine === "elk" && laidOut
      ? collectRoutes(laidOut, lifted, segments, bridges)
      : new Map();
  for (const id of reversed) {
    const route = routes.get(id);
    if (route)
      routes.set(id, {
        ...route,
        points: [...route.points].reverse(),
        ...(route.via
          ? { via: { source: route.via.target, target: route.via.source } }
          : {}),
      });
  }
  // A split edge whose segments did not join (ELK left one unrouted) gets the repair
  // router's route between its real handles — not none, which a lifted edge never had.
  const split = new Set([...segments.values()].map((segment) => segment.edge));
  const broken = edges.filter((e) => split.has(e.id) && !routes.has(e.id));
  if (result.engine === "elk" && broken.length && options.routing)
    for (const [id, route] of repairSemanticRoutes(
      result.nodes,
      broken,
      routes,
      options.routing,
    ))
      routes.set(id, route);
  return { ...result, routes, ms: Math.round(performance.now() - t0) };
}
