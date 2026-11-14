/**
 * DG-159: moving a block without dragging it. The block is the one the selection sits in at
 * the level where blocks are siblings: a top-level block of the document, or a block directly
 * inside a container directive (a column of a grid, an internal block); a selected block (a
 * node selection) is the block itself. Moving swaps it with its previous or next sibling; at
 * the edge nothing happens. One transaction, so one undo.
 */
import {
  Fragment,
  type Node as ProseNode,
  type ResolvedPos,
} from "@milkdown/kit/prose/model";
import {
  NodeSelection,
  Selection,
  type EditorState,
  type Transaction,
} from "@milkdown/kit/prose/state";
import { renewChartIds } from "./chart-ids";
import { CONTAINER } from "./schema";

/** A node selection, by shape: the test runner may load two copies of prosemirror-state. */
function isNodeSelection(selection: Selection): selection is NodeSelection {
  return (
    (selection as NodeSelection).node instanceof Object && "node" in selection
  );
}

/** The depth of the movable block the position sits in: 1 at the top level. */
export function movableDepth($pos: ResolvedPos): number {
  let depth = 1;
  for (let d = 1; d < $pos.depth; d++)
    if ($pos.node(d).type.name === CONTAINER) depth = d + 1;
  return depth;
}

export interface BlockPlace {
  node: ProseNode;
  pos: number;
  parent: ProseNode;
  index: number;
}

/** The movable block around the selection, or null when the selection sits in none. */
export function blockAt(state: EditorState): BlockPlace | null {
  const { selection } = state;
  const { $from } = selection;
  if (isNodeSelection(selection))
    return {
      node: selection.node,
      pos: $from.pos,
      parent: $from.parent,
      index: $from.index(),
    };
  const depth = movableDepth($from);
  if ($from.depth < depth) return null;
  return {
    node: $from.node(depth),
    pos: $from.before(depth),
    parent: $from.node(depth - 1),
    index: $from.index(depth - 1),
  };
}

/** The transaction that moves the selection's block by `direction` (-1 up, 1 down), or null. */
export function moveBlock(
  state: EditorState,
  direction: -1 | 1,
): Transaction | null {
  const block = blockAt(state);
  if (!block) return null;
  const { node, pos, parent, index } = block;
  const target = index + direction;
  if (target < 0 || target >= parent.childCount) return null;
  const sibling = parent.child(target);
  const siblingPos =
    direction === -1 ? pos - sibling.nodeSize : pos + node.nodeSize;
  const from = Math.min(pos, siblingPos);
  const to = Math.max(pos + node.nodeSize, siblingPos + sibling.nodeSize);
  const swapped = direction === -1 ? [node, sibling] : [sibling, node];
  const tr = state.tr.replaceWith(from, to, Fragment.fromArray(swapped));
  // The selection follows the moved block, at the same offset inside it.
  const offset = state.selection.from - pos;
  const movedPos = direction === -1 ? from : from + sibling.nodeSize;
  tr.setSelection(
    isNodeSelection(state.selection)
      ? NodeSelection.create(tr.doc, movedPos)
      : Selection.near(
          tr.doc.resolve(Math.min(movedPos + offset, tr.doc.content.size)),
        ),
  );
  return tr.scrollIntoView();
}

/** Whether the selection's block can move by `direction`. */
export function canMoveBlock(state: EditorState, direction: -1 | 1): boolean {
  const block = blockAt(state);
  if (!block) return false;
  const target = block.index + direction;
  return target >= 0 && target < block.parent.childCount;
}

/**
 * DG-193: the transaction that puts a copy of the selection's block right after it (heading ids
 * left out of the copy), or null. The selection moves into the copy as it sat in the original:
 * a selected block selects the copy, a caret lands at the same place in it. One transaction,
 * so one undo.
 */
export function duplicateBlock(state: EditorState): Transaction | null {
  const block = blockAt(state);
  if (!block) return null;
  const { node, pos } = block;
  const at = pos + node.nodeSize;
  const tr = state.tr.insert(at, node);
  // The grammar wants every heading id once (`duplicate-id`): the copy's headings lose theirs,
  // and the next save gives them new ones.
  tr.doc.nodesBetween(at, at + node.nodeSize, (child, childPos) => {
    if (child.type.name === "heading" && child.attrs.atlasId != null)
      tr.setNodeMarkup(childPos, undefined, { ...child.attrs, atlasId: null });
  });
  // DG-268: and each chart id once too: the copy's charts get their own.
  renewChartIds(tr, at, at + node.nodeSize);
  const offset = state.selection.from - pos;
  tr.setSelection(
    isNodeSelection(state.selection)
      ? NodeSelection.create(tr.doc, at)
      : Selection.near(
          tr.doc.resolve(Math.min(at + offset, tr.doc.content.size)),
        ),
  );
  return tr.scrollIntoView();
}

/** DG-193: the transaction that removes the selection's block, or null. One undo. */
export function deleteBlock(state: EditorState): Transaction | null {
  const block = blockAt(state);
  if (!block) return null;
  return state.tr
    .setSelection(NodeSelection.create(state.doc, block.pos))
    .deleteSelection()
    .scrollIntoView();
}

/** DG-193: the movable block at `pos` (its start), as the handle names it, or null. */
export function blockAtPos(state: EditorState, pos: number): BlockPlace | null {
  const node = state.doc.nodeAt(pos);
  if (!node || node.isInline) return null;
  const $pos = state.doc.resolve(pos);
  return { node, pos, parent: $pos.parent, index: $pos.index() };
}

/** DG-193: the state with the block at `pos` selected (the handle's menu acts on it). */
export function selectBlockAt(
  state: EditorState,
  pos: number,
): Transaction | null {
  if (!blockAtPos(state, pos)) return null;
  return state.tr.setSelection(NodeSelection.create(state.doc, pos));
}

/**
 * DG-193: the heading id a block can be linked by: its own (a heading), else its first
 * heading's that has one; null when it has none.
 */
export function blockAnchorId(node: ProseNode): string | null {
  if (node.type.name === "heading")
    return typeof node.attrs.atlasId === "string" ? node.attrs.atlasId : null;
  let found: string | null = null;
  node.descendants((child) => {
    if (found !== null) return false;
    if (child.type.name === "heading") {
      if (typeof child.attrs.atlasId === "string") found = child.attrs.atlasId;
      return false;
    }
    return true;
  });
  return found;
}
