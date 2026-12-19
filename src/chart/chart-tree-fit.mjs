/**
 * DG-565: how wide a driver tree's cards are drawn, so the whole open tree fits the sheet. The
 * browser's alone (chart-tree-view.tsx): it lays the tree out as the chart library's `TreeChart`
 * does, which the server, drawing nothing, never needs.
 *
 * Exports
 * - `TREE_CARD`: the card's size in pixels.
 * - `treeSpan(root)`: how many card steps the open tree reaches across and how many levels deep
 *   it goes.
 * - `treeCardWidth(drawing, width)`: the card width that fits the whole open tree into `width`
 *   pixels, never wider than `TREE_CARD.width` and never narrower than `TREE_CARD.least`. A tree
 *   that does not fit at the least width scrolls in its box.
 */
import { hierarchy, tree as tidyTree } from "d3-hierarchy";

/** The card of one item, in pixels: wide enough for a name, a value and a small line. */
export const TREE_CARD = Object.freeze({
  width: 176,
  height: 92,
  /** The narrowest card: a name, a value and a change still fit. */
  least: 112,
  /** Below this width the card leaves its small line out; above it the line takes what is left. */
  lined: 136,
});
/**
 * The chart library's spacing between cards (`TreeChart` with `renderNode`): a gap across, a
 * gap between levels, cousins a quarter step further apart than siblings, a margin on each side,
 * and, grown to the right, room for the open-close toggle past the last level.
 */
const GAP = Object.freeze({
  across: 24,
  levels: 72,
  cousins: 1.25,
  margin: 16,
  toggle: 16,
});

/** How many card steps the open tree reaches across, and how many levels below the top. */
export function treeSpan(root) {
  const laid = tidyTree()
    .nodeSize([1, 1])
    .separation((a, b) => (a.parent === b.parent ? 1 : GAP.cousins))(
    hierarchy(root),
  );
  let low = 0;
  let high = 0;
  let levels = 0;
  laid.each((node) => {
    low = Math.min(low, node.x);
    high = Math.max(high, node.x);
    levels = Math.max(levels, node.depth);
  });
  return { across: high - low, levels };
}

export function treeCardWidth(drawing, width) {
  if (!drawing.root || !(width > 0)) return TREE_CARD.width;
  const { across, levels } = treeSpan(drawing.root);
  // Down: cards side by side across the width. Right: one card per level.
  const room = width - 2 * GAP.margin;
  const fit =
    drawing.direction === "tb"
      ? (room - GAP.across * across) / (across + 1)
      : (room - GAP.toggle - GAP.levels * levels) / (levels + 1);
  return Math.floor(Math.max(TREE_CARD.least, Math.min(TREE_CARD.width, fit)));
}
