/** Types of whiteboard-stickies.mjs: text as sticky notes, shared by the editor and MCP (DG-536). */
import type { EditResult } from "./whiteboard-edit.mjs";
import type { Point, Rect } from "./whiteboard-source.mjs";

export type StickySplit = "lines" | "cells";

export interface StickyNoteText {
  readonly text: string;
  /** Its place in the grid, from 0. */
  readonly column: number;
  readonly row: number;
}

export declare const WHITEBOARD_STICKIES_MAX: 100;
export declare const WHITEBOARD_STICKY_COLUMNS: 5;
export declare const WHITEBOARD_STICKY_SIZE: {
  readonly w: 160;
  readonly h: 160;
};
export declare const WHITEBOARD_STICKY_GAP: 16;
export declare const WHITEBOARD_STICKY_SPLITS: readonly StickySplit[];

export declare function stickySplitOf(text: string): StickySplit;
export declare function splitStickies(
  text: string,
  options?: { split?: StickySplit; columns?: number },
):
  | {
      readonly ok: true;
      readonly notes: readonly StickyNoteText[];
      readonly columns: number;
    }
  | Extract<EditResult, { ok: false }>;
export declare function stickyBoxes(
  notes: readonly StickyNoteText[],
  at: Point,
): Rect[];
export declare function stickiesSpan(
  notes: readonly StickyNoteText[],
  columns: number,
): { w: number; h: number };
export declare function stickyObjects(
  notes: readonly StickyNoteText[],
  at: Point,
): { type: "sticky"; box: Rect; text: string }[];
