/**
 * DG-158: the floating presentation: a small row that appears over the selection (or beside a
 * selected block) and leaves when there is nothing selected. It is positioned by floating-ui
 * against a virtual element the page gives it (`anchor`: the selection's rectangle), flips
 * above or below, and shows the tools marked for it (`floatingTools`) of the groups the page
 * gives it for that anchor. DG-194: the page chooses the groups per anchor (the document editor:
 * the marks for a run of text, the node toolbar for a selected block, a grid's or table's
 * controls for the caret in one; owner report 2026-10-19: never a repeat of the fixed toolbar).
 * It hides while its anchor is scrolled out of view.
 */
import {
  autoUpdate,
  flip,
  hide,
  offset,
  shift,
  size,
  useFloating,
  type VirtualElement,
} from "@floating-ui/react-dom";
import {
  Toolbar,
  ToolbarSeparator,
  TooltipProvider,
  cn,
} from "@elabs-ai/components-ui";
import { Fragment, useEffect } from "react";
import { ToolGroupControls } from "./tool-controls";
import { floatingTools, type ToolGroup } from "./tools";

/** What the toolbar floats by: a run of text, a selected block, or the caret in a block. */
export type FloatingAnchorKind = "text" | "block" | "caret";

export function FloatingToolbar<C>({
  groups,
  context,
  label,
  anchor,
  open,
  className,
}: {
  groups: ToolGroup<C>[];
  context: C;
  label: string;
  /** The rectangle to float by; the toolbar is hidden while it is null. */
  anchor: (VirtualElement & { kind?: FloatingAnchorKind }) | null;
  open: boolean;
  className?: string;
}) {
  const shown = floatingTools(groups, context);
  const { refs, floatingStyles, middlewareData, update } = useFloating({
    placement: "top",
    // DG-285 (RS-24 "Selection and link tools"): 8 px from the selection, above it unless it
    // does not fit, then below; never wider than the room the editor's scroll area leaves
    // (its controls wrap onto a second row instead of running past the edge).
    middleware: [
      offset(8),
      flip(),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ availableWidth, elements }) {
          elements.floating.style.maxWidth = `${Math.max(0, availableWidth)}px`;
        },
      }),
      hide(),
    ],
    whileElementsMounted: autoUpdate,
  });
  useEffect(() => {
    refs.setReference(anchor);
    update();
  }, [anchor, refs, update]);
  if (!open || !anchor || shown.length === 0) return null;
  return (
    <TooltipProvider>
      <Toolbar
        ref={refs.setFloating}
        style={{
          ...floatingStyles,
          visibility: middlewareData.hide?.referenceHidden
            ? "hidden"
            : "visible",
        }}
        aria-label={label}
        data-slot="atlas-floating-toolbar"
        data-anchor={anchor.kind}
        className={cn(
          "z-40 flex-wrap gap-1 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-popover",
          className,
        )}
      >
        {shown.map((group, index) => (
          <Fragment key={group.id}>
            {index > 0 ? <ToolbarSeparator /> : null}
            <ToolGroupControls group={group} context={context} compact />
          </Fragment>
        ))}
      </Toolbar>
    </TooltipProvider>
  );
}
