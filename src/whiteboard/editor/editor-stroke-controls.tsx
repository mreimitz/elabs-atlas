import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import { Paintbrush } from "lucide-react";
import { useMemo } from "react";
import {
  LINE_STYLES,
  PATTERNS,
  type LineStyle,
  type Pattern,
  type WhiteboardBoard,
} from "../../spec/whiteboard-source.mjs";
import { WithTooltip } from "../../shell/with-tooltip";
import { WHITEBOARD_DASHES } from "../scene";
import type { EditorController } from "./editor-controller";
import { SelectedInk } from "./editor-ink-controls";
import { EDITOR_LABELS as labels } from "./editor-labels";
import {
  canStyle,
  hasStrokeOverride,
  type StrokeField,
  type StrokeValue,
} from "./editor-stroke";

function Sample({
  line = "clean",
  pattern = "solid",
}: {
  line?: LineStyle;
  pattern?: Pattern;
}) {
  return (
    <svg aria-hidden="true" viewBox="0 0 22 10" className="h-2.5 w-5">
      <path
        d={line === "sketch" ? "M1 5 Q6 2 11 5 T21 5" : "M1 5 H21"}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeDasharray={WHITEBOARD_DASHES[pattern] ?? undefined}
      />
    </svg>
  );
}

export function StrokeControls({
  line,
  pattern,
  set,
  follow,
}: {
  line?: LineStyle;
  pattern?: Pattern;
  set: (field: StrokeField, value: StrokeValue) => void;
  follow?: () => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium text-muted-foreground">
        {labels.lineStyle}
      </span>
      <ToggleGroup
        aria-label={labels.lineStyle}
        type="single"
        value={line ?? ""}
        onValueChange={(value) => {
          if (LINE_STYLES.includes(value as LineStyle))
            set("line", value as LineStyle);
        }}
      >
        {LINE_STYLES.map((value) => (
          <ToggleGroupItem
            size="sm"
            key={value}
            value={value}
            data-stroke-line={value}
          >
            <Sample line={value} />
            {labels.lineStyles[value]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <span className="text-xs font-medium text-muted-foreground">
        {labels.pattern}
      </span>
      <ToggleGroup
        aria-label={labels.pattern}
        type="single"
        value={pattern ?? ""}
        onValueChange={(value) => {
          if (PATTERNS.includes(value as Pattern))
            set("pattern", value as Pattern);
        }}
      >
        {PATTERNS.map((value) => (
          <ToggleGroupItem
            size="sm"
            key={value}
            value={value}
            data-stroke-pattern={value}
            className="flex h-auto flex-col gap-0.5 py-1"
          >
            <Sample pattern={value} />
            {labels.patterns[value]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {follow && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={follow}
          className="self-start"
        >
          {labels.followBoard}
        </Button>
      )}
    </div>
  );
}

export function SelectionStrokeMenu({
  side,
  controller,
  board,
  selection,
  open,
  onOpenChange,
  focusCanvas,
}: {
  side: "top" | "bottom" | "left";
  controller: EditorController;
  board: WhiteboardBoard | null;
  selection: readonly string[];
  open: boolean;
  onOpenChange: (value: boolean) => void;
  focusCanvas: () => void;
}) {
  const objects = useMemo(() => {
    const ids = new Set(selection);
    return (
      board?.objects.filter(canStyle).filter(({ id }) => ids.has(id)) ?? []
    );
  }, [board, selection]);
  const strokes = useMemo(
    () => (board ? controller.strokesOf(selection) : []),
    [board, controller, selection],
  );
  const text = controller.store.text;
  const overridden = useMemo(
    () =>
      objects.length > 0 &&
      hasStrokeOverride(text, new Set(objects.map(({ id }) => id))),
    [objects, text],
  );
  if (objects.length === 0 && strokes.length === 0) return null;
  const first = objects[0];
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <WithTooltip label={labels.lineStyle}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={labels.lineStyle}
            data-slot="whiteboard-precision-control"
          >
            <Paintbrush aria-hidden="true" />
          </Button>
        </PopoverTrigger>
      </WithTooltip>
      <PopoverContent
        side={side}
        align="start"
        className="w-60 p-3"
        aria-label={labels.lineStyle}
        data-slot="whiteboard-precision-control"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const content = event.currentTarget as HTMLElement;
          const button =
            content.querySelector<HTMLElement>(
              '[data-stroke-line][data-state="on"]',
            ) ??
            content.querySelector<HTMLElement>(
              "[data-stroke-line], [data-ink-brush]",
            );
          button?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusCanvas();
        }}
      >
        {first && (
          <StrokeControls
            line={
              objects.every(({ line }) => line === first.line)
                ? first.line
                : undefined
            }
            pattern={
              objects.every(({ pattern }) => pattern === first.pattern)
                ? first.pattern
                : undefined
            }
            set={(field, value) => controller.setSelectionStroke(field, value)}
            follow={
              overridden
                ? () => {
                    controller.followBoardStroke();
                  }
                : undefined
            }
          />
        )}
        {strokes.length > 0 && (
          <div className={first && "mt-3"}>
            <SelectedInk controller={controller} strokes={strokes} />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
