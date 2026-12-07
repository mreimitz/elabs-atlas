import type { Anchor, Rect } from "./whiteboard-source.mjs";

export interface ArrangeItem {
  id: string;
  box: Rect;
  locked?: boolean;
}

export interface ArrangeResult {
  boxes: Map<string, Rect>;
  lockedIds: string[];
}

export declare const WHITEBOARD_TIDY_GAP: 16;
export declare const WHITEBOARD_CONNECTED_GAP: 48;

export declare function alignWhiteboardBoxes(
  items: readonly ArrangeItem[],
  alignment: "left" | "centre" | "right" | "top" | "middle" | "bottom",
): ArrangeResult;

export declare function distributeWhiteboardBoxes(
  items: readonly ArrangeItem[],
  direction: "horizontal" | "vertical",
): ArrangeResult;

export declare function tidyWhiteboardBoxes(
  items: readonly ArrangeItem[],
  layout: "row" | "column" | "grid",
  options?: { gap?: number; columns?: number },
): ArrangeResult;

export declare function layoutConnectedItem(
  source: Pick<ArrangeItem, "id" | "box">,
  newId: string,
  direction: "left" | "right" | "up" | "down",
): {
  box: Rect;
  from: { object: string; anchor: Anchor };
  to: { object: string; anchor: Anchor };
};
