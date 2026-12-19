/**
 * The pad (DG-412, RS-32 v2 target-20, -22, -24): Back, Up over Down, Next, and the link icon
 * before them when the scene has a link. It draws a `PadModel` (`pad-model.ts`) and runs nothing
 * itself: a press hands the control's action to the host, which moves its session (or finishes).
 *
 * `.claude/rules/ui-controls.md`: Next is the one accent control; every other control is a bare
 * icon, Down sits on the gray plate when a detour waits; the name and the shortcut are in the
 * tooltip only; no borders. A dimmed direction stays focusable and keeps its tooltip, which says
 * why nothing happens (`aria-disabled`, not `disabled`, so the tooltip still opens).
 */
import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@elabs-ai/components-ui";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CornerUpRight,
  type LucideIcon,
} from "lucide-react";
import type { ComponentProps } from "react";
import type { PadAction, PadControl, PadModel } from "./pad-model";

export interface StoryPadProps {
  readonly model: PadModel;
  /** A control with an action was pressed. */
  onAction(action: PadAction): void;
  /** Where the tooltips open (default above the pad). */
  readonly side?: ComponentProps<typeof TooltipContent>["side"];
  readonly className?: string;
  /**
   * Extra `data-*` attributes per control, rendered with the button (so they are there on the
   * first render): the presenter names its pad controls with `data-present-control`.
   */
  readonly controlData?: Partial<
    Record<PadControl["id"], Readonly<Record<`data-${string}`, string>>>
  >;
}

const ICONS: Readonly<Record<PadControl["id"], LucideIcon>> = {
  back: ArrowLeft,
  up: ArrowUp,
  down: ArrowDown,
  next: ArrowRight,
  link: CornerUpRight,
};

/** `aria-keyshortcuts` per direction (the DOM key values). */
const ARIA_KEYS: Readonly<Record<PadControl["id"], string>> = {
  back: "ArrowLeft",
  up: "ArrowUp",
  down: "ArrowDown",
  next: "ArrowRight Space",
  link: "J",
};

/**
 * Back, Up and Down open their tooltip ending at their own right edge, so it stays left of Next
 * (target-20) instead of centring over it.
 */
const TIP_ALIGN: Readonly<
  Record<PadControl["id"], ComponentProps<typeof TooltipContent>["align"]>
> = {
  back: "end",
  up: "end",
  down: "end",
  next: "center",
  link: "center",
};

function PadButton({
  control,
  onAction,
  side,
  variant,
  className,
  data,
}: {
  control: PadControl;
  onAction(action: PadAction): void;
  side: StoryPadProps["side"];
  variant: "default" | "secondary" | "ghost";
  className?: string;
  data: StoryPadProps["controlData"];
}) {
  const Icon = control.finish ? Check : ICONS[control.id];
  const run = () => {
    if (control.enabled && control.action) onAction(control.action);
  };
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant={variant}
          size="icon"
          {...data?.[control.id]}
          aria-label={control.label}
          aria-disabled={control.enabled ? undefined : true}
          aria-keyshortcuts={ARIA_KEYS[control.id]}
          data-pad={control.id}
          data-waiting={control.waiting ? "" : undefined}
          data-finish={control.finish ? "" : undefined}
          onClick={run}
          className={cn(
            !control.enabled &&
              "cursor-default opacity-30 hover:bg-transparent hover:text-current",
            className,
          )}
        >
          <Icon aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent
        side={side}
        align={TIP_ALIGN[control.id]}
        data-slot="story-pad-tip"
      >
        {control.tooltip}
        {control.enabled ? (
          <span data-tooltip-shortcut className="ms-2 text-background/70">
            {control.shortcut}
          </span>
        ) : null}
      </TooltipContent>
    </Tooltip>
  );
}

export function StoryPad({
  model,
  onAction,
  side = "top",
  className,
  controlData,
}: StoryPadProps) {
  return (
    <TooltipProvider>
      <div
        data-slot="story-pad"
        className={cn("flex flex-none items-center gap-0.5", className)}
      >
        {model.link ? (
          <PadButton
            control={model.link}
            onAction={onAction}
            side={side}
            data={controlData}
            variant="ghost"
          />
        ) : null}
        <div
          role="group"
          aria-label="Move through the story"
          className="flex items-center gap-0.5"
        >
          <PadButton
            control={model.back}
            onAction={onAction}
            side={side}
            data={controlData}
            variant="ghost"
          />
          {/* DG-616: on a touch screen Up and Down stand side by side, 44 px each
              (`src/shell/touch-targets.css`). */}
          <span data-pad-stack="" className="grid w-8 grid-rows-2">
            <PadButton
              control={model.up}
              onAction={onAction}
              side={side}
              data={controlData}
              variant="ghost"
              className="h-6 w-8 [&_svg]:size-3.5"
            />
            <PadButton
              control={model.down}
              onAction={onAction}
              side={side}
              data={controlData}
              variant={model.down.waiting ? "secondary" : "ghost"}
              className="h-6 w-8 [&_svg]:size-3.5"
            />
          </span>
          <PadButton
            control={model.next}
            onAction={onAction}
            side={side}
            data={controlData}
            variant="default"
            className="h-9 w-10"
          />
        </div>
      </div>
    </TooltipProvider>
  );
}
