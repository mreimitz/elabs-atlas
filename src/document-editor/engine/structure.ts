/**
 * DG-159: the structure blocks as transactions on the editor state: a page break
 * (`::pagebreak`) and a column grid (`:::columns{ratio divider}` of `:::column` regions). A new block
 * lands after the block the selection sits in, never inside a paragraph; a grid's ratio,
 * column count and removal act on the grid around the selection. Every function returns the
 * transaction to dispatch, or null when it does not apply.
 */
import type {
  Node as ProseNode,
  NodeType,
  ResolvedPos,
} from "@milkdown/kit/prose/model";
import { Fragment } from "@milkdown/kit/prose/model";
import {
  NodeSelection,
  Selection,
  type EditorState,
  type Transaction,
} from "@milkdown/kit/prose/state";
import { blockAt } from "./block-moves";
import { CONTAINER, LEAF, type DirectiveAttributes } from "./schema";

/** A node selection, by shape: the test runner may load two copies of prosemirror-state. */
function isNodeSelection(selection: Selection): selection is NodeSelection {
  return (
    (selection as NodeSelection).node instanceof Object && "node" in selection
  );
}

export const PAGEBREAK = "pagebreak";
export const COLUMNS = "columns";
export const COLUMN = "column";

/** 2-4 whole numbers from 1 to 12 joined by colons (the grammar's `ratio`). */
export const RATIO = /^(?:[1-9]|1[0-2])(?::(?:[1-9]|1[0-2])){1,3}$/;

function types(state: EditorState): { leaf: NodeType; container: NodeType } {
  const leaf = state.schema.nodes[LEAF];
  const container = state.schema.nodes[CONTAINER];
  if (!leaf || !container)
    throw new Error("The Atlas directive nodes are not in the schema.");
  return { leaf, container };
}

/** Where a new block goes: after the selection's block, or at the end of an empty document. */
function insertionPoint(state: EditorState): number {
  const block = blockAt(state);
  return block ? block.pos + block.node.nodeSize : state.doc.content.size;
}

/** Inserts `node` after the selection's block; the selection moves after it. */
export function insertBlockAfter(
  state: EditorState,
  node: ProseNode,
  select: "node" | "inside" | "after" = "after",
): Transaction {
  const at = insertionPoint(state);
  const tr = state.tr.insert(at, node);
  if (select === "node") tr.setSelection(NodeSelection.create(tr.doc, at));
  else if (select === "inside")
    tr.setSelection(Selection.near(tr.doc.resolve(at + 1), 1));
  else tr.setSelection(Selection.near(tr.doc.resolve(at + node.nodeSize), 1));
  return tr.scrollIntoView();
}

export function insertPageBreak(state: EditorState): Transaction {
  const { leaf } = types(state);
  const node = leaf.create({ name: PAGEBREAK, attributes: {} });
  return insertBlockAfter(state, node, "after");
}

/** DG-178: places the design piece `design/<slug>` after the selection's block, selected. */
export function insertDecoration(
  state: EditorState,
  slug: string,
): Transaction {
  const { leaf } = types(state);
  const node = leaf.create({
    name: "decoration",
    attributes: { ref: `design/${slug}` },
  });
  return insertBlockAfter(state, node, "node");
}

/** An empty column: one paragraph to type into. */
function emptyColumn(state: EditorState): ProseNode {
  const { container } = types(state);
  const paragraph = state.schema.nodes.paragraph!.create();
  return container.create({ name: COLUMN, attributes: {} }, paragraph);
}

export function insertColumns(
  state: EditorState,
  count: 2 | 3 | 4,
  ratio?: string,
): Transaction | null {
  if (
    ratio !== undefined &&
    (!RATIO.test(ratio) || ratio.split(":").length !== count)
  )
    return null;
  const { container } = types(state);
  const attributes: DirectiveAttributes = ratio ? { ratio } : {};
  const columns = Array.from({ length: count }, () => emptyColumn(state));
  const grid = container.create(
    { name: COLUMNS, attributes },
    Fragment.fromArray(columns),
  );
  // `inside`: the caret lands in the first column's paragraph.
  return insertBlockAfter(state, grid, "inside");
}

export interface GridPlace {
  node: ProseNode;
  pos: number;
  depth: number;
  /** The column the selection sits in, with its index; null when the selection is on the grid. */
  column: { node: ProseNode; pos: number; index: number } | null;
}

/** The column grid around the position, or null. */
export function gridAround($pos: ResolvedPos): GridPlace | null {
  for (let d = $pos.depth; d >= 1; d--) {
    const node = $pos.node(d);
    if (node.type.name !== CONTAINER || node.attrs.name !== COLUMNS) continue;
    const column =
      d < $pos.depth && $pos.node(d + 1).attrs.name === COLUMN
        ? {
            node: $pos.node(d + 1),
            pos: $pos.before(d + 1),
            index: $pos.index(d),
          }
        : null;
    return { node, pos: $pos.before(d), depth: d, column };
  }
  return null;
}

/** The grid the selection sits in (a selected grid node counts). */
export function gridAt(state: EditorState): GridPlace | null {
  const { selection } = state;
  if (
    isNodeSelection(selection) &&
    selection.node.type.name === CONTAINER &&
    selection.node.attrs.name === COLUMNS
  )
    return {
      node: selection.node,
      pos: selection.from,
      depth: selection.$from.depth + 1,
      column: null,
    };
  return gridAround(selection.$from);
}

/** The grid's ratio as the editor shows it: the written one, else equal columns. */
export function gridRatio(grid: ProseNode): string {
  const written = (grid.attrs.attributes as DirectiveAttributes).ratio;
  if (
    written &&
    RATIO.test(written) &&
    written.split(":").length === grid.childCount
  )
    return written;
  return Array.from({ length: grid.childCount }, () => "1").join(":");
}

export function setGridRatio(
  state: EditorState,
  ratio: string | null,
): Transaction | null {
  const grid = gridAt(state);
  if (!grid) return null;
  return setGridRatioAt(state, grid.pos, ratio);
}

/** The grid at `pos` as a grid node, or null. */
function gridNodeAt(state: EditorState, pos: number): ProseNode | null {
  const node = state.doc.nodeAt(pos);
  return node && node.type.name === CONTAINER && node.attrs.name === COLUMNS
    ? node
    : null;
}

/**
 * Owner request 2026-10-19: writes the ratio of the grid at `pos` (a boundary drag knows its
 * grid, not the selection); null writes equal columns (no ratio). One transaction, so one undo
 * step restores the previous ratio.
 */
export function setGridRatioAt(
  state: EditorState,
  pos: number,
  ratio: string | null,
): Transaction | null {
  const node = gridNodeAt(state, pos);
  if (!node) return null;
  if (
    ratio !== null &&
    (!RATIO.test(ratio) || ratio.split(":").length !== node.childCount)
  )
    return null;
  const attributes = { ...(node.attrs.attributes as DirectiveAttributes) };
  if (ratio === null) delete attributes.ratio;
  else attributes.ratio = ratio;
  return state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, attributes });
}

/** Owner request 2026-10-19: whether the grid draws a line between its columns. */
export function gridDivider(grid: ProseNode): boolean {
  return (grid.attrs.attributes as DirectiveAttributes).divider === "true";
}

/** Turns the line between the columns of the selection's grid on (`divider="true"`) or off. */
export function setGridDivider(
  state: EditorState,
  on: boolean,
): Transaction | null {
  const grid = gridAt(state);
  if (!grid) return null;
  const attributes = { ...(grid.node.attrs.attributes as DirectiveAttributes) };
  if (on) attributes.divider = "true";
  else delete attributes.divider;
  return state.tr.setNodeMarkup(grid.pos, undefined, {
    ...grid.node.attrs,
    attributes,
  });
}

export function addColumn(state: EditorState): Transaction | null {
  const grid = gridAt(state);
  if (!grid || grid.node.childCount >= 4) return null;
  const end = grid.pos + grid.node.nodeSize - 1;
  const tr = state.tr.insert(end, emptyColumn(state));
  const attributes = { ...(grid.node.attrs.attributes as DirectiveAttributes) };
  // A written ratio no longer matches the count: the new column takes 1.
  if (attributes.ratio) attributes.ratio = `${attributes.ratio}:1`;
  if (!RATIO.test(attributes.ratio ?? "1")) delete attributes.ratio;
  tr.setNodeMarkup(grid.pos, undefined, { ...grid.node.attrs, attributes });
  return tr;
}

/** Removes the selection's column; its content joins the previous (or next) column. */
export function removeColumn(state: EditorState): Transaction | null {
  const grid = gridAt(state);
  if (!grid || !grid.column || grid.node.childCount <= 2) return null;
  const { column } = grid;
  const neighbourIndex = column.index > 0 ? column.index - 1 : column.index + 1;
  const neighbour = grid.node.child(neighbourIndex);
  let tr = state.tr;
  if (column.index > 0) {
    const neighbourPos = column.pos - neighbour.nodeSize;
    // Append the column's blocks to the previous column, then drop the column.
    tr = tr.delete(column.pos, column.pos + column.node.nodeSize);
    tr = tr.insert(neighbourPos + neighbour.nodeSize - 1, column.node.content);
  } else {
    const neighbourPos = column.pos + column.node.nodeSize;
    tr = tr.insert(neighbourPos + 1, column.node.content);
    tr = tr.delete(column.pos, column.pos + column.node.nodeSize);
  }
  const attributes = { ...(grid.node.attrs.attributes as DirectiveAttributes) };
  if (attributes.ratio) {
    const parts = attributes.ratio.split(":");
    parts.splice(column.index, 1);
    attributes.ratio = parts.join(":");
    if (!RATIO.test(attributes.ratio)) delete attributes.ratio;
  }
  tr.setNodeMarkup(grid.pos, undefined, { ...grid.node.attrs, attributes });
  return tr.setSelection(Selection.near(tr.doc.resolve(grid.pos + 1), 1));
}

/** Replaces the grid with its columns' content, in order. */
export function unwrapGrid(state: EditorState): Transaction | null {
  const grid = gridAt(state);
  if (!grid) return null;
  const blocks: ProseNode[] = [];
  grid.node.forEach((column) => column.forEach((block) => blocks.push(block)));
  const tr = state.tr.replaceWith(
    grid.pos,
    grid.pos + grid.node.nodeSize,
    Fragment.fromArray(blocks),
  );
  return tr.setSelection(Selection.near(tr.doc.resolve(grid.pos), 1));
}
