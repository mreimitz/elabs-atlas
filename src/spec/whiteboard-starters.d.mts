/** Types of whiteboard-starters.mjs: the starters a new board is created from (DG-533). */
export type WhiteboardStarterId =
  "blank" | "architecture-review" | "decision-board";
export declare const WHITEBOARD_STARTERS: Readonly<
  Record<WhiteboardStarterId, string>
>;
