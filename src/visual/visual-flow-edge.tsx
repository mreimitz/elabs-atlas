import { useDiagramCanvas, useDiagramStyle } from "../style/react-style";
import { visualFollowClasses } from "./follow-paint";
import { profileShape } from "../style/profile-paint";
import {
  FlowEdgePath,
  EdgeLabelRenderer,
  type EdgeProps,
} from "../compat/flow";
import {
  Badge,
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  cn,
} from "@elabs-ai/components-ui";
import type {
  VisualFlowEdgeData,
  VisualFlowEdgeType,
} from "./visual-node-data";
import { ProtocolChip } from "../edges/protocol-chip";
import { CLUSTER_CLASS } from "../edges/edge-label-size";
import { labelBudget, type LabelBudget } from "../edges/label-budget";
import { visualProtocolWidth } from "./visual-protocols";

/**
 * DG-119 B2: a `short` or `numbered` visual label (`edges/label-budget.ts`, the rule the
 * technical lens draws by). Same pattern as the technical lens: when text is left out it is a
 * focusable trigger whose hover card (opened on hover and keyboard focus) shows the whole text
 * and whose accessible name is that text; a `short` label that fits is plain text.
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
        data-slot="visual-flow-label-text"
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
          data-slot="visual-flow-label-text"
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

/** Shared by the live and offline visual canvases; all catalog metadata comes from edge data. */
export function VisualFlowLabel({ data }: { data: VisualFlowEdgeData }) {
  const { visual: profile } = useDiagramStyle();
  const fixed = !profile.ground.followTheme;
  // DG-599: the matte matches the ground, which follows a content theme's `ground` role.
  const ground = visualFollowClasses(profile, useDiagramCanvas())?.ground;
  const protocols = data.protocols ?? [];
  const budget = labelBudget(data);
  const title =
    data.relationshipDetails ??
    [data.process?.toUpperCase(), data.label].filter(Boolean).join(": ");
  const text = (
    <>
      {profile.pills.enabled && data.process ? (
        <Badge
          variant="outline"
          className="min-w-0 truncate"
          style={
            fixed
              ? {
                  backgroundColor: profile.pills.fill,
                  color: profile.pills.text,
                  borderColor: "transparent",
                }
              : undefined
          }
        >
          {data.process.toUpperCase()}
        </Badge>
      ) : null}
      {budget ? (
        <BudgetLabel budget={budget} />
      ) : data.label ? (
        <span className="truncate" title={data.label}>
          {data.label}
        </span>
      ) : null}
    </>
  );
  return (
    <span
      data-slot="visual-flow-label"
      // A budgeted label's hover card sits inside this transformed box, so it must not clip
      // (as with the protocol chips); the rule already sized the label to its corridor.
      className={cn(
        protocols.length || budget
          ? "pointer-events-auto absolute z-10 flex min-w-0 items-center gap-1 rounded-md bg-canvas px-1 text-meta text-foreground"
          : "pointer-events-auto absolute z-10 flex min-w-0 items-center gap-1 overflow-hidden rounded-md bg-canvas px-1 text-meta text-foreground",
        ground,
      )}
      title={protocols.length || budget ? undefined : title}
      style={{
        ...(protocols.length
          ? { width: data.protocolLabelWidth }
          : { maxWidth: Math.min(192, data.labelMaxWidth) }),
        transform: `translate(-50%, -50%) translate(${data.labelX}px, ${data.labelY}px)`,
      }}
    >
      {protocols.length ? (
        <>
          {data.label || data.process ? (
            <span
              className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden"
              title={title}
            >
              {text}
            </span>
          ) : null}
          {protocols.map((protocol, index) => (
            <ProtocolChip
              key={index}
              data={protocol}
              badge={{
                className: `${CLUSTER_CLASS.pill} shrink-0 justify-center`,
                style: { width: visualProtocolWidth(protocol) },
              }}
            />
          ))}
        </>
      ) : (
        text
      )}
    </span>
  );
}

/**
 * An aggregated box→box flow (`planning/Research/RS-04-visual-lens/outputs/2026-09-27-visual-lens-concept.md` §3 rule 3): `data` →
 * solid, everything else → dashed (colour is never the only channel — the dash IS the second
 * channel, same idea as the technical lens's `edge-style.ts`). The path is precomputed from
 * the deterministic box rects (`build-visual-graph.ts`), never React Flow's own handle
 * measurement — these boxes have no handles to measure.
 */
export function VisualFlowEdge({
  data,
  selected,
  markerStart,
  markerEnd,
}: EdgeProps<VisualFlowEdgeType>) {
  const { visual: profile } = useDiagramStyle();
  const fixed = !profile.ground.followTheme;
  const paint = profile.flows[data?.solid ? "data" : "control"];
  // DG-550: width and dash as the profile, or a theme's look under the app's colours, set them.
  const shape = profileShape(profile).flows[data?.solid ? "data" : "control"];
  if (!data) return null;
  return (
    <>
      <FlowEdgePath
        path={data.path}
        stroke={fixed ? paint.stroke : "var(--muted-foreground)"}
        strokeWidth={shape.width ?? 1.5}
        strokeDasharray={
          shape.dash
            ? shape.dash === "none"
              ? undefined
              : shape.dash
            : data.solid
              ? undefined
              : "6 4"
        }
        selected={selected}
        markerStart={markerStart}
        markerEnd={markerEnd}
      />
      {data.label || data.process || data.protocols?.length ? (
        <EdgeLabelRenderer>
          <VisualFlowLabel data={data} />
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
