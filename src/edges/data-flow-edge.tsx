import { edgeMarkerSpot } from "../story/marker-placement";
import {
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import {
  liftedFlows,
  liftedMarkerRows,
  refitCrosscutRoute,
  sameLiftedFlows,
  type RefitBox,
} from "./crosscut-refit";
import {
  FLOW_EDGE_DEFAULTS,
  FlowEdgePath,
  getSmoothStepPath,
  type EdgeProps,
  type Edge,
} from "../compat/flow";
// DG-243: a flow's motion is the particle layer's beam; the path only says which one.
import { flowMotionAttributes } from "../particles/profiles";
// P4: library gap — `useInternalNode` and `useStore` are not re-exported by `@elabs-ai/components-flow`
// (its own `FlowFloatingEdge` imports it from the engine); see DG-07-edge-primitives.md.
import { useInternalNode, useStore, useStoreApi } from "@xyflow/react";
import type {
  DataFlowEdge as DataFlowEdgeType,
  DataFlowEdgeData,
} from "./data-flow-edge-data";
import { groupFlowLabels, type FlowLabelGroup } from "./group-flow-labels";
import { measureLabelCluster } from "./edge-label-size";
import { EdgeLabelCluster } from "./edge-label-cluster";
import { EdgeStoryMarkers } from "./edge-story-markers";
import {
  flowStroke,
  KIND_STROKE_WIDTH,
  resolveDash,
  resolveLineStyle,
} from "./edge-style";
import {
  fitRoute,
  polylineMidpoint,
  roundedOrthogonalPath,
  type EndBox,
} from "./route-path";
import { hoppedOrthogonalPath } from "./hop-path";
import { floatsOnZone, isZoneNode, resolveEdgeEnds } from "./zone-endpoint";
import {
  createLabelRegistry,
  type LabelRegistry,
} from "./rendered-label-groups";
import { EdgeLabelGroupChip } from "./edge-label-group-chip";
import { FlowSourceDot, flowSourceDot } from "./flow-source-dot";
import { useContext } from "react";
import { StoryHighlightContext } from "../story/highlight-context";

interface SharedLabelState {
  group: FlowLabelGroup;
  selected: boolean;
  preceding: { data: DataFlowEdgeData; count: number }[];
}

// React Flow replaces the edge array for graph/selection changes. Share one grouping
// pass across all edge renderers, and keep each selector stable between those changes.
const labelStates = new WeakMap<
  readonly Edge[],
  Map<string, SharedLabelState>
>();
function sharedLabels(edges: readonly Edge[]): Map<string, SharedLabelState> {
  const cached = labelStates.get(edges);
  if (cached) return cached;
  const groups = groupFlowLabels(edges);
  const selectedIds = new Set(
    edges.filter((edge) => edge.selected).map((edge) => edge.id),
  );
  const states = new Map<string, SharedLabelState>();
  const byId = new Map(edges.map((edge) => [edge.id, edge]));
  const unique = [...new Set(groups.values())].sort((a, b) =>
    a.ownerId < b.ownerId ? -1 : 1,
  );
  for (const group of unique) {
    const preceding = unique
      .slice(0, unique.indexOf(group))
      .filter(
        (peer) =>
          peer.endpoint === group.endpoint &&
          peer.endpointId === group.endpointId &&
          peer.handle === group.handle,
      )
      .map((peer) => ({
        data: byId.get(peer.ownerId)?.data ?? {},
        count: peer.memberIds.length,
      }));
    const state = {
      group,
      preceding,
      selected: group.memberIds.some((member) => selectedIds.has(member)),
    };
    for (const id of group.memberIds) states.set(id, state);
  }
  labelStates.set(edges, states);
  return states;
}

// One registry per canvas (keyed by its store's `subscribe`, the one identity `useStoreApi`
// keeps stable; the api object itself is re-created per calling component): every caption publishes where it is really drawn, and captions
// whose boxes overlap there collapse into one "N flows" chip (see rendered-label-groups.ts).
const registries = new WeakMap<object, LabelRegistry>();
function registryFor(canvasKey: object): LabelRegistry {
  let registry = registries.get(canvasKey);
  if (!registry) {
    registry = createLabelRegistry();
    registries.set(canvasKey, registry);
  }
  return registry;
}

/**
 * DG-119 C: a `beside`/`turn` label that fell back to `numbered` (`route.labelPlaced`) is drawn
 * numbered even after a words-only patch replaced the edge data and kept only the route.
 */
function withLabelFallback(data: DataFlowEdgeData): DataFlowEdgeData {
  const route = data.route;
  if (
    route?.labelPlaced !== "numbered" ||
    route.labelIndex === undefined ||
    (data.labelMode === "numbered" && data.labelIndex === route.labelIndex)
  )
    return data;
  return { ...data, labelMode: "numbered", labelIndex: route.labelIndex };
}

/**
 * Whether flow `id` is one of the walk-through's lit flows (or the folded-group proxy carrying
 * one); every other flow is dimmed while a step is shown. DG-138: exported so a story figure's
 * dimmed set is tested against the same rule.
 */
export function isHighlighted(
  id: string,
  highlighted: ReadonlySet<string>,
): boolean {
  return (
    highlighted.has(id) ||
    (id.startsWith("flow-group-proxy__") &&
      [...highlighted].some((edgeId) => id.endsWith(`__${edgeId}`)))
  );
}

/** Corner radius of the orthogonal path, in flow px. */
const CORNER_RADIUS = 8;

/** A live node's box in flow coordinates, for `fitRoute`. */
function endBox(node: ReturnType<typeof useInternalNode>): EndBox | undefined {
  const width = node?.measured.width;
  const height = node?.measured.height;
  if (!node || !width || !height) return undefined;
  const { x, y } = node.internals.positionAbsolute;
  return { x, y, width, height, zone: isZoneNode(node) };
}

/**
 * An architecture flow (plan D12): `kind`, `style`, `animated`, `secure`, `direction`,
 * `step`, `protocol`, `schedule`, with an optional floating end on a zone's border.
 *
 * - Drawn through `FlowEdgePath` (never `BaseEdge`), which owns the compound keyboard
 *   focus indicator and the shared `selected` look; the stroke width is its default
 *   (`FLOW_EDGE_DEFAULTS.strokeWidth`) — no width literal here.
 * - The paint is a token reference per kind (`KIND_STROKE`), passed as `stroke`, because
 *   `FlowEdgePath` paints inline and a `stroke-*` class would never show.
 * - Arrowheads arrive as `props.markerStart`/`props.markerEnd` (`url(#…)` strings React
 *   Flow builds from the edge object's marker fields — `edgeMarkers(kind, direction)`).
 * - DG-243: motion (`animation`, `frequency`, the older `animated`) is never drawn here: the
 *   path names its resolved style in `data-motion`/`data-frequency` and the particle layer
 *   draws the beam, so a still export and a reduced-motion view carry none. An edge object's
 *   own `animated: true` keeps React Flow's dash march off.
 */
export function DataFlowEdge(props: EdgeProps<DataFlowEdgeType>) {
  const {
    id,
    source,
    target,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    markerStart,
    markerEnd,
    selected,
    animated: edgeAnimated,
    style,
  } = props;
  const data = withLabelFallback(props.data ?? {});
  const kind = data.kind ?? "data";
  const direction = data.direction ?? "forward";
  // DG-18: the step walk-through draws the current step's flows wider (width, not colour) and
  // dims every other flow.
  const highlighted = useContext(StoryHighlightContext);
  const shared = useStore((state) => sharedLabels(state.edges).get(id));
  const group = shared?.group;
  const registry = registryFor(useStoreApi().subscribe);
  const overlap = useSyncExternalStore(
    registry.subscribe,
    () => registry.groupOf(id),
    () => undefined,
  );
  // DG-232: a lifted crosscut route is lit when any flow it draws is.
  const drawsFor = data.route?.crosscut?.flows;
  // DG-241: the flows this lifted route draws besides its own; they draw nothing themselves,
  // so the route shows them selected and carries their story markers.
  const lifted = useStore(
    (state) =>
      liftedFlows(
        id,
        drawsFor,
        (flowId) => state.edgeLookup.get(flowId),
        (nodeId) => String(state.nodeLookup.get(nodeId)?.data.title ?? nodeId),
      ),
    sameLiftedFlows,
  );
  const selectedHere = selected || lifted.some((flow) => flow.selected);
  const lit =
    highlighted !== null &&
    (isHighlighted(id, highlighted) ||
      (drawsFor?.some((member) => isHighlighted(member, highlighted)) ??
        false));
  const labelLit =
    highlighted !== null &&
    (group
      ? group.memberIds.some((member) => isHighlighted(member, highlighted))
      : lit);
  const dimmed = highlighted !== null && !lit;
  // DG-241: the boxes a lifted crosscut route joins, as they stand now (one string, so the
  // edge renders again only when one of them moves).
  const fit = data.route?.crosscutFit;
  const fitBoxes = useStore((state) =>
    fit
      ? [fit.bar, ...fit.content, ...fit.members]
          .map((nodeId) => {
            const node = state.nodeLookup.get(nodeId);
            const width = node?.measured.width;
            const height = node?.measured.height;
            if (!node || node.hidden || !width || !height) return "";
            const { x, y } = node.internals.positionAbsolute;
            return `${nodeId}\u0000${x}\u0000${y}\u0000${width}\u0000${height}`;
          })
          .join("\u0001")
      : "",
  );
  const drawnRoute = useMemo(() => {
    if (!data.route?.crosscut?.flows) return undefined;
    const live = new Map<string, RefitBox>();
    for (const entry of fitBoxes ? fitBoxes.split("\u0001") : []) {
      const [nodeId, x, y, width, height] = entry.split("\u0000");
      if (nodeId && width)
        live.set(nodeId, {
          x: Number(x),
          y: Number(y),
          width: Number(width),
          height: Number(height),
        });
    }
    return refitCrosscutRoute(data.route, (nodeId) => live.get(nodeId));
  }, [data.route, fitBoxes]);
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  // The separate zones a lifted route stops at (`route.via`); `""` matches no node.
  const viaSource = useInternalNode(data.route?.via?.source ?? "");
  const viaTarget = useInternalNode(data.route?.via?.target ?? "");

  const ends = resolveEdgeEnds({
    floating: floatsOnZone(data),
    source: { x: sourceX, y: sourceY, position: sourcePosition },
    target: { x: targetX, y: targetY, position: targetPosition },
    sourceNode,
    targetNode,
  });
  // Wave-2 review M2: ELK's route (bend points round other nodes and zones) with its label
  // where ELK placed it, clear of titles, headers and other labels — while the route still
  // meets the rendered ends (`fitRoute` snaps an end within a few px onto its handle, or
  // keeps a zone end on the zone's border). A drag, a resize or a collapse before its
  // re-layout moves an end away: then the smooth step between the handles, as before.
  // DG-232: a crosscut route runs between the content's border and the bar's, not between
  // the handles: its points are drawn as laid out. DG-241: refitted to the boxes as they stand
  // when one moved before the next layout (a drag).
  const routed = drawnRoute
    ? drawnRoute.points.map((point) => ({ ...point }))
    : data.route
      ? fitRoute(
          data.route.points,
          {
            live: ends.source,
            position: ends.source.position,
            box: endBox(sourceNode),
            via: data.route.via?.source ? endBox(viaSource) : undefined,
          },
          {
            live: ends.target,
            position: ends.target.position,
            box: endBox(targetNode),
            via: data.route.via?.target ? endBox(viaTarget) : undefined,
          },
        )
      : undefined;
  let path: string;
  let labelX: number;
  let labelY: number;
  if (routed) {
    // DG-235: a bridge where this route hops over another (`route.hops`).
    const hops = (drawnRoute ?? data.route)?.hops;
    path = hops?.length
      ? hoppedOrthogonalPath(routed, CORNER_RADIUS, hops)
      : roundedOrthogonalPath(routed, CORNER_RADIUS);
    const box = (drawnRoute ?? data.route)?.label;
    const anchor = box
      ? { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      : polylineMidpoint(routed);
    labelX = anchor.x;
    labelY = anchor.y;
  } else {
    [path, labelX, labelY] = getSmoothStepPath({
      sourceX: ends.source.x,
      sourceY: ends.source.y,
      sourcePosition: ends.source.position,
      targetX: ends.target.x,
      targetY: ends.target.y,
      targetPosition: ends.target.position,
      borderRadius: CORNER_RADIUS,
    });
  }

  // Manual layout and a drag can have no valid ELK label box. Anchor the shared
  // caption at its common end; CSS offsets it by its own size, clear of that node.
  const labelEnd = group && !routed ? ends[group.endpoint] : undefined;
  const [captionOffset, setCaptionOffset] = useState(0);
  const needsFallback = Boolean(labelEnd);
  useLayoutEffect(() => {
    // Distinct captions sharing a manual port form a stack, using the same measured
    // boxes as ELK. Measure after commit; never mutate the DOM during render.
    setCaptionOffset(
      needsFallback
        ? (shared?.preceding ?? []).reduce(
            (offset, peer) =>
              offset +
              (measureLabelCluster(peer.data, peer.count)?.height ?? 0) +
              8,
            0,
          )
        : 0,
    );
  }, [needsFallback, shared]);
  if (labelEnd) {
    labelX =
      labelEnd.x +
      (labelEnd.position === "left"
        ? -12
        : labelEnd.position === "right"
          ? 12
          : 0);
    labelY =
      labelEnd.y +
      (labelEnd.position === "bottom"
        ? 12 + captionOffset
        : -12 - captionOffset);
  }

  // A routed flow's marker stands beside the label's segment, across the line from the label
  // (`edgeMarkerSpot`), never on the line.
  const markerSpot = routed
    ? edgeMarkerSpot(routed, (drawnRoute ?? data.route)?.label)
    : { x: labelX, y: labelY };

  // Publish the caption's real anchor so overlapping captions can fold into one chip.
  const captionText =
    typeof data.label === "string" && data.label.trim() !== ""
      ? data.label
      : undefined;
  // DG-232: a flow drawn by another flow's crosscut route publishes no caption.
  const drawsCaption =
    captionText !== undefined &&
    !data.route?.crosscut?.drawnBy &&
    (!group || group.ownerId === id);
  const captionSize = measureLabelCluster(data, group?.memberIds.length);
  const captionWidth = captionSize?.width ?? 120;
  const captionHeight = captionSize?.height ?? 24;
  useLayoutEffect(() => {
    if (!drawsCaption || captionText === undefined) {
      registry.retract(id);
      return;
    }
    registry.publish({
      id,
      x: labelX,
      y: labelY,
      width: captionWidth,
      height: captionHeight,
      label: captionText,
    });
  }, [
    registry,
    id,
    drawsCaption,
    captionText,
    labelX,
    labelY,
    captionWidth,
    captionHeight,
  ]);
  useLayoutEffect(() => () => registry.retract(id), [registry, id]);

  const lineStyle = resolveLineStyle(kind, data.style);
  // DG-243: React Flow's `.animated` rule would march an edge object's own `animated: true`.
  const motionStyle = edgeAnimated ? { animation: "none" } : undefined;
  const motion = flowMotionAttributes({
    kind,
    schedule: data.schedule,
    animation: data.animation,
    frequency: data.frequency,
    edgeAnimated,
  });

  // DG-242: the one paint of the line, its arrowheads and its open source circle.
  const stroke = flowStroke(kind, data);
  // DG-242: the open circle stands where the DRAWN route leaves (a lifted crosscut route's
  // content-border end included, DG-232).
  const sourceDot = flowSourceDot(
    routed ?? [ends.source, ends.target],
    kind,
    direction,
  );

  // DG-232: a flow another flow draws on a crosscut route (`route.crosscut.drawnBy`).
  if (data.route?.crosscut?.drawnBy) return null;
  return (
    <>
      <FlowEdgePath
        id={id}
        path={path}
        selected={selectedHere}
        stroke={stroke}
        // DG-20: the kind's width rung; a lit step draws one selection increment wider.
        strokeWidth={
          KIND_STROKE_WIDTH[kind] +
          (lit ? FLOW_EDGE_DEFAULTS.selectedWidthIncrease : 0)
        }
        strokeDasharray={resolveDash(lineStyle)}
        markerStart={markerStart}
        markerEnd={markerEnd}
        data-slot="data-flow-edge"
        data-kind={kind}
        data-line-style={lineStyle}
        data-direction={direction}
        data-schedule={data.schedule}
        data-routed={routed ? "elk" : "step"}
        {...motion}
        data-dimmed={dimmed || undefined}
        data-focal={data.focal || undefined}
        data-muted={data.muted || undefined}
        data-lit={lit || undefined}
        style={motionStyle || style ? { ...motionStyle, ...style } : undefined}
      />
      <FlowSourceDot at={sourceDot} stroke={stroke} dimmed={dimmed} />
      {overlap && overlap.ownerId === id && (
        <EdgeLabelGroupChip
          ownerId={id}
          x={overlap.x}
          y={overlap.y}
          labels={overlap.labels}
          selected={selected}
          dimmed={highlighted !== null && !labelLit}
          lit={labelLit}
        />
      )}
      {!overlap && (!group || group.ownerId === id) && (
        <>
          <EdgeLabelCluster
            edgeId={id}
            anchorSide={labelEnd?.position}
            groupSize={group?.memberIds.length}
            x={labelX}
            y={labelY}
            data={data}
            kind={kind}
            selected={shared?.selected ?? selectedHere}
            dimmed={highlighted !== null && !labelLit}
            lit={labelLit}
          />
          <EdgeStoryMarkers
            x={routed ? markerSpot.x : labelX}
            y={
              routed
                ? markerSpot.y
                : labelY +
                  (measureLabelCluster(data, group?.memberIds.length)?.height ??
                    0) /
                    2 +
                  16
            }
            data={data}
            source={String(sourceNode?.data.title ?? source)}
            target={String(targetNode?.data.title ?? target)}
            anchorSide={labelEnd?.position}
            dimmed={highlighted !== null && !labelLit}
            lit={labelLit}
          />
          {/* DG-241: the markers of the flows this lifted route draws, below its own. */}
          {lifted.map((flow, index) => (
            <EdgeStoryMarkers
              key={flow.id}
              x={markerSpot.x}
              y={markerSpot.y + liftedMarkerRows(data, lifted, index) * 30}
              data={flow.data}
              source={flow.source}
              target={flow.target}
              dimmed={highlighted !== null && !labelLit}
              lit={labelLit}
            />
          ))}
        </>
      )}
    </>
  );
}
