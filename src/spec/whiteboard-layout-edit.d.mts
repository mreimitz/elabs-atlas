/** Types of whiteboard-layout-edit.mjs: the edit commands of whiteboard layouts (DG-538). */
import type { EditOptions, EditResult, NewObject } from "./whiteboard-edit.mjs";
import type { LayoutKind, ObjectType, Rect } from "./whiteboard-source.mjs";

export declare const CELL_FULL: "This cell already has content.";
export declare const NOT_CELL_CONTENT: ReadonlySet<ObjectType>;

/** A cell by its place, counted from 1; a span is 1 when left out. */
export interface CellPlace {
  id?: string;
  column: number;
  row: number;
  columnSpan?: number;
  rowSpan?: number;
}

export declare function addLayout(
  text: string,
  args: {
    preset?: LayoutKind;
    /** Without `w` and `h`, the default size. */
    box: { x: number; y: number; w?: number; h?: number };
    id?: string;
    title?: string;
    columns?: readonly number[];
    rows?: readonly number[];
    gap?: number;
    cells?: readonly CellPlace[];
  },
  options?: EditOptions & { frame?: string },
): EditResult<{ cells?: string[] }>;

export declare function changeLayout(
  text: string,
  id: string,
  set: {
    preset?: LayoutKind;
    box?: Partial<Rect>;
    title?: string;
    columns?: readonly number[];
    rows?: readonly number[];
    gap?: number;
    cells?: readonly CellPlace[];
  },
  options?: EditOptions,
): EditResult<{ cells?: string[] }>;

export declare function fillCell(
  text: string,
  layoutId: string,
  cellId: string,
  content: string | NewObject,
  options?: EditOptions,
): EditResult;

export declare function emptyCells(
  text: string,
  ids: readonly string[],
  options?: EditOptions & { dx?: number; dy?: number; frame?: string },
): EditResult;

export declare function removeLayout(
  text: string,
  id: string,
  options?: EditOptions,
): EditResult<{ kept?: string[] }>;
