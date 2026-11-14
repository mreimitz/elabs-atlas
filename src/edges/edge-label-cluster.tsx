import { FlowEdgeLabel } from "../compat/flow";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  cn,
} from "@elabs-ai/components-ui";
import type { DataFlowEdgeData, FlowKind } from "./data-flow-edge-data";
import { CLUSTER_CLASS, clusterParts } from "./edge-label-size";
import { KIND_GLYPH } from "./edge-style";
import { labelBudget, type LabelBudget } from "./label-budget";
import { ProtocolChip } from "./protocol-chip";

export interface EdgeLabelClusterProps {
  edgeId?: string;
  groupSize?: number;
  /** Manual/drag fallback: keep the shared caption outside its common endpoint. */
  anchorSide?: "left" | "right" | "top" | "bottom";
  /**
   * Label anchor: the centre of the box ELK placed the label in (`data.route.label`), or
   * `getSmoothStepPath`'s `labelX`/`labelY` when the edge draws without its route.
   */
  x: number;
  y: number;
  data: DataFlowEdgeData;
  kind: FlowKind;
  /** The parent edge's `selected` — the label frame takes the same `--ring` cue. */
  selected?: boolean;
  /** DG-18: another step is being walked through — dimmed with the edge. */
  dimmed?: boolean;
  /** DG-20: this flow's step is the one being walked through — its step marker fills. */
  lit?: boolean;
}

/**
 * DG-119 B: a `short` or `numbered` label (`label-budget.ts`). When text is left out (a cut
 * `short` label, every `numbered` one) it is a focusable trigger whose hover card, opened on
 * hover and on keyboard focus like the folded-captions chip (`EdgeLabelGroupChip`), shows the
 * whole text; its accessible name is the whole text too. The markup is the probe's
 * (`labelTextSpec`), so the drawn box is the measured one.
 */
function BudgetLabel({ budget }: { budget: LabelBudget }) {
  const short = budget.mode === "short";
  const body = short
    ? budget.lines.map((line, i) => (
        <span key={i} className={CLUSTER_CLASS.shortLine}>
          {line}
        </span>
      ))
    : String(budget.index);
  const className = short ? CLUSTER_CLASS.short : CLUSTER_CLASS.index;
  if (short && !budget.truncated)
    return (
      <span
        className={className}
        data-slot="edge-label-cluster-text"
        data-label-mode="short"
      >
        {body}
      </span>
    );
  return (
    <HoverCard openDelay={80} closeDelay={80}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          className={cn(
            className,
            short && "rounded-sm",
            "focus-visible:outline-2 focus-visible:outline-ring",
          )}
          aria-label={short ? budget.full : `${budget.index}: ${budget.full}`}
          data-slot="edge-label-cluster-text"
          data-label-mode={budget.mode}
          data-full-label={budget.full}
        >
          {body}
        </button>
      </HoverCardTrigger>
      <HoverCardContent
        side="top"
        className="w-auto max-w-72 text-caption text-foreground"
        data-slot="edge-label-full"
      >
        {short ? null : (
          <span className="tabular-nums text-muted-foreground">
            {budget.index}.{" "}
          </span>
        )}
        {budget.full}
      </HoverCardContent>
    </HoverCard>
  );
}

/**
 * Every secondary part of a flow, anchored once at the edge's label point: one column of
 * plain relationship text above `[chip: security · protocol]`, with schedule below.
 * Equal annotation rows keep the chip centered on the routed line.
 * Walkthrough markers are rendered separately and do not take technical label space.
 *
 * P4: library gap — `EdgeLabelPill` cannot be a part of this cluster: it wraps itself in
 * its own `FlowEdgeLabel` → `EdgeLabelRenderer` portal
 * (`packages/flow/src/flow-weighted-edge/edge-label-pill.tsx`), so as a child of this
 * column it would portal out and position itself independently. The label is therefore a
 * `Badge` on the card surface (`bg-card`, `shadow-xs`, `border-border`, `--ring` when
 * selected — DG-20). See `docs/findings/DG-07-edge-primitives.md` ("edge group").
 *
 * Legacy clusters are aria-hidden because the edge names their content. A catalog chip
 * is a separate keyboard-accessible details trigger and must remain in the accessibility tree.
 */
export function EdgeLabelCluster({
  x,
  y,
  edgeId,
  groupSize = 1,
  anchorSide,
  data,
  kind,
  selected,
  dimmed,
  lit,
}: EdgeLabelClusterProps) {
  const KindGlyph = KIND_GLYPH[kind];
  // The same rules the ELK probe measures by (`clusterParts`, edge-label-size.ts).
  const { hasLabel, hasPill, hasHead, hasMeta } = clusterParts(data, kind);
  if (!hasHead && !hasMeta) return null;
  const budget = hasLabel ? labelBudget(data) : undefined;
  // A hover trigger (catalog chip, cut label) must stay in the accessibility tree.
  const interactive =
    Boolean(data.protocolCatalog || data.protocolComponent) ||
    (budget !== undefined && (budget.mode === "numbered" || budget.truncated));

  return (
    <FlowEdgeLabel
      x={x}
      y={y}
      aria-hidden={interactive ? undefined : true}
      data-slot="edge-label-cluster"
      data-kind={kind}
      data-edge-id={edgeId}
      data-group-size={groupSize > 1 ? groupSize : undefined}
      title={groupSize > 1 ? `Shared by ${groupSize} flows` : undefined}
      data-dimmed={dimmed || undefined}
      data-lit={lit || undefined}
      className={cn("nodrag nopan pointer-events-auto", {
        "-translate-x-1/2 -translate-y-1/2": anchorSide === "left",
        "translate-x-1/2 -translate-y-1/2": anchorSide === "right",
        "-translate-y-1/2": anchorSide === "top",
        "translate-y-1/2": anchorSide === "bottom",
      })}
      // B1: the `EdgeLabelRenderer` portal sits BELOW the nodes layer, and React Flow
      // elevates an edge between two child nodes to z 1 — nothing lifts its label with it,
      // so a label over a zone or a child node was painted under it. Labels sit at 1000.
      // That clears every node only because selection no longer elevates nodes:
      // `panes/canvas-pane.tsx` sets `elevateNodesOnSelect={false}` (wave-2 review M3) —
      // with React Flow's default, a selected zone rises to 1000 and its children to 1001
      // (`@xyflow/system` `SELECTED_NODE_Z`), tying with or covering these labels.
      // P4: library gap — `FlowEdgeLabel` should default above the node layer (or read the
      // edge's own `zIndex` from context and add to it); see
      // docs/findings/DG-07-edge-primitives.md.
      style={{ zIndex: 1000 }}
    >
      <div className={CLUSTER_CLASS.column}>
        <div
          className={CLUSTER_CLASS.label}
          data-slot="edge-label-cluster-name"
        >
          {KindGlyph ? (
            <KindGlyph size={12} aria-hidden="true" className="shrink-0" />
          ) : null}
          {hasLabel ? (
            budget ? (
              <BudgetLabel budget={budget} />
            ) : (
              <span>{data.label}</span>
            )
          ) : null}
          {!hasPill && groupSize > 1 ? (
            <span className={CLUSTER_CLASS.count}>×{groupSize}</span>
          ) : null}
        </div>
        <div className={CLUSTER_CLASS.head} data-slot="edge-label-cluster-head">
          {hasPill ? (
            <ProtocolChip
              data={data}
              badge={{
                className: cn(
                  CLUSTER_CLASS.pill,
                  selected ? "border-ring" : "border-border",
                ),
                prefix:
                  groupSize > 1 ? (
                    <span className={CLUSTER_CLASS.count}>×{groupSize}</span>
                  ) : undefined,
              }}
            />
          ) : null}
        </div>
        <div className={CLUSTER_CLASS.meta} data-slot="edge-label-cluster-meta">
          <span className={CLUSTER_CLASS.schedule}>{data.schedule}</span>
        </div>
      </div>
    </FlowEdgeLabel>
  );
}
