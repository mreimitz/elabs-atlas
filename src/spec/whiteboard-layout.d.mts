/** Types of whiteboard-layout.mjs: where the cells of a whiteboard layout are (DG-538). */
import type { LayoutKind, Point, Rect } from "./whiteboard-source.mjs";

/** What the calculation reads of a layout; a normalized layout object fits. */
export interface LayoutGeometry {
  layout: LayoutKind;
  box: Rect;
  columns?: number[];
  rows?: number[];
  gap?: number;
  cells: readonly LayoutCellGeometry[];
}
export interface LayoutCellGeometry {
  id: string;
  box?: Rect;
  column?: number;
  row?: number;
  columnSpan?: number;
  rowSpan?: number;
}
export interface CellPlace {
  column: number;
  row: number;
  columnSpan?: number;
  rowSpan?: number;
}
export interface Track {
  start: number;
  end: number;
}
export type TrackAxis = "columns" | "rows";
type Tracked = Omit<LayoutGeometry, "cells">;

export declare const LAYOUT_PRESETS: readonly LayoutKind[];
export declare const LAYOUT_SIZE: Readonly<{ w: 720; h: 480 }>;
export declare const LAYOUT_GAP: 16;
export declare const MIN_TRACK: 48;
export declare const CELL_INSET: 8;
export declare const LAYOUT_TITLE_BAND: 32;

/** Whether a layout gives its geometry by tracks rather than by cell boxes. */
export declare function hasTracks(layout: {
  columns?: unknown;
  rows?: unknown;
}): boolean;
/** The tracks relative to the layout's box; null for a layout that gives cell boxes. */
export declare function layoutTracks(
  layout: Tracked,
): Record<TrackAxis, Track[]> | null;
/** The smallest size that leaves every track at least `min` units (`MIN_TRACK`). */
export declare function smallestLayout(
  layout: Pick<Required<Tracked>, "columns" | "rows"> & Tracked,
  min?: number,
): { w: number; h: number };
/** Every cell's box relative to the layout's box. */
export declare function relativeCellBoxes(layout: LayoutGeometry): Rect[];
/** Every cell's box on the board. */
export declare function layoutCells(
  layout: LayoutGeometry,
): { id: string; box: Rect }[];
/** One cell's box on the board, or null. */
export declare function cellBounds(
  layout: LayoutGeometry,
  id: string,
): Rect | null;
/** The cell at a point of the board, or null. */
export declare function cellAt(
  layout: LayoutGeometry,
  point: Point,
): string | null;
/** The space content placed in a cell takes. */
export declare function cellContentBox(box: Rect): Rect;
/** The largest box of `size`'s proportions inside `room`, in its middle. */
export declare function fitInside(
  size: { w: number; h: number },
  room: Rect,
): Rect;
/** The tracks, gap and cells of a preset; null for an unknown one. */
export declare function presetLayout(
  preset: string,
  size?: { w: number; h: number },
  gap?: number,
): {
  columns: number[];
  rows: number[];
  gap: number;
  cells: CellPlace[];
} | null;
/** The track sizes as drawn; null for a layout that gives cell boxes. */
export declare function drawnTrackSizes(
  layout: Tracked,
): Record<TrackAxis, number[]> | null;
/** The track sizes after the line behind track `index` moved by `delta`; null for no such line. */
export declare function moveTrackLine(
  layout: Tracked,
  axis: TrackAxis,
  index: number,
  delta: number,
): number[] | null;
