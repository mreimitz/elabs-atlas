/** Types of whiteboard-export.mjs: what a whiteboard export draws (DG-542). */
import type { Rect, WhiteboardBoard } from "./whiteboard-source.mjs";

/** One page of a PDF export: a frame or a step of the board. */
export interface WhiteboardExportPage {
  type: "frame" | "step";
  id: string;
}

export declare const WHITEBOARD_EXPORT_MAX_PAGES: 30;
export declare const WHITEBOARD_EXPORT_LONG_SIDE: 8192;
export declare const WHITEBOARD_EXPORT_SCALES: readonly [1, 2, 3];
export declare const WHITEBOARD_EXPORT_THEMES: readonly ["light", "dark"];

/** The token naming `page` on `board` (`f<n>`, `s<n>`), or null. */
export declare function exportPageToken(
  board: WhiteboardBoard,
  page: WhiteboardExportPage,
): string | null;
/** The frame or step `token` names on `board`, or null. */
export declare function exportPageOfToken(
  board: WhiteboardBoard,
  token: string,
): WhiteboardExportPage | null;
/** `box` with two decimals, at least one unit wide and high. */
export declare function exportBox(box: Rect): Rect;
/** Where a page's frame or step is on `board`, or null. */
export declare function exportPageBox(
  board: WhiteboardBoard,
  page: WhiteboardExportPage,
): Rect | null;
/** The pixel size of a PNG of `box` at `scale`, the long side at most 8,192. */
export declare function exportPngSize(
  box: Rect,
  scale: number,
): { width: number; height: number };
/** What an export of a board with a placed item says (DG-593). */
export declare const WHITEBOARD_PLACED_NOTE: string;
/** Whether `board` holds a placed document or a picture. */
export declare function holdsPlacedItem(
  board: WhiteboardBoard | null | undefined,
): boolean;
