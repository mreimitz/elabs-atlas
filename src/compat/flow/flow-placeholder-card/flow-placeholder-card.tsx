import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Plus } from "lucide-react";
import { cn } from "@elabs-ai/components-ui";

export interface FlowPlaceholderCardProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "title" | "type"
> {
  /** The action, and the button's accessible name ("Add first scene"). */
  title: string;
  /** A quieter line under the action (the empty state's sentence); not part of the name. */
  caption?: ReactNode;
  /** Called when the placeholder is activated (click, Enter or Space). */
  onActivate?: () => void;
  /** The button's tooltip; a locked control names its reason here. */
  tooltip?: string;
}

/**
 * The published flow placeholder (`FlowPlaceholderNode`, brand-ui 6.0.0) as a card-sized button
 * that takes its own attributes.
 *
 * P4: library gap — the package's node renders a fixed `<button>` that accepts nothing beyond
 * `data.title` and `data.onActivate`: no `data-slot`, no read-only lock (`aria-disabled`,
 * `aria-describedby`), no size, a muted label, and a target port an "add first" card must not
 * have. Atlas patched those onto the drawn markup with `setAttribute`; this bridge keeps the
 * package's look (its dashed `border-flow-group-border` outline on `bg-flow-group`, its `+`
 * glyph, `rounded-lg`, `focus-ring`, the fast colour transition) and passes the button's props
 * through. Retire it when the package's placeholder forwards button props.
 */
export function FlowPlaceholderCard({
  title,
  caption,
  onActivate,
  tooltip,
  className,
  onClick,
  ...button
}: FlowPlaceholderCardProps) {
  return (
    <div
      data-slot="flow-placeholder-node"
      className="relative size-full rounded-lg"
    >
      <button
        type="button"
        aria-label={title}
        title={tooltip}
        {...button}
        onClick={(event) => {
          onClick?.(event);
          if (!event.defaultPrevented) onActivate?.();
        }}
        className={cn(
          "group/placeholder flex size-full flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed border-flow-group-border bg-flow-group px-4 text-center",
          "transition-colors duration-fast ease-standard hover:border-primary/60 hover:bg-accent",
          "focus-ring",
          className,
        )}
      >
        <span
          aria-hidden="true"
          className="flex size-10 items-center justify-center rounded-full border border-flow-group-border bg-background text-primary shadow-xs transition-colors duration-fast ease-standard group-hover/placeholder:border-primary/60"
        >
          <Plus className="size-5" strokeWidth={2.25} />
        </span>
        {/* The icon stands off; the caption stays with its title (critic r8). */}
        <span className="flex flex-col gap-1">
          <span className="text-body font-medium text-foreground">{title}</span>
          {caption ? (
            <span className="text-caption text-muted-foreground">
              {caption}
            </span>
          ) : null}
        </span>
      </button>
    </div>
  );
}
