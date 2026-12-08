/** Types of whiteboard-ink-edit.mjs: the ink commands the editor and MCP share (DG-535). */
import type { EditOptions, EditResult, NewObject } from "./whiteboard-edit.mjs";
import type {
  Brush,
  ColorRole,
  Rect,
  WhiteboardBoard,
  WhiteboardObject,
} from "./whiteboard-source.mjs";

export type InkSample = readonly number[];
export type InkObject = Extract<WhiteboardObject, { type: "ink" }>;

export interface InkStyle {
  brush: Brush;
  width: number;
  color: ColorRole;
}

export declare const WHITEBOARD_STROKE_LIMIT: 300;
export declare const INK_WIDTHS: readonly [1, 3, 6, 12];

export declare function strokeCount(board: {
  objects: readonly { type: string }[];
}): number;
export declare function inkObject(
  samples: readonly InkSample[],
  style: InkStyle,
): (NewObject & Omit<InkObject, "id" | "locked">) | null;
export declare function assistObject(
  ink: Pick<InkObject, "at" | "points" | "brush" | "color">,
): NewObject | null;
export declare function addStroke(
  text: string,
  samples: readonly InkSample[],
  style: InkStyle,
  options?: EditOptions & { assist?: boolean },
): EditResult<{ fitted: boolean; raw?: EditResult; shape?: NewObject }>;
export declare function tooManyInkPoints(
  count: number,
): Extract<EditResult, { ok: false }> | null;
export declare function convertStrokes(
  text: string,
  ids: readonly string[],
  options?: EditOptions,
): EditResult;
export declare function erasableStrokes(board: WhiteboardBoard): InkObject[];
export declare function strokesInRect(
  board: WhiteboardBoard,
  rect: Rect,
  mode?: "touching" | "enclosing",
): string[];
export declare function eraseStrokes(
  text: string,
  ids: readonly string[],
  options?: EditOptions,
): EditResult;
