import { useDiagramStyle } from "../style/react-style";
import type { NodeProps } from "../compat/flow";
import { cn } from "@elabs-ai/components-ui";
import type { LanePanelNodeType } from "./visual-node-data";

/**
 * A lane's panel (the visual lens's "zone", `planning/Research/RS-04-visual-lens/outputs/2026-09-27-visual-lens-concept.md` §3 rule
 * 1): a plain, neutral region behind its boxes. A lane mixes owners (its boxes each carry
 * their own, see `capability-box-node.tsx`), so unlike a technical zone, the panel itself
 * takes no owner colouring; only the structural `bg-surface-muted`/`border` a `Card`-less
 * region gets (conventions "Surface separation"). Never interactive: no handles, no drag.
 */
export function LanePanelNode({ data }: NodeProps<LanePanelNodeType>) {
  const { visual: profile } = useDiagramStyle();
  const fixed = !profile.ground.followTheme;
  return (
    <div
      data-slot="lane-panel"
      style={
        fixed
          ? {
              backgroundColor: profile.roles.zone.fill,
              borderColor: profile.roles.zone.stroke,
              borderRadius: profile.zones.radius,
              borderTopWidth: profile.zones.accentHeight,
              borderTopColor: profile.zones.accents[data.role],
              color: profile.roles.zone.text,
            }
          : undefined
      }
      className={cn(
        "h-full w-full rounded-lg border border-border bg-surface-muted",
        "flex flex-col",
      )}
    >
      <div
        data-slot="lane-panel-title"
        style={fixed ? { color: profile.roles.zone.text } : undefined}
        className="text-meta shrink-0 truncate px-3 py-2 font-medium tracking-wide text-muted-foreground uppercase"
      >
        {data.title}
      </div>
    </div>
  );
}
