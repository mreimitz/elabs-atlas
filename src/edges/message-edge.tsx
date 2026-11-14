import { useContext } from "react";
import {
  FLOW_EDGE_DEFAULTS,
  FlowEdgeLabel,
  FlowEdgePath,
  type EdgeProps,
} from "../compat/flow";
import { useInternalNode } from "@xyflow/react";
import { cn } from "@elabs-ai/components-ui";
import { StoryHighlightContext } from "../story/highlight-context";
import type {
  SeqMessageEdge,
  SeqMessageEdgeData,
} from "../nodes/sequence/sequence-data";
import { EdgeStoryMarkers } from "./edge-story-markers";
import { CLUSTER_CLASS } from "./edge-label-size";
import { CALM_LINE } from "./calm-ink";
import { KIND_STROKE_WIDTH } from "./edge-style";
import { ProtocolChip } from "./protocol-chip";
import { MESSAGE_LOOK, arrowHead, polylinePath } from "./message-edge-style";

/** Every message is drawn from its own route; there is no fallback, the layout always sets one. */
function MessageLabel({
  data,
  edgeId,
  selected,
  dimmed,
  lit,
}: {
  data: SeqMessageEdgeData;
  edgeId: string;
  selected: boolean;
  dimmed: boolean;
  lit: boolean;
}) {
  const box = data.route.labelBox;
  const hasPill =
    Boolean(data.protocol || data.protocolCatalog || data.protocolComponent) ||
    Boolean(data.security && data.security !== "none");
  if (!box || (!data.label && !hasPill)) return null;
  const self = data.kind === "self";
  return (
    <FlowEdgeLabel
      x={box.x + box.width / 2}
      y={box.y + box.height / 2}
      aria-hidden={
        data.protocolCatalog || data.protocolComponent ? undefined : true
      }
      data-slot="edge-label-cluster"
      data-message-label=""
      data-edge-id={edgeId}
      data-kind={data.kind}
      data-dimmed={dimmed || undefined}
      data-lit={lit || undefined}
      className="nodrag nopan pointer-events-auto"
      // Same layer as the architecture labels: above every node (see `EdgeLabelCluster`).
      style={{ zIndex: 1000 }}
    >
      <div
        className={cn(
          "flex items-end gap-1.5 whitespace-nowrap",
          self ? "justify-start" : "justify-center",
        )}
        style={{ width: box.width, height: box.height }}
      >
        {data.label ? (
          <span
            // The ground keeps a lifeline crossing the text from striking through it.
            className="rounded-xs bg-background px-0.5 text-caption text-foreground"
            data-slot="edge-label-cluster-name"
          >
            {data.label}
          </span>
        ) : null}
        {hasPill ? (
          <ProtocolChip
            data={{ ...data, secure: data.security }}
            badge={{
              className: cn(
                CLUSTER_CLASS.pill,
                selected ? "border-ring" : "border-border",
              ),
            }}
          />
        ) : null}
      </div>
    </FlowEdgeLabel>
  );
}

/**
 * The arrowhead on the last point. A filled head (sync, destroy, self) is a filled polygon.
 * An open head (async, return, create) is a three-point polyline: two strokes meeting at the
 * tip. A polygon would close its third side whatever its fill, which is UML's generalization
 * head, not an open arrowhead.
 */
export function MessageHeadShape({
  head,
  look,
  stroke,
  width,
  dimmed,
}: {
  head: readonly { x: number; y: number }[];
  look: "filled" | "open";
  stroke: string;
  width: number;
  dimmed?: boolean;
}) {
  const common = {
    "aria-hidden": true as const,
    "data-slot": "message-edge-head",
    "data-head": look,
    points: head.map((point) => `${point.x},${point.y}`).join(" "),
    stroke,
    strokeWidth: width,
    strokeLinejoin: "round" as const,
    strokeLinecap: "round" as const,
    style: { pointerEvents: "none" as const },
    opacity: dimmed ? 0.4 : undefined,
  };
  return look === "filled" ? (
    <polygon {...common} fill={stroke} />
  ) : (
    <polyline {...common} fill="none" />
  );
}

/**
 * `seq/message` — one message of a sequence diagram, drawn from the layout's route.
 *
 * - The polyline is `route.points` in flow coordinates; React Flow's own source/target
 *   coordinates are ignored (the participant's handles are invisible anchors).
 * - The line goes through `FlowEdgePath` (never `BaseEdge`), which owns the keyboard focus
 *   indicator and the shared `selected` look; the width is the architecture `data` flow's,
 *   the stroke the calm neutral line (`CALM_LINE`, DG-244). Dash and arrowhead come from
 *   `MESSAGE_LOOK`; the head is an explicit shape on the last point, so it needs no marker
 *   definition.
 * - The label box carries the text and the same protocol/security chip as an architecture
 *   flow's; `step` shows the architecture flow's story marker.
 * - No animation of its own, so there is nothing for reduced motion to stop.
 *
 * The edge's accessible name is the edge object's `ariaLabel` (`messageAriaLabel`); the label
 * and legacy chips are `aria-hidden`; catalog chips expose a separate details trigger.
 */
export function MessageEdge(props: EdgeProps<SeqMessageEdge>) {
  const { id, source, target, selected = false } = props;
  const data = props.data;
  const highlighted = useContext(StoryHighlightContext);
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  if (!data?.route || data.route.points.length < 2) return null;
  const look = MESSAGE_LOOK[data.kind];
  const lit = highlighted !== null && highlighted.has(id);
  const dimmed = highlighted !== null && !lit;
  const width =
    KIND_STROKE_WIDTH.data +
    (lit ? FLOW_EDGE_DEFAULTS.selectedWidthIncrease : 0);
  const stroke = selected ? FLOW_EDGE_DEFAULTS.selectedStroke : CALM_LINE;
  const points = data.route.points;
  const head = arrowHead(points);
  const last = points[points.length - 1]!;
  const first = points[0]!;
  const mid = {
    x: (first.x + last.x) / 2,
    y: data.route.y,
  };
  const markerAt =
    data.kind === "self"
      ? {
          x: Math.max(...points.map((point) => point.x)) + 16,
          y: data.route.y + (data.route.loop?.height ?? 0) / 2,
        }
      : { x: mid.x, y: mid.y + 16 };
  return (
    <>
      <FlowEdgePath
        id={id}
        path={polylinePath(points)}
        selected={selected}
        stroke={CALM_LINE}
        strokeWidth={width}
        strokeDasharray={look.dash}
        data-slot="message-edge"
        data-kind={data.kind}
        data-head={look.head}
        data-line-style={look.dash ? "dashed" : "solid"}
        data-dimmed={dimmed || undefined}
        data-lit={lit || undefined}
      />
      {head ? (
        <MessageHeadShape
          head={head}
          look={look.head}
          stroke={stroke}
          width={width}
          dimmed={dimmed}
        />
      ) : null}
      <MessageLabel
        data={data}
        edgeId={id}
        selected={selected}
        dimmed={dimmed}
        lit={lit}
      />
      {look.cue ? (
        <FlowEdgeLabel
          x={mid.x}
          y={mid.y + 11}
          aria-hidden="true"
          data-slot="message-edge-cue"
          className="text-meta text-muted-foreground"
          style={{ zIndex: 1000 }}
        >
          {look.cue}
        </FlowEdgeLabel>
      ) : null}
      {data.step !== undefined ? (
        <EdgeStoryMarkers
          x={markerAt.x}
          y={markerAt.y + (look.cue ? 14 : 0)}
          data={{ step: data.step, label: data.label }}
          source={String(sourceNode?.data.title ?? source)}
          target={String(targetNode?.data.title ?? target)}
          dimmed={dimmed}
          lit={lit}
        />
      ) : null}
    </>
  );
}
