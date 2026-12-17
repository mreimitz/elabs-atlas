/** Types of whiteboard-geometry.mjs: selection membership, bounds and resize geometry (DG-534). */
import type {
  Anchor,
  Point,
  Rect,
  WhiteboardBoard,
  WhiteboardLayout,
  WhiteboardObject,
} from "./whiteboard-source.mjs";

/** Smallest width or height a resize leaves, in board units. */
export declare const MIN_SIZE: 8;
/** Click distance for connectors and ink, in board units. */
export declare const HIT_TOLERANCE: 6;
/** Height of a frame's or layout's title band; a click selects a frame only there. */
export declare const TITLE_BAND: 32;

/** A resize handle: an edge or a corner, by compass direction. */
export type ResizeHandle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
/** The eight resize handles, clockwise from the top. */
export declare const HANDLES: readonly ResizeHandle[];

/** Why a unit the gesture reached is not selected. */
export type ExclusionReason = "locked" | "out-of-scope";
/** The one answer of click, marquee and Select all: unit IDs and exclusions, both in z order. */
export interface SelectionResult {
  ids: string[];
  excluded: { id: string; reason: ExclusionReason }[];
}
/** `scope`: only units whose every ID is listed may be selected; `tolerance` replaces the click distance. */
export interface SelectOptions {
  scope?: Iterable<string>;
  tolerance?: number;
  /** Where a connector's label is drawn; without it a click hits only the line. */
  labelBox?: (label: string, from: Point, to: Point) => Rect;
}
/** Marquee rule: bounds meet the rectangle, or lie inside it (edges inclusive in both). */
export type MarqueeMode = "touching" | "enclosing";

/** The geometry a scale writes into one object. */
export type GeometryPatch =
  | { box: Rect }
  /** An image's window on its picture, with the box that shows it (DG-536). */
  | { box: Rect; crop: Rect | undefined }
  /** A layout's tracks or gap: its cells follow (DG-538). */
  | {
      columns?: number[];
      rows?: number[];
      gap?: number;
      from?: never;
      to?: never;
    }
  /** A layout that gives cell boxes: its box and every cell, relative to the new layout box. */
  | { box: Rect; cells: { id: string; box: Rect; members: string[] }[] }
  | { at: Point; points: number[][] }
  | { from?: { point: Point }; to?: { point: Point } };

/** The point of `box` an anchor names. */
export declare function anchorPoint(box: Rect, anchor: Anchor): Point;
/** Both ends of a connector (object or ID) from the current boxes; null when one cannot resolve. */
export declare function connectorEnds(
  board: WhiteboardBoard,
  connector: WhiteboardObject | string,
): { from: Point; to: Point } | null;
/** The object `id` of a board, or null. */
export declare function objectOf(
  board: WhiteboardBoard,
  id: string,
): WhiteboardObject | null;
/** The layout a cell ID belongs to, or null (DG-538). */
export declare function layoutOfCell(
  board: WhiteboardBoard,
  id: string,
): WhiteboardLayout | null;
/** The patches that put an object into a cell's box, fitted to its content space (DG-538). */
export declare function fitIntoCell(
  board: WhiteboardBoard,
  id: string,
  box: Rect,
): Map<string, GeometryPatch>;
/** The patches of a layout's content after its box, tracks, gap or cells changed (DG-538). */
export declare function reflowPatches(
  board: WhiteboardBoard,
  next: Pick<WhiteboardLayout, "id" | "layout" | "box" | "cells"> &
    Partial<WhiteboardLayout>,
): Map<string, GeometryPatch>;
/** The selection unit an object belongs to: its outermost group, or the object itself. */
export declare function unitOf(
  board: WhiteboardBoard,
  id: string,
): string | null;
/** The bounds of one object, unit or layout cell; null when it has no drawable geometry. */
export declare function unitBounds(
  board: WhiteboardBoard,
  unitId: string,
): Rect | null;
/** The union of the bounds of the given objects; null when none has geometry. */
export declare function boundsOf(
  board: WhiteboardBoard,
  ids: Iterable<string>,
): Rect | null;
/** The topmost object at `point`, itself and not its unit; null on empty canvas. */
export declare function topmostAt(
  board: WhiteboardBoard,
  point: Point,
  opts?: SelectOptions,
): string | null;
/** The unit a click at `point` selects: the topmost object hit, as its unit. */
export declare function selectAt(
  board: WhiteboardBoard,
  point: Point,
  opts?: SelectOptions,
): SelectionResult;
/** The units a marquee selects; a frame or layout only when enclosed, in both modes. */
export declare function selectRect(
  board: WhiteboardBoard,
  rect: Rect,
  mode: MarqueeMode,
  opts?: SelectOptions,
): SelectionResult;
/** Every unit of the board (Select all). */
export declare function selectAll(
  board: WhiteboardBoard,
  opts?: SelectOptions,
): SelectionResult;
/** The units named objects select (each as its unit, as a click would); unknown IDs left out. */
export declare function selectIds(
  board: WhiteboardBoard,
  ids: Iterable<string>,
  opts?: SelectOptions,
): SelectionResult;
/** The object IDs a move writes, in z order (groups to members; frames and layouts plus members). */
export declare function expandForMove(
  board: WhiteboardBoard,
  ids: Iterable<string>,
): string[];
/** Whether a resize of this object keeps its aspect ratio unless the user inverts it. */
export declare function defaultAspectLocked(
  object: WhiteboardObject | null | undefined,
): boolean;
/** The box a drag of `handle` by `delta` makes of `start`; `min` defaults to `MIN_SIZE`; a flat box ignores `aspect`. */
export declare function resizeBox(
  start: Rect,
  handle: ResizeHandle,
  delta: Point,
  opts?: { aspect?: boolean; min?: number },
): Rect;
/** The geometry patches that scale `ids` from the box `from` to `to`; layouts also scale cells and cell members. */
export declare function scaleObjects(
  board: WhiteboardBoard,
  ids: Iterable<string>,
  from: Rect,
  to: Rect,
): Map<string, GeometryPatch>;
/** A new board with each patch merged into its object; the input board is unchanged. */
export declare function withPatches(
  board: WhiteboardBoard,
  patches: ReadonlyMap<string, GeometryPatch>,
): WhiteboardBoard;
