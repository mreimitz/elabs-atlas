import { useDiagramCanvas, useDiagramStyle } from "../style/react-style";
import { profileShape } from "../style/profile-paint";
import type { NodeProps } from "../compat/flow";
import { cn } from "@elabs-ai/components-ui";
import type { LanePanelNodeType } from "./visual-node-data";
import { visualFollowClasses } from "./follow-paint";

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
  // DG-599: a content theme's `zone` and `muted` roles, where it departs from corporate.
  const follow = visualFollowClasses(profile, useDiagramCanvas());
  // DG-550: the radius and accent a theme's look sets draw under the application's colours too.
  const shape = profileShape(profile);
  const drawn = {
    borderRadius: shape.zoneRadius,
    borderTopWidth: shape.zoneAccentHeight,
  };
  return (
    <div
      data-slot="lane-panel"
      style={
        fixed
          ? {
              backgroundColor: profile.roles.zone.fill,
              borderColor: profile.roles.zone.stroke,
              ...drawn,
              borderTopColor: profile.zones.accents[data.role],
              color: profile.roles.zone.text,
            }
          : shape.zoneRadius !== undefined ||
              shape.zoneAccentHeight !== undefined
            ? drawn
            : undefined
      }
      className={cn(
        "h-full w-full rounded-lg border border-border bg-surface-muted",
        "flex flex-col",
        follow?.lane,
      )}
    >
      <div
        data-slot="lane-panel-title"
        style={fixed ? { color: profile.roles.zone.text } : undefined}
        className={cn(
          "text-meta shrink-0 truncate px-3 py-2 font-medium tracking-wide text-muted-foreground uppercase",
          follow?.muted,
        )}
      >
        {data.title}
      </div>
    </div>
  );
}
