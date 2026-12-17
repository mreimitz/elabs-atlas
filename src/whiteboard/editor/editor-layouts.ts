/**
 * DG-538: what the editor calculates about layouts: the cell a drag would fill, the cell an arrow
 * key goes to, the lines between tracks, and what a drag of one of those lines shows. Everything
 * here is pure; the cells themselves come from `whiteboard-layout.mjs`, as they do everywhere.
 */
import {
  expandForMove,
  objectOf,
  reflowPatches,
  type GeometryPatch,
  type ResizeHandle,
} from "../../spec/whiteboard-geometry.mjs";
import {
  drawnTrackSizes,
  hasTracks,
  layoutCells,
  layoutTracks,
  cellAt,
  moveTrackLine,
  presetLayout,
  smallestLayout,
  type LayoutGeometry,
  type TrackAxis,
} from "../../spec/whiteboard-layout.mjs";
import { NOT_CELL_CONTENT } from "../../spec/whiteboard-layout-edit.mjs";
import type {
  LayoutKind,
  Point,
  Rect,
  WhiteboardBoard,
} from "../../spec/whiteboard-source.mjs";
import type { LayoutObject } from "./editor-tools";

export type { TrackAxis } from "../../spec/whiteboard-layout.mjs";

/** A cell of a layout, by both IDs. */
export interface CellRef {
  readonly layout: string;
  readonly cell: string;
}

/** The line between two tracks: `index` is the track before it. Coordinates are board units. */
export interface TrackLine {
  readonly axis: TrackAxis;
  readonly index: number;
  /** Where the line is along its axis (an x for columns, a y for rows). */
  readonly at: number;
  /** The stretch of it that no cell crosses, where its bar is drawn. */
  readonly from: number;
  readonly to: number;
}

/** The layout when `selection` is exactly one layout, else null. */
export function soleLayout(
  board: WhiteboardBoard | null,
  selection: readonly string[],
): LayoutObject | null {
  if (!board || selection.length !== 1) return null;
  const object = objectOf(board, selection[0]!);
  return object?.type === "layout" ? object : null;
}

/**
 * The longest stretch of `from`..`to` that no spanning cell crosses: a bar drawn there never lies
 * on a cell's content. Null when cells cross all of it: the size of the track alone shows nowhere,
 * and the bars beside it set what does.
 */
function clearStretch(
  from: number,
  to: number,
  crossed: readonly { start: number; end: number }[],
): { from: number; to: number } | null {
  let best = { from, to: from };
  let at = from;
  for (const { start, end } of [
    ...[...crossed].sort((a, b) => a.start - b.start),
    { start: to, end: to },
  ]) {
    if (start - at > best.to - best.from) best = { from: at, to: start };
    at = Math.max(at, end);
  }
  return best.to > best.from ? best : null;
}

/** The lines between a layout's tracks, each in the middle of its gap. */
export function trackLines(layout: LayoutObject): TrackLine[] {
  const tracks = layoutTracks(layout);
  if (!tracks) return [];
  const { box } = layout;
  const cells = layoutCells(layout);
  const lines: TrackLine[] = [];
  for (const axis of ["columns", "rows"] as const) {
    const along = axis === "columns" ? box.x : box.y;
    const across = tracks[axis === "columns" ? "rows" : "columns"];
    const origin = axis === "columns" ? box.y : box.x;
    const first = across[0];
    const last = across[across.length - 1];
    if (!first || !last) continue;
    tracks[axis].slice(0, -1).forEach((track, index) => {
      const at = along + (track.end + tracks[axis][index + 1]!.start) / 2;
      const crossed = cells.flatMap(({ box: cell }) =>
        axis === "columns"
          ? cell.x < at && cell.x + cell.w > at
            ? [{ start: cell.y, end: cell.y + cell.h }]
            : []
          : cell.y < at && cell.y + cell.h > at
            ? [{ start: cell.x, end: cell.x + cell.w }]
            : [],
      );
      const stretch = clearStretch(
        origin + first.start,
        origin + last.end,
        crossed,
      );
      if (stretch) lines.push({ axis, index, at, ...stretch });
    });
  }
  return lines;
}

/** What dragging a line by `delta` gives: the sizes of the axis, and the patches that show it. */
export function trackDrag(
  board: WhiteboardBoard,
  layout: LayoutObject,
  axis: TrackAxis,
  index: number,
  delta: number,
): { sizes: number[]; patches: Map<string, GeometryPatch> } | null {
  const sizes = moveTrackLine(layout, axis, index, delta);
  if (!sizes) return null;
  const set = axis === "columns" ? { columns: sizes } : { rows: sizes };
  const patches = new Map<string, GeometryPatch>(
    reflowPatches(board, { ...layout, ...set }),
  );
  patches.set(layout.id, set);
  return { sizes, patches };
}

/** The sizes the two tracks beside a line are drawn with, whole units. */
export function sizesAt(
  layout: LayoutObject,
  axis: TrackAxis,
  index: number,
): readonly [number, number] | null {
  const sizes = drawnTrackSizes(layout)?.[axis];
  if (!sizes || index + 1 >= sizes.length) return null;
  return [Math.round(sizes[index]!), Math.round(sizes[index + 1]!)];
}

export type CellDirection = "left" | "right" | "up" | "down";

/**
 * The cell an arrow key reaches from `cell`: the nearest one that lies wholly on that side, with
 * cells in the same row or column first. Null at the layout's edge.
 */
export function cellBeside(
  layout: LayoutObject,
  cell: string,
  direction: CellDirection,
): string | null {
  const cells = layoutCells(layout);
  const from = cells.find(({ id }) => id === cell)?.box;
  if (!from) return null;
  const horizontal = direction === "left" || direction === "right";
  const ahead = direction === "right" || direction === "down" ? 1 : -1;
  const span = (box: Rect, along: boolean) =>
    along === horizontal
      ? { start: box.x, end: box.x + box.w }
      : { start: box.y, end: box.y + box.h };
  const here = { along: span(from, true), across: span(from, false) };
  let best: { id: string; score: number } | null = null;
  for (const { id, box } of cells) {
    if (id === cell) continue;
    const along = span(box, true);
    const across = span(box, false);
    const distance =
      ahead > 0 ? along.start - here.along.end : here.along.start - along.end;
    if (distance < -0.01) continue;
    const overlap =
      Math.min(across.end, here.across.end) -
      Math.max(across.start, here.across.start);
    const sideways = Math.abs(
      (across.start + across.end - here.across.start - here.across.end) / 2,
    );
    // A cell beside this one always wins over one that is only further along and off to the side.
    const score = (overlap > 0 ? 0 : 1e9) + distance * 1e4 + sideways;
    if (!best || score < best.score) best = { id, score };
  }
  return best?.id ?? null;
}

/**
 * The cell the one dragged object would fill at `point`: the topmost unlocked layout there. `full`
 * is true when something else is in it. Null for several objects and for what no cell holds.
 */
export function cellTarget(
  board: WhiteboardBoard,
  ids: readonly string[],
  point: Point,
): (CellRef & { box: Rect; full: boolean }) | null {
  const id = ids[0];
  if (ids.length > 1) return null;
  const object = id === undefined ? null : objectOf(board, id);
  if (id !== undefined && !object) return null;
  if (object && NOT_CELL_CONTENT.has(object.type)) return null;
  // A group that holds a layout never goes into that layout.
  const carried = new Set(expandForMove(board, ids));
  for (let i = board.objects.length - 1; i >= 0; i--) {
    const layout = board.objects[i]!;
    if (layout.type !== "layout" || layout.locked || carried.has(layout.id))
      continue;
    const cell = cellAt(layout, point);
    if (!cell) continue;
    const box = layoutCells(layout).find((c) => c.id === cell)!.box;
    return {
      layout: layout.id,
      cell,
      box,
      full: membersOf(layout, cell).some((member) => member !== id),
    };
  }
  return null;
}

/** The content of a cell. */
export function membersOf(layout: LayoutObject, cell: string): string[] {
  return layout.cells.find(({ id }) => id === cell)?.members ?? [];
}

/** The cell that holds object `id`, or null. */
export function cellHolding(
  board: WhiteboardBoard,
  id: string,
): CellRef | null {
  for (const object of board.objects)
    if (object.type === "layout")
      for (const cell of object.cells)
        if (cell.members.includes(id))
          return { layout: object.id, cell: cell.id };
  return null;
}

/** A box drawn for a new layout, as large as its preset needs. */
export function presetBox(preset: LayoutKind, box: Rect): Rect {
  const made = presetLayout(preset, box);
  if (!made) return box;
  return clampLayoutBox({ ...made, layout: preset, box }, box, "se");
}

/** A resize that would make a track smaller than 48 units stops there; the other edge stays. */
export function clampLayoutBox(
  layout: Omit<LayoutGeometry, "cells">,
  box: Rect,
  handle: ResizeHandle,
): Rect {
  if (!hasTracks(layout)) return box;
  const least = smallestLayout(
    layout as Required<Omit<LayoutGeometry, "cells">>,
  );
  const w = Math.max(box.w, least.w);
  const h = Math.max(box.h, least.h);
  return {
    x: handle.includes("w") ? box.x + box.w - w : box.x,
    y: handle.includes("n") ? box.y + box.h - h : box.y,
    w,
    h,
  };
}
