import { FlowEdgeLabel } from "../compat/flow";
import {
  Badge,
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  cn,
} from "@elabs-ai/components-ui";
import { CLUSTER_CLASS } from "./edge-label-size";

export interface EdgeLabelGroupChipProps {
  ownerId: string;
  x: number;
  y: number;
  labels: readonly string[];
  selected?: boolean;
  dimmed?: boolean;
  lit?: boolean;
}

/**
 * One chip for flow captions that would overlap on a folded zone: "N flows", with the full
 * list on hover and on keyboard focus (the chip is a focusable button; Radix opens the card
 * on focus). Same chip look as the protocol pill in `EdgeLabelCluster`. Like that cluster it
 * is `aria-hidden` for the canvas text, but the trigger carries the whole list as its name,
 * so the grouped captions are still reachable by keyboard and screen reader.
 */
export function EdgeLabelGroupChip({
  ownerId,
  x,
  y,
  labels,
  selected,
  dimmed,
  lit,
}: EdgeLabelGroupChipProps) {
  return (
    <FlowEdgeLabel
      x={x}
      y={y}
      data-slot="edge-label-group"
      data-edge-id={ownerId}
      data-group-size={labels.length}
      data-dimmed={dimmed || undefined}
      data-lit={lit || undefined}
      className="nodrag nopan pointer-events-auto"
      style={{ zIndex: 1000 }}
    >
      <HoverCard openDelay={80} closeDelay={80}>
        <HoverCardTrigger asChild>
          <button
            type="button"
            className="rounded-full focus-visible:outline-2 focus-visible:outline-ring"
            aria-label={`${labels.length} flows: ${labels.join(", ")}`}
          >
            <Badge
              variant="outline"
              className={cn(
                CLUSTER_CLASS.pill,
                selected ? "border-ring" : "border-border",
              )}
            >
              {labels.length} flows
            </Badge>
          </button>
        </HoverCardTrigger>
        <HoverCardContent
          side="top"
          className="w-auto max-w-72"
          data-slot="edge-label-group-list"
        >
          <ul className="grid gap-1 text-caption text-foreground">
            {labels.map((label, i) => (
              <li key={i}>{label}</li>
            ))}
          </ul>
        </HoverCardContent>
      </HoverCard>
    </FlowEdgeLabel>
  );
}
