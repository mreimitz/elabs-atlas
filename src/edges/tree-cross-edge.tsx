import { ProtocolLabelFrame } from "./protocol-label-frame";
import {
  protocolTextHeight,
  protocolLabelSize,
  type ProtocolData,
} from "./protocol-label-size";
import { useContext } from "react";
import {
  FLOW_EDGE_DEFAULTS,
  FlowEdgeLabel,
  FlowEdgePath,
  type EdgeProps,
} from "../compat/flow";
import { StoryHighlightContext } from "../story/highlight-context";
import { TREE_TEXT_CLASS } from "../layout/families/tree-model";
import type { TreeTextBlock } from "../spec/flow-spec/tree-layout";
import { drawableTextLabel } from "../layout/route-geometry";
import { treeCrossLabel, type TreeCrossEdge } from "../nodes/tree/tree-data";
import { CROSS_DASH, crossPath } from "../nodes/tree/tree-paths";
import { CALM_LINE } from "./calm-ink";

/**
 * `tree/cross` — an authored cross link between two cards, drawn exactly from the layout's
 * spline (`data.route.points`: `M p0 C p1 p2 p3 C …`, absolute flow px). Dashed, so it never
 * reads as a parent → child link, with a filled arrowhead at the target (the direction is part of
 * what the author said); the line stops at the head's base (`crossPath`). The label sits on an
 * opaque, ground-coloured pill that fills `route.label.box` exactly, its lines drawn as the family
 * wrapped them (never re-wrapped) in the role's type classes (`TREE_TEXT_CLASS.label`), so the
 * glyphs match the measured box. The pill may cover a tree link's line, never a card.
 *
 * The accessible name is the edge object's `ariaLabel` (`decorateTreeGraph`: "Insight Advisor to
 * Associative engine, cross link: queries"); the head and the label are `aria-hidden`, so a
 * screen reader hears it once. The tooltip carries the same words on the line and on the label.
 * No motion of its own.
 */
export function TreeCrossEdgeView(props: EdgeProps<TreeCrossEdge>) {
  const { id, selected = false, data } = props;
  const highlighted = useContext(StoryHighlightContext);
  const drawn = crossPath(data?.route);
  if (!data || !drawn) return null;
  const lit = highlighted !== null && highlighted.has(id);
  const dimmed = highlighted !== null && !lit;
  const stroke = selected ? FLOW_EDGE_DEFAULTS.selectedStroke : CALM_LINE;
  const width =
    FLOW_EDGE_DEFAULTS.strokeWidth +
    (lit ? FLOW_EDGE_DEFAULTS.selectedWidthIncrease : 0);
  const label = drawableTextLabel<TreeTextBlock>(data.route?.label);
  const tooltip = data.name ?? treeCrossLabel(data);
  return (
    <>
      <FlowEdgePath
        id={id}
        path={drawn.path}
        selected={selected}
        stroke={CALM_LINE}
        strokeWidth={width}
        strokeDasharray={CROSS_DASH}
        strokeOpacity={dimmed ? 0.35 : undefined}
        data-slot="tree-cross"
        data-dimmed={dimmed || undefined}
        data-lit={lit || undefined}
      />
      {tooltip ? (
        <path
          d={drawn.path}
          fill="none"
          stroke="transparent"
          strokeWidth={14}
          aria-hidden="true"
          data-slot="tree-cross-tooltip"
          style={{ pointerEvents: "stroke" }}
        >
          <title>{tooltip}</title>
        </path>
      ) : null}
      {drawn.head ? (
        <polygon
          aria-hidden="true"
          data-slot="tree-cross-head"
          points={drawn.head.map((p) => `${p.x},${p.y}`).join(" ")}
          fill={stroke}
          stroke={stroke}
          strokeWidth={1}
          strokeLinejoin="round"
          opacity={dimmed ? 0.35 : undefined}
          style={{ pointerEvents: "none" }}
        />
      ) : null}
      {label ? (
        <FlowEdgeLabel
          x={label.box.x + label.box.width / 2}
          y={label.box.y + label.box.height / 2}
          aria-hidden={protocolLabelSize(data) ? undefined : true}
          data-slot="tree-cross-label"
          data-edge-id={id}
          className="nodrag nopan pointer-events-none"
          style={{ zIndex: 1000 }}
        >
          <TreeCrossPill
            label={label}
            tooltip={tooltip}
            dimmed={dimmed}
            protocol={data}
          />
        </FlowEdgeLabel>
      ) : null}
    </>
  );
}

/**
 * The cross-link label: an opaque, ground-coloured pill exactly the size of `label.box`, its
 * lines as the family wrapped them (one per line, never re-wrapped, `whitespace-pre`), centred,
 * in the label role's type classes (the font the family measured the widths in) at the block's
 * line height (`box.height / lines.length`, the given `lineHeight`), so the lines fill the pill
 * exactly at any density, where `text-caption`'s own line height scales. It carries the tooltip
 * so the label itself can be hovered. (`ProcTextLines` has the same line stack but sets its role
 * class's line height on its own element, so it cannot draw at the block's line height.)
 */
export function TreeCrossPill({
  label,
  tooltip,
  dimmed = false,
  slot = "tree-cross-pill",
  protocol = {},
}: {
  label: TreeTextBlock;
  protocol?: ProtocolData;
  tooltip?: string;
  dimmed?: boolean;
  /** Shared hierarchy labels use the same measured typography and neutral surface. */
  slot?: "tree-cross-pill" | "tree-link-pill";
}) {
  return (
    <ProtocolLabelFrame
      data={protocol}
      width={label.box.width}
      height={label.box.height}
    >
      {label.lines.length ? (
        <span
          className={`flex flex-col items-center justify-center rounded-xs bg-background text-center text-foreground ${TREE_TEXT_CLASS.label}${tooltip ? " pointer-events-auto" : ""}`}
          data-slot={slot}
          title={tooltip}
          style={{
            width: label.box.width,
            height: protocolTextHeight(
              protocol,
              label.box.height,
              label.lines.length > 0,
            ),
            lineHeight: `${protocolTextHeight(protocol, label.box.height, true) / label.lines.length}px`,
            opacity: dimmed ? 0.35 : undefined,
          }}
        >
          {label.lines.map((line, index) => (
            <span key={index} className="block whitespace-pre">
              {line}
            </span>
          ))}
        </span>
      ) : null}
    </ProtocolLabelFrame>
  );
}
