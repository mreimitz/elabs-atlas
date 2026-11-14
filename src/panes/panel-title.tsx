/**
 * The title in a docked side panel's header (the published `InspectorPanel`, whose header has a
 * fixed height): one line, cut with an ellipsis, the full title in a tooltip. One component, so
 * the story panel and the details panel clip a long title the same way and never overflow the
 * header (design review 2026-11-07).
 */
import type { ReactElement } from "react";
import { TooltipProvider } from "@elabs-ai/components-ui";
import { WithTooltip } from "../shell/with-tooltip";

export const PANEL_TITLE_CLASS = "block min-w-0 max-w-full truncate";

export function PanelTitle({ title }: { title: string }): ReactElement {
  return (
    // Its own provider: a panel is also mounted where the top bar's provider is not above it.
    <TooltipProvider>
      <WithTooltip label={title} side="bottom">
        <span data-slot="panel-title" className={PANEL_TITLE_CLASS}>
          {title}
        </span>
      </WithTooltip>
    </TooltipProvider>
  );
}
