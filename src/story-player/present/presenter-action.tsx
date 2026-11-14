import { forwardRef, type ComponentProps } from "react";
import { Button } from "@elabs-ai/components-ui";
import type { LucideIcon } from "lucide-react";
import { WithTooltip } from "../../shell/with-tooltip";

/** Presenter controls share Atlas's hover/focus tooltip and an always-present accessible name. */
export const PresenterAction = forwardRef<
  HTMLButtonElement,
  Omit<ComponentProps<typeof Button>, "children"> & {
    label: string;
    shortcut?: string;
    icon: LucideIcon;
  }
>(function PresenterAction({ label, shortcut, icon: Icon, ...props }, ref) {
  return (
    <WithTooltip label={label} shortcut={shortcut}>
      <Button
        ref={ref}
        type="button"
        variant="outline"
        size="icon"
        {...props}
        aria-label={label}
      >
        <Icon aria-hidden="true" />
        <span className="sr-only">{label}</span>
      </Button>
    </WithTooltip>
  );
});
