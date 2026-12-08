/**
 * DG-535: the controls of freehand ink: the ink bar, which is there while the pen is on, and the
 * same three choices for selected strokes in the selection's line style popover.
 *
 * The bar stands on the canvas under the tool row, clear of the rulers. It replaces no control:
 * the brush, the width and the colour belong to the pen alone, so the row holds only the pen.
 * A mouse click hands focus back to the canvas, where the keys act; a key's click keeps it.
 */
import {
  Button,
  Checkbox,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ToggleGroup,
  ToggleGroupItem,
  TooltipProvider,
} from "@elabs-ai/components-ui";
import { Shapes } from "lucide-react";
import {
  memo,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  INK_WIDTHS,
  type InkObject,
  type InkStyle,
} from "../../spec/whiteboard-ink-edit.mjs";
import { BRUSHES, type Brush } from "../../spec/whiteboard-source.mjs";
import { motionMs, readMotion } from "../../motion";
import { WithTooltip } from "../../shell/with-tooltip";
import { INK_COLORS } from "../ink/ink-session";
import { roleStroke } from "../scene";
import { leave } from "../zoom-control";
import type { EditorController } from "./editor-controller";
import { EDITOR_LABELS } from "./editor-labels";

const labels = EDITOR_LABELS.ink;

/** `undefined` where selected strokes differ. */
type InkChoice = { [K in keyof InkStyle]: InkStyle[K] | undefined };

interface ChoiceProps {
  value: InkChoice;
  set: (change: Partial<InkStyle>) => void;
  /** After a choice: the bar gives the canvas its focus back, a popover keeps it. */
  focusCanvas?: () => void;
}

function BrushChoice({ value, set, focusCanvas }: ChoiceProps) {
  return (
    <Select
      value={value.brush ?? ""}
      onValueChange={(brush) => set({ brush: brush as Brush })}
    >
      <SelectTrigger
        aria-label={labels.brush}
        data-ink-brush=""
        className="h-8 w-32 min-w-0 border-0 bg-surface-elevated shadow-none pointer-coarse:h-11"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent
        onCloseAutoFocus={
          focusCanvas &&
          ((event) => {
            event.preventDefault();
            focusCanvas();
          })
        }
      >
        {BRUSHES.map((brush) => (
          <SelectItem key={brush} value={brush}>
            {labels.brushes[brush]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function WidthChoice({ value, set, focusCanvas }: ChoiceProps) {
  return (
    <ToggleGroup
      type="single"
      aria-label={labels.width}
      value={value.width === undefined ? "" : String(value.width)}
      onValueChange={(width) => {
        if (width) set({ width: Number(width) });
      }}
      onClick={focusCanvas && ((event) => leave(event, focusCanvas))}
    >
      {INK_WIDTHS.map((width) => (
        <ToggleGroupItem
          key={width}
          size="sm"
          value={String(width)}
          aria-label={labels.widthOf(width)}
          data-ink-width={width}
          className="min-w-8 px-1.5 tabular-nums pointer-coarse:size-11"
        >
          {width}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function ColorChoice({ value, set, focusCanvas }: ChoiceProps) {
  return (
    <ToggleGroup
      type="single"
      aria-label={labels.color}
      value={value.color ?? ""}
      onValueChange={(color) => {
        if (color) set({ color: color as InkStyle["color"] });
      }}
      onClick={focusCanvas && ((event) => leave(event, focusCanvas))}
    >
      {INK_COLORS.map((color) => (
        <WithTooltip key={color} label={labels.colors[color]}>
          {/* The tooltip takes `data-state`, so the ring follows `aria-checked`. */}
          <ToggleGroupItem
            size="sm"
            value={color}
            data-ink-color={color}
            className="group/swatch size-8 min-w-0 p-0 pointer-coarse:size-11"
          >
            <span
              aria-hidden="true"
              className="size-4 rounded-full ring-foreground ring-offset-2 ring-offset-surface-elevated group-aria-checked/swatch:ring-2"
              style={{ background: roleStroke(color) }}
            />
          </ToggleGroupItem>
        </WithTooltip>
      ))}
    </ToggleGroup>
  );
}

export const InkBar = memo(function InkBar({
  controller,
  focusCanvas,
}: {
  controller: EditorController;
  focusCanvas: () => void;
}) {
  const { ink, store } = controller;
  const open = useSyncExternalStore(
    store.subscribeTool,
    () => store.getTool().tool === "pen",
  );
  const settings = useSyncExternalStore(
    ink.settings.subscribe,
    ink.settings.get,
  );
  // The bar comes and goes with the pen over the short fade. It stays mounted until its fade
  // out ends, out of reach of the pointer and the keys.
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  const bar = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) return;
    if (!open && element.contains(document.activeElement)) focusCanvas();
    const duration = motionMs("fast");
    if (!duration || !element.animate) {
      if (!open) setShown(false);
      return;
    }
    const fade = element.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration,
      easing: readMotion().ease,
      direction: open ? "normal" : "reverse",
      fill: "both",
    });
    if (!open) fade.onfinish = () => setShown(false);
    return () => fade.cancel();
  }, [open, focusCanvas]);
  const id = useId();
  if (!shown && !open) return null;
  const choice = {
    value: settings,
    set: (change: Partial<InkStyle>) => ink.set(change),
    focusCanvas,
  };
  const marks = settings.brush === "highlighter";
  return (
    <TooltipProvider>
      <div
        ref={bar}
        role="group"
        aria-label={labels.bar}
        inert={!open}
        data-slot="whiteboard-ink-bar"
        data-open={open || undefined}
        className="pointer-events-auto absolute top-8 left-8 z-[3] flex max-w-[calc(100%-3rem)] cursor-default flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-surface-elevated p-1 pr-3 shadow-ring-sm"
      >
        <BrushChoice {...choice} />
        <WidthChoice {...choice} />
        <ColorChoice {...choice} />
        <div className="flex items-center gap-2">
          <Checkbox
            id={id}
            checked={settings.assist && !marks}
            disabled={marks}
            aria-describedby={`${id}-note`}
            onCheckedChange={(value) => ink.set({ assist: value === true })}
            onClick={(event) => leave(event, focusCanvas)}
          />
          <Label
            htmlFor={id}
            title={marks ? labels.assistHighlighter : labels.assistNote}
          >
            {labels.assist}
          </Label>
          <span id={`${id}-note`} className="sr-only">
            {marks ? labels.assistHighlighter : labels.assistNote}
          </span>
        </div>
      </div>
    </TooltipProvider>
  );
});

const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex flex-col items-start gap-1">
    <span className="text-xs font-medium text-muted-foreground">{name}</span>
    {children}
  </div>
);

/** Brush, width, colour and Smart assist of the selected strokes. */
export function SelectedInk({
  controller,
  strokes,
}: {
  controller: EditorController;
  strokes: readonly InkObject[];
}) {
  const shared = <K extends keyof InkStyle>(
    key: K,
    fallback: InkStyle[K],
  ): InkStyle[K] | undefined => {
    const values = new Set(strokes.map((stroke) => stroke[key] ?? fallback));
    return values.size === 1 ? ([...values][0] as InkStyle[K]) : undefined;
  };
  const choice = {
    value: {
      brush: shared("brush", "pen"),
      width: shared("width", 2),
      color: shared("color", "ink-1"),
    },
    set: (change: Partial<InkStyle>) => void controller.setSelectedInk(change),
  };
  const fits = strokes.some(({ brush }) => brush !== "highlighter");
  return (
    <TooltipProvider>
      <div className="flex flex-col gap-2" data-slot="whiteboard-selected-ink">
        <Row name={labels.brush}>
          <BrushChoice {...choice} />
        </Row>
        <Row name={labels.width}>
          <WidthChoice {...choice} />
        </Row>
        <Row name={labels.color}>
          <ColorChoice {...choice} />
        </Row>
        {fits && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-ink-fit=""
            className="self-start"
            onClick={() => controller.fitSelectedInk()}
          >
            <Shapes aria-hidden="true" />
            {labels.assist}
          </Button>
        )}
      </div>
    </TooltipProvider>
  );
}
