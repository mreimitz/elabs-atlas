import { ProtocolLabelFrame } from "./protocol-label-frame";
import { protocolTextHeight, protocolLabelSize } from "./protocol-label-size";
/**
 * Provenance. Adapted from the owner's copy-own brand-ui registry block `data-model-viewer-01`
 * (source: elabs-components/registry/blocks/data-model-viewer-01/relation-edge.tsx, brand-ui
 * repo HEAD 0a51fa69, MIT, same owner).
 *
 * What changed: the block draws a smooth-step path between React Flow's own endpoints and marks
 * only "many" and "one". Here the line is the layout's route (`data.route.points`, absolute flow
 * pixels; React Flow's endpoints are ignored), its bends are rounded by the shared helper, and
 * both ends carry the full crow's-foot marks of their cardinality (src/edges/erd-end-marks.ts).
 * Kept: the line goes through `FlowEdgePath` (the package's keyboard focus indicator and
 * selected look), the ring is filled with the canvas colour, de-emphasis is never by opacity of
 * the mark alone. Added: the identifying (heavier) line, the label at its box, the tooltip.
 */
import {
  FLOW_EDGE_DEFAULTS,
  FlowEdgeLabel,
  FlowEdgePath,
} from "../compat/flow";
import type { EdgeProps } from "../compat/flow";
import { useStore, type ReactFlowState } from "@xyflow/react";
import type { ErdPoint } from "../spec/flow-spec/erd-layout";
import type { ErdRelationEdge } from "../nodes/erd/erd-data";
import { CARDINALITY_WORDS } from "../nodes/erd/erd-data";
import { CALM_LINE } from "./calm-ink";
import {
  endMarks,
  markScale,
  marksPath,
  marksRing,
  sharedSpreadLimit,
} from "./erd-end-marks";
import { roundedPolyline } from "./rounded-path";

const zoomOf = (state: ReactFlowState) => state.transform[2];

/** Line weights: an identifying relation is heavier. */
export const RELATION_WIDTH = 1.5;
export const IDENTIFYING_WIDTH = 2.5;

const isOrthogonal = (points: readonly ErdPoint[]) =>
  points.every((p, i) => {
    const q = points[i + 1];
    return !q || p.x === q.x || p.y === q.y;
  });

/** Rounded corners where the route is orthogonal, straight segments otherwise. */
export function erdRoutePath(points: readonly ErdPoint[]): string {
  return isOrthogonal(points)
    ? roundedPolyline(points)
    : points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join("");
}

/**
 * What the tooltip says: the relation in words (`data.name`, set by `decorateErdGraph`), with
 * the authored description after it; before decoration, just the cardinalities.
 */
export function erdRelationTooltip(
  data: NonNullable<ErdRelationEdge["data"]>,
): string {
  const name =
    data.name ??
    `${CARDINALITY_WORDS[data.fromCardinality]} to ${CARDINALITY_WORDS[data.toCardinality]}`;
  return data.description ? `${name}. ${data.description}` : name;
}

/**
 * `erd/relation` — one relation between two entities (or an entity and itself), drawn from the
 * layout's route with crow's-foot end marks: `fromCardinality` at the source end,
 * `toCardinality` at the target end, each read outward from the border (the maximum first, the
 * minimum beside it). An identifying relation has a heavier line. The label sits in a
 * ground-coloured pill that fills `route.label.box`.
 *
 * The accessible name is the edge object's `ariaLabel` (`relationAriaLabel`); the marks and
 * the label are `aria-hidden`, so a screen reader hears the relation once. The tooltip repeats
 * it on the line. No motion of its own.
 */
export function ErdRelationEdgeView(props: EdgeProps<ErdRelationEdge>) {
  const { id, selected = false, data } = props;
  // Below zoom 1 the end marks are enlarged so they stay readable (`markScale`).
  const zoom = useStore(zoomOf);
  const route = data?.route;
  if (!data || !route || route.points.length < 2) return null;
  const points = route.points;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const width = data.identifying ? IDENTIFYING_WIDTH : RELATION_WIDTH;
  const paintWidth =
    width + (selected ? FLOW_EDGE_DEFAULTS.selectedWidthIncrease : 0);
  const stroke = selected ? FLOW_EDGE_DEFAULTS.selectedStroke : CALM_LINE;
  const path = erdRoutePath(points);
  // The two ends of a self relation sit on one side of one card, possibly only `2 * selfSplit`
  // apart: their sideways spread is limited so the marks never cross.
  const spread = sharedSpreadLimit(
    first,
    last,
    props.source === props.target && route.sourceSide === route.targetSide,
    // The widest line this edge can paint, so the scale does not change when it is selected.
    width + FLOW_EDGE_DEFAULTS.selectedWidthIncrease,
  );
  const sourceScale = markScale(zoom, data.fromCardinality, spread);
  const targetScale = markScale(zoom, data.toCardinality, spread);
  const ends = [
    {
      key: "source",
      marks: endMarks(
        first,
        route.sourceSide,
        data.fromCardinality,
        sourceScale,
      ),
      scale: sourceScale,
    },
    {
      key: "target",
      marks: endMarks(last, route.targetSide, data.toCardinality, targetScale),
      scale: targetScale,
    },
  ];
  const tooltip = erdRelationTooltip(data);
  const label = route.label;
  return (
    <>
      <FlowEdgePath
        id={id}
        path={path}
        selected={selected}
        stroke={CALM_LINE}
        strokeWidth={width}
        data-slot="erd-relation"
        data-identifying={data.identifying || undefined}
        data-from={data.fromCardinality}
        data-to={data.toCardinality}
      />
      {tooltip ? (
        <path
          d={path}
          fill="none"
          stroke="transparent"
          strokeWidth={14}
          aria-hidden="true"
          data-slot="erd-relation-tooltip"
          style={{ pointerEvents: "stroke" }}
        >
          <title>{tooltip}</title>
        </path>
      ) : null}
      {ends.map(({ key, marks, scale }) => {
        const ring = marksRing(marks);
        return (
          <g
            key={key}
            aria-hidden="true"
            fill="none"
            stroke={stroke}
            strokeWidth={paintWidth * scale}
            strokeLinecap="round"
            data-slot="erd-end-marks"
            data-end={key}
            data-scale={scale.toFixed(3)}
            style={{ pointerEvents: "none" }}
          >
            <path d={marksPath(marks)} data-slot="erd-end-path" />
            {ring ? (
              <circle
                cx={ring.cx}
                cy={ring.cy}
                r={ring.r}
                fill="var(--canvas)"
                data-slot="erd-end-ring"
              />
            ) : null}
          </g>
        );
      })}
      {label ? (
        <FlowEdgeLabel
          x={label.box.x + label.box.width / 2}
          y={label.box.y + label.box.height / 2}
          aria-hidden={protocolLabelSize(data) ? undefined : true}
          data-slot="erd-relation-label"
          data-edge-id={id}
          className="nodrag nopan pointer-events-none"
          style={{ zIndex: 1000 }}
        >
          <ProtocolLabelFrame
            data={data}
            width={label.box.width}
            height={label.box.height}
          >
            {label.text ? (
              <span
                // DG-95 E5: proportional, as the family measures it (`meta`); mono overran the pill.
                className="block overflow-hidden rounded-xs bg-background text-center whitespace-nowrap text-foreground"
                style={{
                  width: label.box.width,
                  height: protocolTextHeight(
                    data,
                    label.box.height,
                    Boolean(label.text),
                  ),
                  fontSize: label.fontSize,
                  lineHeight: `${protocolTextHeight(data, label.box.height, Boolean(label.text))}px`,
                }}
              >
                {label.text}
              </span>
            ) : null}
          </ProtocolLabelFrame>
        </FlowEdgeLabel>
      ) : null}
    </>
  );
}
