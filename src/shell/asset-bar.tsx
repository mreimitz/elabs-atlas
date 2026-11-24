import type { ReactNode, Ref } from "react";
import { cn } from "@elabs-ai/components-ui";

/**
 * DG-454 (owner request 2026-11-24): the one bar every asset view draws, a document, a diagram,
 * a story and any asset kind added later. Each view fills the same slots; none draws a bar of
 * its own (`scripts/tests/asset-bar.test.mjs` fails when one does).
 *
 * - `location`: the breadcrumb (folder trail and the asset's name), left.
 * - `state`: the asset's state marks (Template, Private draft, saved state, version), right of
 *   the breadcrumb. A mark is a filled badge, never a bordered one.
 * - `tools`: controls that belong to the location (the edit history), after the state.
 * - `views`: the view switches (segmented controls, View options), centred.
 * - `actions`: bare icon actions in the shared order Edit, Comments, Present, Export, then an
 *   optional gray plate, then the overflow menu (More) last.
 * - `after`: what replaces the views and actions while they fold away (a drilled-in diagram).
 *
 * The buttons are the controls rule's three kinds (`.claude/rules/ui-controls.md`): a bare icon
 * (`variant="ghost" size="icon-sm"` inside `WithTooltip`, the name and the shortcut in the
 * tooltip), a gray plate (`variant="secondary"`) for a labelled control that is not the accent,
 * and the one accent (Done while editing). No outline button and no key chip sit in this bar.
 *
 * The `data-slot` names are the bar's measuring contract (`useCompact` in `top-bar.tsx` and the
 * browser walk read them); keep them.
 */
export interface AssetBarProps {
  ref?: Ref<HTMLElement>;
  /** While the asset loads: the bar takes no input and says it is busy. */
  loading: boolean;
  className?: string;
  locationClassName?: string;
  viewsClassName?: string;
  location: ReactNode;
  state?: ReactNode;
  tools?: ReactNode;
  views?: ReactNode;
  actions?: ReactNode;
  /** The views and the actions fold away (kept mounted, inert) while `after` shows. */
  folded?: boolean;
  after?: ReactNode;
}

export function AssetBar({
  ref,
  loading,
  className,
  locationClassName,
  viewsClassName,
  location,
  state,
  tools,
  views,
  actions,
  folded = false,
  after,
}: AssetBarProps) {
  return (
    <header
      ref={ref}
      data-slot="diagram-toolbar"
      data-asset-bar=""
      inert={loading || undefined}
      aria-busy={loading}
      className={cn(
        "bg-hairline-stripes h-header items-center gap-2 border-b px-4",
        className,
      )}
    >
      <div
        data-slot="diagram-toolbar-location"
        className={cn(
          "flex min-w-0 items-center gap-2 [&>nav]:min-w-0 [&>*:not(nav)]:shrink-0",
          locationClassName,
        )}
      >
        {location}
        {/* `contents`: the marks stay items of the location row and keep their width. */}
        <div data-slot="asset-bar-state" className="contents [&>*]:shrink-0">
          {state}
        </div>
        {tools}
      </div>
      <div
        className={folded ? "hidden" : "contents"}
        inert={folded || undefined}
      >
        {/* Equal outer tracks centre these controls on the canvas, independently of the
            breadcrumb and action widths. */}
        <div
          data-slot="diagram-view-controls"
          className={cn(
            "flex items-center justify-center gap-2",
            viewsClassName,
          )}
        >
          {views}
        </div>
        <div
          data-slot="diagram-toolbar-actions"
          className="flex min-w-max items-center justify-end gap-2 [&>*]:shrink-0"
        >
          {actions}
        </div>
      </div>
      {after}
    </header>
  );
}
