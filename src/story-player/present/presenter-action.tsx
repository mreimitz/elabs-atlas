import { forwardRef, type ComponentProps } from "react";
import { Button } from "@elabs-ai/components-ui";
import type { LucideIcon } from "lucide-react";
import { WithTooltip } from "../../shell/with-tooltip";

/**
 * Presenter controls share Atlas's hover/focus tooltip and an always-present accessible name.
 * DG-364 (RS-32 review: "five unlabelled icon buttons"): `labelled` shows the label beside the
 * icon from `sm` up; at phone width the icon stays with the name for assistive technology.
 */
export const PresenterAction = forwardRef<
  HTMLButtonElement,
  Omit<ComponentProps<typeof Button>, "children"> & {
    label: string;
    shortcut?: string;
    icon: LucideIcon;
    labelled?: boolean;
  }
>(function PresenterAction(
  { label, shortcut, icon: Icon, labelled = false, ...props },
  ref,
) {
  return (
    <WithTooltip label={label} shortcut={shortcut}>
      <Button
        ref={ref}
        type="button"
        variant="outline"
        size={labelled ? "sm" : "icon"}
        {...props}
        aria-label={label}
        data-labelled={labelled ? "" : undefined}
      >
        <Icon aria-hidden="true" />
        <span className={labelled ? "max-sm:sr-only" : "sr-only"}>{label}</span>
      </Button>
    </WithTooltip>
  );
});
