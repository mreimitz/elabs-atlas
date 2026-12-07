/**
 * DG-534: the board's zoom control at the canvas's bottom right (item design, DG-532 study: fit,
 * minus, the percentage, plus). The editor and the read-only view draw this one component; it
 * replaces no control, since a board had zoom by wheel, pinch and keys only.
 *
 * The look is the diagrams' zoom box: one raised surface, bare icons in it, the name and the key in
 * the tooltip. The percentage is a button that goes to 100%. At the smallest and largest zoom the
 * button that can do nothing is `aria-disabled`, not `disabled`, so focus never drops to <body>.
 * A pointer's click hands focus back to the board, where the keys act; a keyboard's keeps it here.
 *
 * Place: a holder without width between the canvas and the Outline panel, so the control sits at
 * the visible canvas's corner whether the panel is open or not. In the document it comes after the
 * panel (item "Focus order": panel content, then the zoom control); CSS `order` draws it before.
 */
import { Button, TooltipProvider } from "@elabs-ai/components-ui";
import { Maximize, Minus, Plus } from "lucide-react";
import { memo, type MouseEvent, type ReactNode } from "react";
import { WithTooltip } from "../shell/with-tooltip";
import { editorRenderProbe } from "./editor/render-probe";
import { WHITEBOARD_LABELS } from "./labels";
import { MAX_ZOOM, MIN_ZOOM, ZOOM_STEP } from "./view-transform";

/** A zoom as the control shows it, in whole percent. */
export const zoomPercent = (k: number): number => Math.round(k * 100);

export interface ZoomControlProps {
  /** The zoom in whole percent (`zoomPercent`). */
  readonly percent: number;
  readonly onFit: () => void;
  readonly onZoom: (factor: number | "actual") => void;
  /** Hands focus back to the board after a pointer's click. */
  readonly focusBoard: () => void;
  readonly snap?: { label: string; enabled: boolean; toggle: () => void };
  /** The keys that do the same on the board, written for this platform. */
  readonly keys: {
    readonly fit: string;
    readonly out: string;
    readonly in: string;
    readonly actual?: string;
  };
}

/**
 * It renders when the whole percent changes, not per camera frame: a caller that itself renders
 * per camera frame keeps the props stable.
 */
export const ZoomControl = memo(function ZoomControl({
  percent,
  onFit,
  onZoom,
  focusBoard,
  snap,
  keys,
}: ZoomControlProps) {
  editorRenderProbe.on?.("zoom");
  const button = (
    slot: string,
    label: string,
    key: string,
    icon: ReactNode,
    act: () => void,
    off = false,
  ) => (
    <WithTooltip label={label} shortcut={key} side="top">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        data-slot={`whiteboard-zoom-${slot}`}
        aria-disabled={off || undefined}
        className="aria-disabled:opacity-50 pointer-coarse:size-11"
        onClick={(event) => {
          if (!off) act();
          leave(event, focusBoard);
        }}
      >
        {icon}
      </Button>
    </WithTooltip>
  );
  const { zoom } = WHITEBOARD_LABELS;
  return (
    <div className="relative order-1 w-0 shrink-0">
      <TooltipProvider>
        <div
          role="group"
          aria-label={zoom.group}
          data-slot="whiteboard-zoom"
          className="absolute right-3 bottom-3 z-[1] flex touch-manipulation items-center gap-0.5 rounded-lg bg-surface-elevated p-0.5 text-foreground shadow-ring-sm"
        >
          {snap && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-slot="whiteboard-zoom-snap"
              aria-pressed={snap.enabled}
              className="aria-pressed:bg-surface-muted pointer-coarse:h-11"
              onClick={(event) => {
                snap.toggle();
                leave(event, focusBoard);
              }}
            >
              {snap.label}
            </Button>
          )}
          {button("fit", zoom.fit, keys.fit, <Maximize />, onFit)}
          <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-border" />
          {button(
            "out",
            zoom.out,
            keys.out,
            <Minus />,
            () => onZoom(1 / ZOOM_STEP),
            percent <= zoomPercent(MIN_ZOOM),
          )}
          <WithTooltip label={zoom.actual} shortcut={keys.actual} side="top">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-slot="whiteboard-zoom-percent"
              // The name holds the words on the button, then what a press does.
              aria-label={`${percent}%, ${zoom.actual}`}
              className="min-w-12 px-1 tabular-nums pointer-coarse:h-11"
              onClick={(event) => {
                onZoom("actual");
                leave(event, focusBoard);
              }}
            >
              {percent}%
            </Button>
          </WithTooltip>
          {button(
            "in",
            zoom.in,
            keys.in,
            <Plus />,
            () => onZoom(ZOOM_STEP),
            percent >= zoomPercent(MAX_ZOOM),
          )}
        </div>
      </TooltipProvider>
    </div>
  );
});

/** A click made with a pointer (`detail` counts its presses; a key's click has none). */
export function leave(event: MouseEvent, focusBoard: () => void): void {
  if (event.detail > 0) focusBoard();
}
