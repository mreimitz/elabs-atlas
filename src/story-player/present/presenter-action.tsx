import { forwardRef, type ComponentProps } from "react";
import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@elabs-ai/components-ui";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import type { LucideIcon } from "lucide-react";

/**
 * A presenter top-bar control (DG-412, RS-32 v2 target-24, `.claude/rules/ui-controls.md`): a
 * bare 32 px icon, no border and no fill (the gray plate while `aria-pressed`), its name and
 * shortcut in the tooltip only. `tip` is the tooltip's line when it says more than the name (the
 * audience window's state); the accessible name stays `label`. `dot` marks a state on the icon
 * (the audience window is closed), the one place that state is shown.
 */
export const PresenterAction = forwardRef<
  HTMLButtonElement,
  Omit<ComponentProps<typeof Button>, "children" | "variant" | "size"> & {
    label: string;
    tip?: string;
    shortcut?: string;
    icon: LucideIcon;
    dot?: boolean;
  }
>(function PresenterAction(
  { label, tip, shortcut, icon: Icon, dot = false, className, ...props },
  ref,
) {
  const pressed = props["aria-pressed"] === true;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          ref={ref}
          type="button"
          variant={pressed ? "secondary" : "ghost"}
          size="icon"
          {...props}
          aria-label={label}
          data-dot={dot ? "" : undefined}
          className={cn("relative size-8", className)}
        >
          <Icon aria-hidden="true" />
          {dot ? (
            <span
              aria-hidden="true"
              data-slot="present-audience-dot"
              className="absolute top-[5px] right-[5px] size-[7px] rounded-full bg-warning"
            />
          ) : null}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {tip ?? label}
        {shortcut ? (
          <span data-tooltip-shortcut className="ms-2 text-background/70">
            {shortcut}
          </span>
        ) : null}
      </TooltipContent>
    </Tooltip>
  );
});
