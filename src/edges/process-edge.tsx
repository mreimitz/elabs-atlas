import { ProtocolLabelFrame } from "./protocol-label-frame";
import { protocolTextHeight, protocolLabelSize } from "./protocol-label-size";
import { useContext } from "react";
import {
  FLOW_EDGE_DEFAULTS,
  FlowEdgeLabel,
  FlowEdgePath,
  type EdgeProps,
} from "../compat/flow";
import { StoryHighlightContext } from "../story/highlight-context";
import type {
  ProcAssociationEdge,
  ProcNextEdge,
} from "../nodes/process/process-data";
import { ProcTextLines } from "../nodes/process/proc-text";
import type { ProcTextBlock } from "../spec/flow-spec/process-layout";
import {
  drawableMark,
  drawableTextLabel,
  routePoints,
} from "../layout/route-geometry";
import { CALM_LINE } from "./calm-ink";
import { roundedPath } from "./mk-arrow-edge";
import {
  ASSOCIATION_DASH,
  ASSOCIATION_WIDTH,
  NEXT_WIDTH,
  SLASH_STROKE,
  defaultSlash,
  procNextTooltip,
  routeNext,
} from "./process-edge-style";

/**
 * `proc/next` — one flow between two steps, drawn from the layout's orthogonal route
 * (`data.route.points`, absolute flow px; React Flow's own endpoints are ignored, the step's
 * handles are invisible anchors). Rounded bends like the marketecture arrow, a filled head at
 * the target (`routeNext` keeps the head clear of the last bend), the branch label (`Yes`, `No`
 * or `[condition]`) in a ground-coloured pill that fills exactly `route.label.box` (the family
 * leaves a few px between the label and its line, so the pill adds no padding), and for a
 * default flow a slash across the line at `route.defaultMark`. The line goes through
 * `FlowEdgePath`, which owns the focus indicator and the shared selected look.
 *
 * A guard is also written out as a tooltip ("Yes, when amount > 10k", `procNextTooltip`) on the
 * line and on the label. The accessible name is the edge object's `ariaLabel`
 * (`procNextAriaLabel`); the label and slash are `aria-hidden`, so a screen reader hears them
 * once. No motion of its own.
 */
export function ProcNextEdgeView(props: EdgeProps<ProcNextEdge>) {
  const { id, selected = false, data } = props;
  const highlighted = useContext(StoryHighlightContext);
  const route = data?.route;
  // Every route read goes through route-geometry: a route, label or mark that cannot be drawn
  // (a transition left it half-written, a stale shape) draws nothing rather than throwing.
  const points = routePoints(route);
  if (!route || !points) return null;
  const lit = highlighted !== null && highlighted.has(id);
  const dimmed = highlighted !== null && !lit;
  const width =
    NEXT_WIDTH + (lit ? FLOW_EDGE_DEFAULTS.selectedWidthIncrease : 0);
  const stroke = selected ? FLOW_EDGE_DEFAULTS.selectedStroke : CALM_LINE;
  const { path, head } = routeNext(points);
  const mark = drawableMark(route.defaultMark);
  const slash = mark ? defaultSlash(mark) : undefined;
  const label = drawableTextLabel<ProcTextBlock>(route.label);
  const tooltip = procNextTooltip(data);
  return (
    <>
      <FlowEdgePath
        id={id}
        path={path}
        selected={selected}
        stroke={CALM_LINE}
        strokeWidth={width}
        strokeOpacity={dimmed ? 0.35 : undefined}
        data-slot="proc-next"
        data-default={data?.default || undefined}
        data-dimmed={dimmed || undefined}
        data-lit={lit || undefined}
      />
      {tooltip ? (
        <path
          d={path}
          fill="none"
          stroke="transparent"
          strokeWidth={14}
          aria-hidden="true"
          data-slot="proc-next-tooltip"
          style={{ pointerEvents: "stroke" }}
        >
          <title>{tooltip}</title>
        </path>
      ) : null}
      {head ? (
        <polygon
          aria-hidden="true"
          data-slot="proc-next-head"
          points={head.map((p) => `${p.x},${p.y}`).join(" ")}
          fill={stroke}
          stroke={stroke}
          strokeWidth={1}
          strokeLinejoin="round"
          opacity={dimmed ? 0.35 : undefined}
          style={{ pointerEvents: "none" }}
        />
      ) : null}
      {slash ? (
        <line
          aria-hidden="true"
          data-slot="proc-next-default-mark"
          x1={slash[0].x}
          y1={slash[0].y}
          x2={slash[1].x}
          y2={slash[1].y}
          stroke={stroke}
          strokeWidth={SLASH_STROKE}
          strokeLinecap="round"
          opacity={dimmed ? 0.35 : undefined}
          style={{ pointerEvents: "none" }}
        />
      ) : null}
      {label ? (
        <FlowEdgeLabel
          x={label.box.x + label.box.width / 2}
          y={label.box.y + label.box.height / 2}
          aria-hidden={protocolLabelSize(data ?? {}) ? undefined : true}
          data-slot="proc-next-label"
          data-edge-id={id}
          className="nodrag nopan pointer-events-none"
          style={{ zIndex: 1000 }}
        >
          <ProtocolLabelFrame
            data={data ?? {}}
            width={label.box.width}
            height={label.box.height}
          >
            {label.lines.length ? (
              <span
                className={`block rounded-xs bg-background${tooltip ? " pointer-events-auto" : ""}`}
                title={tooltip}
                style={{
                  width: label.box.width,
                  height: protocolTextHeight(
                    data ?? {},
                    label.box.height,
                    label.lines.length > 0,
                  ),
                  opacity: dimmed ? 0.35 : undefined,
                }}
              >
                <ProcTextLines
                  block={{
                    ...label,
                    box: {
                      ...label.box,
                      height: protocolTextHeight(
                        data ?? {},
                        label.box.height,
                        label.lines.length > 0,
                      ),
                    },
                  }}
                  role="label"
                />
              </span>
            ) : null}
          </ProtocolLabelFrame>
        </FlowEdgeLabel>
      ) : null}
    </>
  );
}

/**
 * `proc/association` — the dashed connector from an annotation to the step it explains, over
 * `route.points`; no head. Named by the edge object's `ariaLabel`.
 */
export function ProcAssociationEdgeView(props: EdgeProps<ProcAssociationEdge>) {
  const { id, selected = false, data } = props;
  const highlighted = useContext(StoryHighlightContext);
  const points = routePoints(data?.route);
  if (!points) return null;
  const dimmed = highlighted !== null && !highlighted.has(id);
  const label = data?.route?.label;
  return (
    <>
      <FlowEdgePath
        id={id}
        path={roundedPath(points)}
        selected={selected}
        stroke={CALM_LINE}
        strokeWidth={ASSOCIATION_WIDTH}
        strokeDasharray={ASSOCIATION_DASH}
        strokeOpacity={dimmed ? 0.35 : undefined}
        data-slot="proc-association"
        data-dimmed={dimmed || undefined}
      />
      {label && data?.route?.labelAnchor ? (
        <line
          data-slot="proc-association-label-leader"
          aria-hidden="true"
          x1={data.route.labelAnchor.x}
          y1={data.route.labelAnchor.y}
          x2={Math.max(
            label.box.x,
            Math.min(data.route.labelAnchor.x, label.box.x + label.box.width),
          )}
          y2={Math.max(
            label.box.y,
            Math.min(data.route.labelAnchor.y, label.box.y + label.box.height),
          )}
          stroke={CALM_LINE}
          strokeWidth={1}
          strokeDasharray={ASSOCIATION_DASH}
          style={{ pointerEvents: "none" }}
        />
      ) : null}
      {label ? (
        <FlowEdgeLabel
          x={label.box.x + label.box.width / 2}
          y={label.box.y + label.box.height / 2}
          data-slot="proc-association-label"
          data-edge-id={id}
          className="nodrag nopan pointer-events-auto"
          style={{ zIndex: 1000 }}
        >
          <ProtocolLabelFrame
            data={data ?? {}}
            width={label.box.width}
            height={label.box.height}
          />
        </FlowEdgeLabel>
      ) : null}
    </>
  );
}
