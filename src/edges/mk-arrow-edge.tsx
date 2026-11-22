import { ProtocolLabelFrame } from "./protocol-label-frame";
import { protocolTextHeight, protocolLabelSize } from "./protocol-label-size";
import { useContext } from "react";
import {
  FLOW_EDGE_DEFAULTS,
  FlowEdgeLabel,
  FlowEdgePath,
  type EdgeProps,
} from "../compat/flow";
import type { MkArrowEdge } from "../nodes/marketecture/marketecture-data";
import { StoryHighlightContext } from "../story/highlight-context";
import { arrowHead } from "./message-edge-style";
import { roundedPolyline } from "./rounded-path";

const WIDTH = 1.75;

/**
 * DG-417: the arrow's ink. A dark canvas sets `--atlas-diagram-canvas-ink`; without it this is
 * today's `--mk-arrow`.
 */
export const MK_ARROW_INK = "var(--atlas-diagram-canvas-ink, var(--mk-arrow))";

/** An orthogonal polyline as a path whose bends are quarter arcs (the shared bend helper). */
export const roundedPath = roundedPolyline;

/**
 * `mk/arrow` — an authored arrow between two regions or tiles, drawn from the `lane-grid`
 * family's route (`data.route.points`, absolute; React Flow's own handle coordinates are
 * ignored, the handles are invisible anchors). A filled head on the last point (DG-417: and on
 * the first, for `direction: both`), the label in a pill at the route's label anchor. Through `FlowEdgePath`, which owns the focus indicator and
 * the shared selected look. The accessible name is the edge object's `ariaLabel`
 * (`arrowAriaLabel`); the label is `aria-hidden`.
 */
export function MkArrowEdgeView(props: EdgeProps<MkArrowEdge>) {
  const { id, selected = false, data } = props;
  const highlighted = useContext(StoryHighlightContext);
  const route = data?.route;
  if (!route || route.points.length < 2) return null;
  const lit = highlighted !== null && highlighted.has(id);
  const dimmed = highlighted !== null && !lit;
  const stroke = selected ? FLOW_EDGE_DEFAULTS.selectedStroke : MK_ARROW_INK;
  const width = WIDTH + (lit ? FLOW_EDGE_DEFAULTS.selectedWidthIncrease : 0);
  // The head covers the line's last few px, so the line stops short of the tip.
  const head = arrowHead(route.points, 9, 4.5);
  const both = data?.laneGrid?.direction === "both";
  const tail = both ? arrowHead([...route.points].reverse(), 9, 4.5) : null;
  const label = route.label;
  return (
    <>
      {[route.fromScope, route.toScope].map((scope, index) =>
        scope ? (
          <path
            key={index}
            data-slot="mk-region-scope"
            data-end={index === 0 ? "source" : "target"}
            aria-hidden="true"
            d={scope
              .map((point, n) => `${n ? "L" : "M"}${point.x},${point.y}`)
              .join(" ")}
            fill="none"
            stroke={stroke}
            strokeWidth={1}
            opacity={dimmed ? 0.35 : 0.7}
            style={{ pointerEvents: "none" }}
          />
        ) : null,
      )}
      <FlowEdgePath
        id={id}
        path={roundedPath(route.points)}
        selected={selected}
        stroke={MK_ARROW_INK}
        strokeWidth={width}
        strokeOpacity={dimmed ? 0.35 : undefined}
        data-slot="mk-arrow"
        data-route={route.kind}
        data-direction={both ? "both" : undefined}
        data-dimmed={dimmed || undefined}
        data-lit={lit || undefined}
      />
      {[head, tail].map((points, index) =>
        points ? (
          <polygon
            key={index}
            aria-hidden="true"
            data-slot="mk-arrow-head"
            data-end={index === 0 ? undefined : "source"}
            points={points.map((p) => `${p.x},${p.y}`).join(" ")}
            fill={stroke}
            stroke={stroke}
            strokeWidth={1}
            strokeLinejoin="round"
            opacity={dimmed ? 0.35 : undefined}
            style={{ pointerEvents: "none" }}
          />
        ) : null,
      )}
      {label ? (
        <FlowEdgeLabel
          x={label.x}
          y={label.y}
          aria-hidden={protocolLabelSize(data ?? {}) ? undefined : true}
          data-slot="mk-arrow-label"
          data-edge-id={id}
          className="nodrag nopan pointer-events-none"
          style={{ zIndex: 1000 }}
        >
          <ProtocolLabelFrame
            data={data ?? {}}
            width={label.rect.width}
            height={label.rect.height}
          >
            {label.text ? (
              <span
                className="block overflow-hidden rounded-full border border-(--mk-region-border) bg-(--mk-label) px-2 text-center text-meta font-medium text-ellipsis whitespace-nowrap text-(--mk-region-title)"
                style={{
                  maxWidth: label.maxWidth,
                  lineHeight: `${protocolTextHeight(data ?? {}, label.rect.height, Boolean(label.text)) - 2}px`,
                  opacity: dimmed ? 0.35 : undefined,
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
