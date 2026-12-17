/**
 * DG-538: what the editor draws over a layout: the dotted outline of its empty cells, the selected
 * cell, the cell a drag would fill, the bars between its tracks and the plus of an empty cell. The
 * cells come from the store's overlay, so they are the boxes every other part uses. The read-only
 * view draws none of this.
 *
 * It sits below the selection's handles, so a handle wins where a bar ends beside it. Nothing here
 * moves with a transition. The plus replaces no control: before layouts there was no cell to fill.
 */
import { memo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Image, PackagePlus, Plus } from "lucide-react";
import {
  Button,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  TooltipProvider,
  cn,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { WithTooltip } from "../../shell/with-tooltip";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import { cellBounds } from "../../spec/whiteboard-layout.mjs";
import type { CellAddition, EditorController } from "./editor-controller";
import { EDITOR_LABELS } from "./editor-labels";
import {
  membersOf,
  soleLayout,
  type CellRef,
  type TrackAxis,
  type TrackLine,
} from "./editor-layouts";
import type { ViewTransform } from "../view-transform";
import type { EditorStore } from "./editor-store";
import { onScreen, place } from "./on-screen";
import { editorRenderProbe } from "./render-probe";
import { SHAPE_ICONS, TOOL_ICONS } from "./tool-row";

/** The slot of an empty cell's plus: its presses and keys are its own, not the canvas's. */
export const CELL_ADD = "whiteboard-cell-add";
/** The corner radius of a cell's plate on the board, in board units. */
const CELL_RADIUS = 8;
/** Below this size on the screen a cell has no room for the plus. */
const PLUS_ROOM = 36;
/** How far from its line a track bar takes the pointer, in screen px. */
const BAR_REACH = 4;
/** The sizes of a dragged track: their distance from the layout, and from the edge of the canvas. */
const SIZES_GAP = 12;
const SIZES_INSET = 80;

/** Reads a bar's `data-track`, such as `columns:0`. */
export function trackOf(
  value: string | undefined,
): { axis: TrackAxis; index: number } | null {
  const [, axis, index] = /^(columns|rows):(\d+)$/.exec(value ?? "") ?? [];
  return axis ? { axis: axis as TrackAxis, index: Number(index) } : null;
}

interface LayoutOverlayProps {
  controller: EditorController;
  /** The empty cell whose menu is open. */
  open: CellRef | null;
  setOpen: (cell: CellRef | null) => void;
  focusCanvas: () => void;
}

/** Nothing at all while no layout is selected and no cell is under the pointer. */
export const LayoutOverlay = memo(function LayoutOverlay(
  props: LayoutOverlayProps,
) {
  const { store } = props.controller;
  const o = useSyncExternalStore(store.subscribeOverlay, store.getOverlay);
  return props.open ||
    o.layout ||
    o.cellTarget ||
    o.cellHover ||
    o.cellFlash ? (
    <LayoutMarks {...props} o={o} />
  ) : null;
});

function LayoutMarks({
  controller,
  open,
  setOpen,
  focusCanvas,
  o,
}: LayoutOverlayProps & { o: ReturnType<EditorStore["getOverlay"]> }) {
  const { store } = controller;
  const selecting = useSyncExternalStore(
    store.subscribeTool,
    () => store.getTool().tool === "select",
  );
  editorRenderProbe.on?.("layout");
  const t = o.camera;
  const { layout, cellTarget, cellFlash } = o;
  const cellStyle = (box: Rect | null) => ({
    ...place(box && onScreen(box, t)),
    borderRadius: CELL_RADIUS * t.k,
  });
  const dragged = layout?.dragged;
  const add = selecting && !o.transforming ? plusCell(store, open) : null;
  return (
    <>
      <div
        data-slot="whiteboard-layout-overlay"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
      >
        {layout?.empty.map((box, i) => (
          <div
            key={i}
            data-slot="whiteboard-empty-cell"
            className="absolute top-0 left-0 border border-dotted border-muted-foreground"
            style={cellStyle(box)}
          />
        ))}
        <div
          data-slot="whiteboard-cell-target"
          className="absolute top-0 left-0 bg-(--wb-selection)/12"
          style={cellStyle(
            cellTarget && !cellTarget.full ? cellTarget.box : null,
          )}
        />
        <div
          data-slot="whiteboard-cell"
          className="absolute top-0 left-0 border-2 border-(--wb-selection)"
          style={cellStyle(layout?.cell ?? null)}
        />
        <div
          data-slot="whiteboard-cell-flash"
          className="absolute top-0 left-0 border-2 border-destructive"
          style={cellStyle(cellFlash)}
        />
        {selecting
          ? layout?.lines.map((line) => (
              <TrackBar
                key={`${line.axis}:${line.index}`}
                line={line}
                camera={t}
                held={
                  dragged?.line.axis === line.axis &&
                  dragged.line.index === line.index
                }
              />
            ))
          : null}
        {/* After every bar, so that none is drawn through the numbers. */}
        {selecting && dragged ? (
          <span
            data-slot="whiteboard-track-sizes"
            className="absolute rounded-md bg-surface-elevated px-2 py-1 text-xs whitespace-nowrap text-foreground tabular-nums shadow-ring-sm"
            style={besideBar(
              onScreen(lineBox(dragged.line), t),
              dragged.line.axis,
            )}
          >
            {EDITOR_LABELS.trackSizes(...dragged.sizes)}
          </span>
        ) : null}
      </div>
      {add ? (
        <CellPlus
          controller={controller}
          cell={add.ref}
          box={onScreen(add.box, t)}
          always={add.always}
          open={open !== null}
          setOpen={setOpen}
          focusCanvas={focusCanvas}
        />
      ) : null}
    </>
  );
}

/** A line between tracks as a box without width or height, in board units. */
const lineBox = ({ axis, at, from, to }: TrackLine): Rect =>
  axis === "columns"
    ? { x: at, y: from, w: 0, h: to - from }
    : { x: from, y: at, w: to - from, h: 0 };

/** Just outside the layout, at the end of the dragged bar: no handle and no cell is covered. */
const besideBar = (box: Rect, axis: TrackAxis) =>
  axis === "columns"
    ? {
        left: box.x,
        top: Math.max(box.y - SIZES_GAP, SIZES_INSET),
        transform: "translate(-50%, -100%)",
      }
    : {
        left: Math.max(box.x - SIZES_GAP, SIZES_INSET),
        top: box.y,
        transform: "translate(-100%, -50%)",
      };

/** The bar in the gap between two tracks, which a drag moves. */
function TrackBar({
  line,
  camera,
  held,
}: {
  line: TrackLine;
  camera: ViewTransform;
  held: boolean;
}) {
  const columns = line.axis === "columns";
  const box = onScreen(lineBox(line), camera);
  return (
    <div
      data-track={`${line.axis}:${line.index}`}
      title={EDITOR_LABELS.trackResize}
      className={cn(
        "group/track pointer-events-auto absolute top-0 left-0 flex items-center justify-center",
        "before:absolute before:hidden before:size-11 before:content-[''] group-data-[touch=true]/board:before:block group-data-[typing=true]/board:hidden",
        columns ? "cursor-col-resize" : "cursor-row-resize",
      )}
      style={place({
        x: box.x - (columns ? BAR_REACH : 0),
        y: box.y - (columns ? 0 : BAR_REACH),
        w: columns ? 2 * BAR_REACH : box.w,
        h: columns ? box.h : 2 * BAR_REACH,
      })}
    >
      <div
        className={cn(
          "rounded-full bg-(--wb-selection)",
          columns
            ? "h-full w-0.5 group-hover/track:w-1"
            : "h-0.5 w-full group-hover/track:h-1",
          held && (columns ? "w-1" : "h-1"),
        )}
      />
    </div>
  );
}

/** The empty cell that shows a plus: the one whose menu is open, under the pointer or selected. */
function plusCell(
  store: EditorStore,
  open: CellRef | null,
): { ref: CellRef; box: Rect; always: boolean } | null {
  const hover = store.getCellHover();
  const selected = store.getCell();
  for (const ref of [open, hover, selected]) {
    const layout = ref && soleLayout(store.board, [ref.layout]);
    if (!ref || !layout || layout.locked) continue;
    const box = cellBounds(layout, ref.cell);
    if (box && membersOf(layout, ref.cell).length === 0)
      return { ref, box, always: ref === open || ref.cell === selected?.cell };
  }
  return null;
}

/** The plus in the middle of an empty cell, and what it can add there. */
function CellPlus({
  controller,
  cell,
  box,
  always,
  open,
  setOpen,
  focusCanvas,
}: {
  controller: EditorController;
  cell: CellRef;
  box: Rect;
  /** Shown however small the cell is: it is selected, or its menu is open. */
  always: boolean;
  open: boolean;
  setOpen: (cell: CellRef | null) => void;
  focusCanvas: () => void;
}) {
  // What was chosen runs once the menu has closed and let go of the focus: it may open a text.
  const chosen = useRef<CellAddition | null>(null);
  const entries: readonly (readonly [CellAddition, string, ReactNode])[] = [
    ["sticky", EDITOR_LABELS.tools.sticky, TOOL_ICONS.sticky],
    ["text", EDITOR_LABELS.tools.text, TOOL_ICONS.text],
    ["shape", EDITOR_LABELS.tools.shape, SHAPE_ICONS.rect],
    ...(controller.canAddImage
      ? ([["image", EDITOR_LABELS.imageFile, <Image />]] as const)
      : []),
    ...(controller.canPick
      ? ([["asset", EDITOR_LABELS.addAsset, <PackagePlus />]] as const)
      : []),
  ];
  if (!always && Math.min(box.w, box.h) < PLUS_ROOM) return null;
  return (
    <TooltipProvider>
      <DropdownMenu
        open={open}
        onOpenChange={(next) => setOpen(next ? cell : null)}
      >
        <WithTooltip label={EDITOR_LABELS.cellAdd}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              data-slot={CELL_ADD}
              className="absolute z-[1] -translate-x-1/2 -translate-y-1/2 rounded-full bg-surface-elevated shadow-ring-sm pointer-coarse:size-11"
              style={{ left: box.x + box.w / 2, top: box.y + box.h / 2 }}
              onKeyDown={(event) => {
                if (open || (event.key !== "Tab" && event.key !== "Escape"))
                  return;
                // Escape and Shift+Tab go back to the cell, Tab to the next object, as they do
                // from a story's "Choose scene…".
                if (
                  event.key === "Tab" &&
                  !event.shiftKey &&
                  !controller.onKey({
                    key: "Tab",
                    shift: false,
                    mod: false,
                    alt: false,
                  })
                )
                  return;
                event.preventDefault();
                event.stopPropagation();
                focusCanvas();
              }}
            >
              <Plus aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
        </WithTooltip>
        <DropdownMenuContent
          data-slot="whiteboard-cell-menu"
          aria-label={EDITOR_LABELS.cellAdd}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusCanvas();
            const what = chosen.current;
            chosen.current = null;
            if (what) controller.addToCell(cell, what);
          }}
        >
          {entries.map(([what, label, icon]) => (
            <DropdownMenuItem
              key={what}
              data-cell-add={what}
              onSelect={() => {
                chosen.current = what;
              }}
            >
              <span className="[&>svg]:size-4" aria-hidden="true">
                {icon}
              </span>
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </TooltipProvider>
  );
}

/** A layout with content is removed with it or without it; Escape keeps everything. */
export function RemoveLayoutDialog({
  controller,
  id,
  onClose,
  focusCanvas,
}: {
  controller: EditorController;
  /** The layout asked about; null while there is no question. */
  id: string | null;
  onClose: () => void;
  focusCanvas: () => void;
}) {
  const answer = (keep: boolean) => () => {
    onClose();
    if (id) controller.removeLayout(id, keep);
  };
  return (
    <Dialog open={id !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogShell
        size="sm"
        data-slot="whiteboard-remove-layout"
        title={EDITOR_LABELS.layoutRemoveAsk}
        secondary={{
          label: EDITOR_LABELS.layoutRemoveAll,
          slot: "whiteboard-remove-everything",
          onClick: answer(false),
        }}
        primary={{
          label: EDITOR_LABELS.layoutKeep,
          slot: "whiteboard-keep-content",
          onClick: answer(true),
        }}
        bodyClassName="text-sm text-muted-foreground"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusCanvas();
        }}
      >
        {EDITOR_LABELS.layoutRemoveNote}
      </DialogShell>
    </Dialog>
  );
}
