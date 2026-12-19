import type { TreeDrawing, TreeDrawnNode } from "./chart-tree-model.mjs";

export declare const TREE_CARD: Readonly<{
  width: number;
  height: number;
  least: number;
  lined: number;
}>;
/** How many card steps the open tree reaches across, and how many levels below the top. */
export declare function treeSpan(root: TreeDrawnNode): {
  across: number;
  levels: number;
};
/** The card width that fits the whole open tree into `width` pixels, within the card's bounds. */
export declare function treeCardWidth(
  drawing: TreeDrawing,
  width: number,
): number;
