import { protocolLabelSize } from "./protocol-label-size";
import { useContext } from "react";
import { FlowEdgeLabel, FlowEdgePath, type EdgeProps } from "../compat/flow";
import { drawableTextLabel } from "../layout/route-geometry";
import type { TreeTextBlock } from "../spec/flow-spec/tree-layout";
import { TreeCrossPill } from "./tree-cross-edge";
import { StoryHighlightContext } from "../story/highlight-context";
import type { TreeLinkEdge } from "../nodes/tree/tree-data";
import { treeLinkPath } from "../nodes/tree/tree-paths";
import { CALM_LINE } from "./calm-ink";

/**
 * `tree/link` — the parent → child line of a tree, drawn exactly from the layout's route
 * (`data.route.points`, absolute flow px; React Flow's own endpoints are ignored, the cards'
 * handles are invisible anchors): a tidy elbow with corners rounded by the shared bend helper, or
 * a radial cubic. A solid line in the flow-edge ink with no arrowhead: the direction is implied by
 * the hierarchy. The line goes through `FlowEdgePath`, which owns the shared selected look and
 * focus indicator; a link is neither a tab stop nor selectable (`decorateTreeGraph`), so in
 * practice it only ever rests or dims. An optional label follows the layout's reserved text
 * block, using the same neutral surface and type as a cross-link label. The child node's
 * accessible name carries its incoming label; this duplicate visual text is hidden from
 * assistive technology. No motion of its own.
 */
export function TreeLinkEdgeView(props: EdgeProps<TreeLinkEdge>) {
  const { id, selected = false, data } = props;
  const highlighted = useContext(StoryHighlightContext);
  const path = treeLinkPath(data?.route);
  if (!path) return null;
  const dimmed = highlighted !== null && !highlighted.has(id);
  const label = drawableTextLabel<TreeTextBlock>(data?.route?.label);
  const anchor = data?.route?.labelAnchor;
  const leader =
    label && anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)
      ? {
          from: anchor,
          to: {
            x: Math.max(
              label.box.x,
              Math.min(anchor.x, label.box.x + label.box.width),
            ),
            y: Math.max(
              label.box.y,
              Math.min(anchor.y, label.box.y + label.box.height),
            ),
          },
        }
      : undefined;
  return (
    <>
      <FlowEdgePath
        id={id}
        path={path}
        selected={selected}
        stroke={CALM_LINE}
        strokeWidth={1.25}
        strokeOpacity={dimmed ? 0.35 : undefined}
        data-slot="tree-link"
        data-curve={data?.route?.curve ? "" : undefined}
        data-dimmed={dimmed || undefined}
      />
      {leader ? (
        <line
          data-slot="tree-link-label-leader"
          x1={leader.from.x}
          y1={leader.from.y}
          x2={leader.to.x}
          y2={leader.to.y}
          stroke={CALM_LINE}
          strokeWidth={1}
          opacity={dimmed ? 0.35 : undefined}
          aria-hidden="true"
          style={{ pointerEvents: "none" }}
        />
      ) : null}
      {label ? (
        <FlowEdgeLabel
          x={label.box.x + label.box.width / 2}
          y={label.box.y + label.box.height / 2}
          aria-hidden={protocolLabelSize(data ?? {}) ? undefined : true}
          data-slot="tree-link-label"
          data-edge-id={id}
          className="nodrag nopan pointer-events-none"
          style={{ zIndex: 1000 }}
        >
          <TreeCrossPill
            label={label}
            protocol={data}
            tooltip={data?.label}
            dimmed={dimmed}
            slot="tree-link-pill"
          />
        </FlowEdgeLabel>
      ) : null}
    </>
  );
}
