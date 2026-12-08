import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactElement,
} from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@elabs-ai/components-ui";

export interface WithTooltipProps {
  /** The control's accessible name AND its tooltip's main line, from one string. */
  label: string;
  /** One control that renders a DOM element and forwards its ref and props. */
  children: ReactElement;
  side?: ComponentProps<typeof TooltipContent>["side"];
  /**
   * The keyboard shortcut, already written for this platform ("⌘B"), shown faint after the
   * label in the tooltip only; the accessible name stays `label`.
   */
  shortcut?: string;
  /**
   * For a control that opens a list or menu: whether it is open. Closing it hands the focus back
   * to the control, and that focus is no request for the tooltip: shown, it would take the next
   * Escape from the dialog around it. The tooltip stays closed until the pointer leaves the
   * control or the focus moves on.
   */
  menuOpen?: boolean;
}

/**
 * Names an icon-only control that `IconButton` cannot be — a toggle-group item, a pressed
 * `Toggle`, a menu trigger, the theme switcher — by its tooltip. The trigger passes
 * `aria-label` down, so the name and the tooltip cannot drift apart. Needs a
 * `TooltipProvider` above it (the top bar mounts one).
 *
 * P4: library gap — `IconButton` has no `asChild` and no pressed look, `ToggleGroupItem`
 * has no `label`/tooltip for an icon-only item, and `ThemeSwitcher`'s menu forms have no
 * tooltip; each composes `Tooltip` itself here.
 */
export function WithTooltip({
  label,
  children,
  side = "bottom",
  shortcut,
  menuOpen,
}: WithTooltipProps) {
  const [open, setOpen] = useState(false);
  const quiet = useRef(false);
  const wasOpen = useRef(false);
  // A layout effect: it runs before the closing list hands the focus back.
  useLayoutEffect(() => {
    if (wasOpen.current && !menuOpen) quiet.current = true;
    wasOpen.current = Boolean(menuOpen);
  }, [menuOpen]);
  const control =
    menuOpen === undefined
      ? {}
      : {
          open: open && !menuOpen,
          onOpenChange: (next: boolean) => {
            if (!next || !quiet.current) setOpen(next);
          },
        };
  const wake = () => {
    quiet.current = false;
  };
  return (
    <Tooltip {...control}>
      <TooltipTrigger
        asChild
        aria-label={label}
        onBlur={wake}
        onPointerLeave={wake}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={side}>
        {label}
        {shortcut ? (
          <span data-tooltip-shortcut className="ms-2 text-background/70">
            {shortcut}
          </span>
        ) : null}
      </TooltipContent>
    </Tooltip>
  );
}
