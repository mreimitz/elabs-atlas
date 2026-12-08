import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  TooltipProvider,
} from "@elabs-ai/components-ui";
import { Group, LayoutGrid, Plus } from "lucide-react";
import {
  memo,
  useEffect,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { boundsOf } from "../../spec/whiteboard-geometry.mjs";
import { WHITEBOARD_TIDY_GAP } from "../../spec/whiteboard-arrange.mjs";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import { WithTooltip } from "../../shell/with-tooltip";
import type { ViewTransform } from "../view-transform";
import type { EditorController } from "./editor-controller";
import {
  planTidy,
  type ConnectedDirection,
  type TidyLayout,
  type TidyPlan,
} from "./editor-arranging";
import { EDITOR_LABELS as labels } from "./editor-labels";
import { RULER_SIZE } from "./editor-rulers";
import { hasStroke } from "./editor-stroke";
import { SelectionStrokeMenu } from "./editor-stroke-controls";

const canUseNarrow = () => typeof window !== "undefined" && !!window.matchMedia;
const isNarrow = () =>
  canUseNarrow() && window.matchMedia("(width < 600px)").matches;
function subscribeNarrow(listener: () => void) {
  if (!canUseNarrow()) return () => {};
  const query = window.matchMedia("(width < 600px)");
  query.addEventListener?.("change", listener);
  return () => query.removeEventListener?.("change", listener);
}

const layouts: readonly TidyLayout[] = ["row", "column", "grid"];
const directions: readonly ConnectedDirection[] = [
  "left",
  "right",
  "up",
  "down",
];

export const screen = (box: Rect, camera: ViewTransform) => ({
  x: camera.x + box.x * camera.k,
  y: camera.y + box.y * camera.k,
  w: box.w * camera.k,
  h: box.h * camera.k,
});

/** The 46 px resize target and the 44 px touch button must have disjoint hit areas. */
export const connectedOffset = (touch: boolean) => (touch ? 48 : 28);

export function inConnectedZone(
  box: Rect,
  x: number,
  y: number,
  touch: boolean,
): boolean {
  const reach = connectedOffset(touch) + (touch ? 22 : 16);
  return (
    x >= box.x - reach &&
    x <= box.x + box.w + reach &&
    y >= box.y - reach &&
    y <= box.y + box.h + reach
  );
}

function ConnectedHandles({
  controller,
  box,
  visible,
  touch,
}: {
  controller: EditorController;
  box: Rect;
  visible: boolean;
  touch: boolean;
}) {
  const offset = connectedOffset(touch);
  const points = {
    left: [box.x - offset, box.y + box.h / 2],
    right: [box.x + box.w + offset, box.y + box.h / 2],
    up: [box.x + box.w / 2, box.y - offset],
    down: [box.x + box.w / 2, box.y + box.h + offset],
  };
  return (
    <TooltipProvider>
      {directions.map((direction) => (
        <WithTooltip key={direction} label={labels.connectDirection(direction)}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            data-slot="whiteboard-precision-control"
            data-connected-direction={direction}
            aria-label={labels.connectDirection(direction)}
            className={`absolute z-[1] -translate-x-1/2 -translate-y-1/2 rounded-full bg-surface-elevated shadow-ring-sm ${touch ? "size-11" : ""} ${visible ? "pointer-events-auto" : "pointer-events-none opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100"}`}
            style={{ left: points[direction][0], top: points[direction][1] }}
            onClick={() => controller.addConnected(direction)}
          >
            <Plus aria-hidden="true" />
          </Button>
        </WithTooltip>
      ))}
    </TooltipProvider>
  );
}

export interface SelectionPanel {
  kind: "tidy" | "style";
  selection: readonly string[];
}

/** The room each popover needs above the bar. */
const PANEL_HEIGHT: Record<SelectionPanel["kind"], number> = {
  tidy: 200,
  style: 250,
};

/** A popover opens away from the selection, so it does not cover what it changes. */
function panelSide(kind: SelectionPanel["kind"], top: number, rect: Rect) {
  if (top > rect.y) return "bottom";
  return top >= PANEL_HEIGHT[kind] ? "top" : "left";
}

function toolbarTop(rect: Rect, clearance: number, height: number): number {
  const edge = RULER_SIZE + 4;
  const above = rect.y - clearance - 36;
  const below = rect.y + rect.h + clearance;
  return above >= edge || below + 36 > height ? Math.max(edge, above) : below;
}

export const EditorSelectionTools = memo(function EditorSelectionTools({
  controller,
  canvas,
  over,
  panel,
  setPanel,
  focusCanvas,
}: {
  controller: EditorController;
  canvas: RefObject<HTMLDivElement | null>;
  over: {
    subscribe: (listener: () => void) => () => void;
    get: () => string | null;
  };
  panel: SelectionPanel | null;
  setPanel: (panel: SelectionPanel | null) => void;
  focusCanvas: () => void;
}) {
  const { store } = controller;
  const board = useSyncExternalStore(store.subscribeBoard, store.getBoard);
  const selection = useSyncExternalStore(
    store.subscribeOverlay,
    () => store.getOverlay().selection,
  );
  const transforming = useSyncExternalStore(
    store.subscribeOverlay,
    () => store.getOverlay().transforming,
  );
  const camera = useSyncExternalStore(store.subscribeCamera, store.getCamera);
  const selecting = useSyncExternalStore(
    store.subscribeTool,
    () => store.getTool().tool === "select",
  );
  const touching = useSyncExternalStore(
    store.subscribeTool,
    () => store.getTool().touch,
  );
  const pointingAt = useSyncExternalStore(over.subscribe, over.get);
  const editing = useSyncExternalStore(
    store.subscribeEditing,
    store.getEditing,
  );
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow, () => false);
  const [layout, changeLayout] = useState<TidyLayout>("row");
  const [gap, changeGap] = useState(String(WHITEBOARD_TIDY_GAP));
  const layoutId = useId();
  const selectedBounds = useMemo(
    () => board && boundsOf(board, selection),
    [board, selection],
  );
  const selected =
    selection.length === 1
      ? board?.objects.find(({ id }) => id === selection[0])
      : null;
  const gapValue = Number(gap);
  const valid = gap.trim() !== "" && Number.isFinite(gapValue) && gapValue >= 0;
  const plan = useMemo<TidyPlan | null>(
    () =>
      board && selection.length > 1
        ? planTidy(
            board,
            selection,
            layout,
            valid ? gapValue : WHITEBOARD_TIDY_GAP,
          )
        : null,
    [board, selection, layout, valid, gapValue],
  );
  const canTidy = (plan?.boxes.size ?? 0) >= 2;
  const toolbarVisible =
    selecting && !transforming && !editing && !!selectedBounds;
  const active =
    panel &&
    panel.selection === selection &&
    toolbarVisible &&
    (panel.kind === "tidy"
      ? canTidy
      : board?.objects.some(
          (object) => selection.includes(object.id) && hasStroke(object),
        ));
  const open = !!active && panel.kind === "tidy";
  const styleOpen = !!active && panel.kind === "style";
  useEffect(() => {
    if (panel && !active) setPanel(null);
    if (open) return;
    changeLayout("row");
    changeGap(String(WHITEBOARD_TIDY_GAP));
  }, [active, open, panel, setPanel]);
  const changeOpen = (next: boolean) => {
    setPanel(next && canTidy ? { kind: "tidy", selection } : null);
  };
  const focusLayout = (event: Event) => {
    event.preventDefault();
    (event.currentTarget as HTMLElement)
      .querySelector<HTMLElement>("[data-tidy-layout]")
      ?.focus();
  };
  const restoreFocus = (event: Event) => {
    event.preventDefault();
    focusCanvas();
  };

  if (!selecting || transforming || editing || !selectedBounds) return null;
  const rect = screen(selectedBounds, camera);
  const edge = RULER_SIZE + 4;
  const height = canvas.current?.clientHeight || Infinity;
  const gripClearance = touching ? 29 : 6;
  const strokeMenu = (top: number) => (
    <SelectionStrokeMenu
      side={panelSide("style", top, rect)}
      controller={controller}
      board={board}
      selection={selection}
      open={styleOpen}
      onOpenChange={(next) =>
        setPanel(next ? { kind: "style", selection } : null)
      }
      focusCanvas={focusCanvas}
    />
  );
  if (selection.length === 1) {
    if (!selected || !hasStroke(selected)) return null;
    const clearance =
      selected.type === "shape"
        ? connectedOffset(touching) + (touching ? 22 : 16) + 6
        : gripClearance;
    const top = toolbarTop(rect, clearance, height);
    return (
      <TooltipProvider>
        {selected.type === "shape" && (
          <ConnectedHandles
            controller={controller}
            box={screen(selected.box, camera)}
            visible={touching || pointingAt === selected.id}
            touch={touching}
          />
        )}
        <div
          data-slot="whiteboard-precision-control"
          className="pointer-events-auto absolute z-[1] flex rounded-md bg-surface-elevated p-1 shadow-ring-sm"
          style={{ left: Math.max(edge, rect.x), top }}
        >
          {strokeMenu(top)}
        </div>
      </TooltipProvider>
    );
  }
  const left = Math.max(
    edge,
    Math.min(rect.x, (canvas.current?.clientWidth || Infinity) - 228),
  );
  const top = toolbarTop(rect, gripClearance, height);
  const trigger = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      data-slot="whiteboard-tidy-trigger"
      aria-disabled={!canTidy || undefined}
      onClick={narrow ? () => changeOpen(true) : undefined}
    >
      <LayoutGrid aria-hidden="true" />
      {labels.tidy}
    </Button>
  );
  const form = (
    <form
      data-slot="whiteboard-precision-control"
      className="mt-3 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && canTidy && plan) controller.commitTidySelection(plan);
        else return;
        changeOpen(false);
      }}
    >
      <div className="flex items-center justify-between gap-2 text-sm">
        <label id={layoutId}>{labels.tidyLayout}</label>
        <Select
          value={layout}
          onValueChange={(value) => changeLayout(value as TidyLayout)}
        >
          <SelectTrigger
            aria-labelledby={layoutId}
            data-tidy-layout=""
            className="h-8 min-w-0 border-0 bg-surface-elevated shadow-none"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {layouts.map((value) => (
              <SelectItem key={value} value={value}>
                {labels.tidyLayouts[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <label className="flex items-center justify-between gap-2 text-sm">
        {labels.tidyGap}
        <Input
          type="number"
          min={0}
          step="0.01"
          required
          value={gap}
          className="h-8 w-32"
          onChange={(event) => changeGap(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }}
          aria-invalid={!valid || undefined}
        />
      </label>
      <div className="flex justify-end gap-2 border-t pt-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => changeOpen(false)}
        >
          {labels.tidyCancel}
        </Button>
        <Button type="submit" size="sm" disabled={!valid || !canTidy}>
          {labels.tidyApply}
        </Button>
      </div>
    </form>
  );
  return (
    <TooltipProvider>
      {open &&
        plan &&
        valid &&
        [...plan.boxes].map(([id, box]) => {
          const target = screen(box, camera);
          return (
            <div
              key={id}
              data-slot="whiteboard-tidy-ghost"
              aria-hidden="true"
              className="pointer-events-none absolute border border-dashed border-(--wb-selection) bg-(--wb-selection)/40"
              style={{
                left: target.x,
                top: target.y,
                width: target.w,
                height: target.h,
              }}
            />
          );
        })}
      <div
        data-slot="whiteboard-precision-control"
        role="toolbar"
        aria-label={labels.selectionTools}
        className="pointer-events-auto absolute z-[1] flex gap-1 rounded-md bg-surface-elevated p-1 shadow-ring-sm"
        style={{ left, top }}
      >
        {!canTidy ? (
          <WithTooltip label={labels.tidyDisabled}>{trigger}</WithTooltip>
        ) : narrow ? (
          <>
            {trigger}
            <Sheet open={open} onOpenChange={changeOpen}>
              <SheetContent
                side="bottom"
                className="p-4 [&>[data-slot=sheet-close]]:hidden"
                data-slot="whiteboard-precision-control"
                onOpenAutoFocus={focusLayout}
                onCloseAutoFocus={restoreFocus}
              >
                <SheetTitle>{labels.tidy}</SheetTitle>
                <SheetDescription className="sr-only">
                  {labels.tidyLayout}
                </SheetDescription>
                {form}
              </SheetContent>
            </Sheet>
          </>
        ) : (
          <Popover open={open} onOpenChange={changeOpen}>
            <PopoverTrigger asChild>{trigger}</PopoverTrigger>
            <PopoverContent
              side={panelSide("tidy", top, rect)}
              align="start"
              className="w-48 p-3"
              data-slot="whiteboard-precision-control"
              aria-label={labels.tidy}
              onOpenAutoFocus={focusLayout}
              onCloseAutoFocus={restoreFocus}
            >
              <h2 className="text-sm font-semibold">{labels.tidy}</h2>
              {form}
            </PopoverContent>
          </Popover>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            controller.onKey({ key: "g", shift: false, alt: false, mod: true });
            focusCanvas();
          }}
        >
          <Group aria-hidden="true" />
          {labels.groupSelection}
        </Button>
        {strokeMenu(top)}
      </div>
    </TooltipProvider>
  );
});
