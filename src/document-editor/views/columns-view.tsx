/**
 * DG-159: the visual editor's column grid, laid out as the page lays it out (`ColumnsGrid`):
 * its columns are the grid's cells, its `ratio` the template, and `divider="true"` the line
 * between them (`src/index.css`).
 *
 * Owner request 2026-10-19: each boundary between two columns has a resize handle, a thin
 * vertical hit area in the middle of the gap (col-resize cursor; its line shows on hover, focus
 * and while dragging). Dragging it moves whole units between those two columns only
 * (`column-resize.ts`): the grid previews the widths while the pointer moves and writes the
 * ratio once when it is released, so one undo step restores the previous ratio; Escape or a
 * lost pointer lets go without writing. The handle is a focusable separator: ArrowLeft and
 * ArrowRight move it one unit. Only an editable editor draws handles, and none on a phone,
 * where the columns stack. The block grip (`atlas-block-handle`) stays beside each block: it
 * sits at a block's first line and above the handle, so the handle takes the rest of the gap.
 */
import { useNodeViewContext } from "@prosemirror-adapter/react";
import { cn } from "@elabs-ai/components-ui";
import {
  useCallback,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { DirectiveAttributes } from "../engine/schema";
import { setGridRatioAt } from "../engine/structure";
import {
  boundaryOffset,
  boundaryRange,
  ratioParts,
  ratioToWrite,
  reduceParts,
  resizeParts,
  scaleParts,
  unitsOf,
} from "../engine/column-resize";
import {
  GRID_GAP,
  gridTemplate,
  hasDivider,
} from "../../managed/figures/structure-block";

export const COLUMN_RESIZE_LABELS = {
  handle: (left: number, right: number) =>
    `Width of columns ${left} and ${right}`,
  value: (parts: readonly number[]) => parts.join(" : "),
} as const;

/** What the editor's `stopEvent` keeps away from ProseMirror: a handle's own keys and pointer. */
export const COLUMN_RESIZE_SELECTOR = "[data-atlas-column-resize]";

interface DragSession {
  boundary: number;
  startX: number;
  base: number[];
  track: number;
}

const sum = (parts: readonly number[], end = parts.length) =>
  parts.slice(0, end).reduce((total, p) => total + p, 0);

export function ColumnsDirectiveView() {
  const { node, contentRef, selected, view, getPos } = useNodeViewContext();
  const attrs = (node.attrs.attributes ?? {}) as DirectiveAttributes;
  const count = node.childCount;
  const written = ratioParts(attrs.ratio, count);
  const scaled = scaleParts(written);
  const [preview, setPreviewState] = useState<number[] | null>(null);
  const previewRef = useRef<number[] | null>(null);
  const setPreview = (next: number[] | null) => {
    previewRef.current = next;
    setPreviewState(next);
  };
  const [dragging, setDragging] = useState<number | null>(null);
  const drag = useRef<DragSession | null>(null);
  const grid = useRef<HTMLDivElement | null>(null);
  // One stable ref: the adapter moves its content element into the grid once, never per render.
  const gridRef = useCallback(
    (element: HTMLDivElement | null) => {
      grid.current = element;
      contentRef(element);
    },
    [contentRef],
  );
  const shown = preview ?? scaled;
  const editable = view.editable;

  /** Writes `parts` as the grid's ratio (one transaction), unless it is the written one. */
  const commit = (parts: readonly number[]) => {
    const next = ratioToWrite(parts);
    if (next === ratioToWrite(written)) return;
    const pos = getPos();
    if (pos === undefined) return;
    const tr = setGridRatioAt(view.state, pos, next);
    if (tr) view.dispatch(tr);
  };
  const finish = (apply: boolean) => {
    const session = drag.current;
    drag.current = null;
    const parts = previewRef.current;
    setPreview(null);
    setDragging(null);
    if (session && apply && parts) commit(parts);
  };
  const onPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
    boundary: number,
  ) => {
    if (event.button !== 0 || !grid.current) return;
    // The pointer resizes; no text selection, no block drag starts.
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // A synthetic pointer (a test) has no capture; the moves still reach the handle.
    }
    const style = getComputedStyle(grid.current);
    const gap = Number.parseFloat(style.columnGap) || 0;
    drag.current = {
      boundary,
      startX: event.clientX,
      base: scaled,
      track: grid.current.clientWidth - (count - 1) * gap,
    };
    setDragging(boundary);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = drag.current;
    if (!session) return;
    const delta = unitsOf(
      event.clientX - session.startX,
      session.track,
      sum(session.base),
    );
    setPreview(resizeParts(session.base, session.boundary, delta));
  };
  const onKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
    boundary: number,
  ) => {
    if (event.key === "Escape" && drag.current) {
      event.preventDefault();
      finish(false);
      return;
    }
    const step =
      event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (step === 0) return;
    event.preventDefault();
    event.stopPropagation();
    commit(resizeParts(scaled, boundary, step));
  };

  return (
    <div
      ref={gridRef}
      data-slot="atlas-columns"
      data-directive="columns"
      data-ratio={attrs.ratio}
      data-divider={hasDivider(attrs) ? "true" : undefined}
      data-selected={selected || undefined}
      className={cn(
        "atlas-columns relative my-4 grid gap-6 rounded-md",
        selected && "ring-2 ring-ring ring-offset-4",
      )}
      style={{
        gridTemplateColumns: gridTemplate(
          preview ? preview.join(":") : attrs.ratio,
          count,
        ),
      }}
    >
      {editable
        ? Array.from({ length: Math.max(count - 1, 0) }, (_, boundary) => {
            const before = sum(shown, boundary);
            const [least, most] = boundaryRange(shown, boundary);
            return (
              <div
                key={boundary}
                role="separator"
                tabIndex={0}
                aria-orientation="vertical"
                aria-label={COLUMN_RESIZE_LABELS.handle(
                  boundary + 1,
                  boundary + 2,
                )}
                aria-valuemin={before + least}
                aria-valuemax={before + most}
                aria-valuenow={before + shown[boundary]!}
                aria-valuetext={COLUMN_RESIZE_LABELS.value(reduceParts(shown))}
                data-atlas-column-resize=""
                data-slot="atlas-column-resize"
                data-boundary={boundary}
                data-dragging={dragging === boundary || undefined}
                contentEditable={false}
                suppressContentEditableWarning
                onPointerDown={(event) => onPointerDown(event, boundary)}
                onPointerMove={onPointerMove}
                onPointerUp={() => finish(true)}
                onPointerCancel={() => finish(false)}
                onLostPointerCapture={() => finish(false)}
                onKeyDown={(event) => onKeyDown(event, boundary)}
                className="group/resize absolute inset-y-0 z-10 w-3 -translate-x-1/2 cursor-col-resize touch-none select-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:hidden"
                style={{ left: boundaryOffset(shown, boundary, GRID_GAP) }}
              >
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-primary opacity-0 group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100 group-data-[dragging=true]/resize:opacity-100"
                />
              </div>
            );
          })
        : null}
    </div>
  );
}
