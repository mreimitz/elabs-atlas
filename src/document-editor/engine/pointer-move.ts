/**
 * DG-159 (owner report 2026-10-18): moving a block by dragging its handle, with the pointer
 * rather than the browser's drag and drop. Native drag starts were unreliable over the React
 * node views and showed no target; here the handle captures the pointer, every move picks the
 * nearest boundary between the block's siblings (the page draws a line there), and the
 * release moves the block in one transaction (one undo), as the keyboard move does.
 */
import { type Node as ProseNode } from "@milkdown/kit/prose/model";
import {
  NodeSelection,
  type EditorState,
  type Transaction,
} from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { movableDepth, type BlockPlace } from "./block-moves";
import { CONTAINER } from "./schema";

/** The movable block drawn by `element` (the handle's active block), or null. */
export function placeOfDom(
  view: EditorView,
  element: HTMLElement,
): BlockPlace | null {
  let pos: number;
  try {
    pos = view.posAtDOM(element, 0);
  } catch {
    return null;
  }
  const { doc } = view.state;
  if (pos < 0 || pos > doc.content.size) return null;
  const $pos = doc.resolve(pos);
  // An atom (a leaf directive, a picture) resolves to the position before it.
  const after = $pos.nodeAfter;
  if (
    after &&
    view.nodeDOM(pos) === element &&
    ($pos.depth === 0 || $pos.parent.type.name === CONTAINER)
  )
    return { node: after, pos, parent: $pos.parent, index: $pos.index() };
  const depth = movableDepth($pos);
  if ($pos.depth < depth) return null;
  return {
    node: $pos.node(depth),
    pos: $pos.before(depth),
    parent: $pos.node(depth - 1),
    index: $pos.index(depth - 1),
  };
}

export interface DropBoundary {
  /** Where the receiving block list starts: 0 for the document, inside a container otherwise. */
  start: number;
  /** The index the dragged block would take in that list. */
  index: number;
  /** The boundary's line in viewport coordinates. */
  top: number;
  left: number;
  width: number;
  /** The receiving container's box (viewport); none for the document's own list. */
  area?: { top: number; bottom: number; left: number; right: number };
}

/** A place in a block list: the list's start and an index in it. */
export type DropTarget = Pick<DropBoundary, "start" | "index">;

/** Where the dragged block's own list starts. */
function startOf(place: BlockPlace): number {
  let start = place.pos;
  for (let i = 0; i < place.index; i += 1)
    start -= place.parent.child(i).nodeSize;
  return start;
}

const isColumn = (node: ProseNode) =>
  node.type.name === CONTAINER && node.attrs.name === "column";

/**
 * The boundaries the block can be dropped at, from before the first to after the last block of
 * each list that can take it: its own list, and (owner report 2026-10-18) any column of a grid
 * and the document's top level, so a block can be dragged into a grid and back out. A column
 * stays among its grid's columns; a block never lands inside itself.
 */
export function dropBoundaries(
  view: EditorView,
  place: BlockPlace,
): DropBoundary[] {
  const { doc } = view.state;
  const own = startOf(place);
  const lists: { start: number; parent: ProseNode; container: number }[] = [
    {
      start: own,
      parent: place.parent,
      container: place.parent === doc ? -1 : own - 1,
    },
  ];
  if (!isColumn(place.node)) {
    if (own !== 0) lists.push({ start: 0, parent: doc, container: -1 });
    const inside = { from: place.pos, to: place.pos + place.node.nodeSize };
    doc.descendants((node, pos) => {
      if (pos >= inside.from && pos < inside.to) return false;
      if (isColumn(node) && pos + 1 !== own)
        lists.push({ start: pos + 1, parent: node, container: pos });
      return true;
    });
  }
  const out: DropBoundary[] = [];
  for (const list of lists) {
    let area: DropBoundary["area"];
    if (list.container >= 0) {
      const box = view.nodeDOM(list.container);
      if (box instanceof HTMLElement) {
        const r = box.getBoundingClientRect();
        area = { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      }
    }
    let at = list.start;
    let last: DOMRect | null = null;
    for (let i = 0; i < list.parent.childCount; i += 1) {
      const child = list.parent.child(i);
      const dom = view.nodeDOM(at);
      const rect: DOMRect | null =
        dom instanceof HTMLElement ? dom.getBoundingClientRect() : last;
      if (rect) {
        out.push({
          start: list.start,
          index: i,
          top: rect.top,
          left: rect.left,
          width: rect.width,
          area,
        });
        last = rect;
      }
      at += child.nodeSize;
    }
    if (last)
      out.push({
        start: list.start,
        index: list.parent.childCount,
        top: last.bottom,
        left: last.left,
        width: last.width,
        area,
      });
  }
  return out;
}

/**
 * The boundary nearest to `y`; null when there is none. With `x`, a pointer inside a column
 * picks among that column's boundaries, and one outside every column among the rest.
 */
export function nearestBoundary(
  boundaries: readonly DropBoundary[],
  y: number,
  x?: number,
): DropBoundary | null {
  let pool = boundaries;
  if (x !== undefined) {
    const inside = boundaries.filter(
      ({ area }) =>
        area &&
        x >= area.left &&
        x <= area.right &&
        y >= area.top &&
        y <= area.bottom,
    );
    const free = boundaries.filter(({ area }) => !area);
    pool = inside.length ? inside : free.length ? free : boundaries;
  }
  let best: DropBoundary | null = null;
  let distance = Infinity;
  for (const boundary of pool) {
    const d = Math.abs(boundary.top - y);
    if (d < distance) {
      distance = d;
      best = boundary;
    }
  }
  return best;
}

const targetOf = (place: BlockPlace, to: number | DropTarget): DropTarget =>
  typeof to === "number" ? { start: startOf(place), index: to } : to;

/** Whether dropping there changes anything (before or after itself does not). */
export function movesBlock(
  place: BlockPlace,
  to: number | DropTarget,
): boolean {
  const { start, index } = targetOf(place, to);
  if (start !== startOf(place)) return true;
  return index !== place.index && index !== place.index + 1;
}

/**
 * The transaction that moves the block to an index of its own list (a number) or of another
 * list (a target), counted in the document as it is, the block included; null when nothing
 * would change. A column the block leaves empty keeps one empty paragraph to type into, and a
 * column holding only that paragraph gives it up to the block.
 */
export function moveBlockTo(
  state: EditorState,
  place: BlockPlace,
  to: number | DropTarget,
): Transaction | null {
  if (!movesBlock(place, to)) return null;
  const { start, index } = targetOf(place, to);
  const { node, pos, parent } = place;
  const { doc } = state;
  const list = start === 0 ? doc : doc.resolve(start).parent;
  let insertAt = start;
  for (let i = 0; i < index; i += 1) insertAt += list.child(i).nodeSize;
  const only = list.childCount === 1 ? list.firstChild : null;
  const placeholder =
    list !== doc && only?.isTextblock && only.content.size === 0;
  const replaceTo = placeholder ? start + only.nodeSize : null;
  const tr = state.tr;
  const filler = state.schema.nodes.paragraph;
  if (filler && parent !== doc && parent.childCount === 1)
    tr.replaceWith(pos, pos + node.nodeSize, filler.create());
  else tr.delete(pos, pos + node.nodeSize);
  let at: number;
  if (replaceTo !== null) {
    at = tr.mapping.map(start);
    tr.replaceWith(at, tr.mapping.map(replaceTo), node as ProseNode);
  } else {
    at = tr.mapping.map(insertAt);
    tr.insert(at, node as ProseNode);
  }
  tr.setSelection(NodeSelection.create(tr.doc, at));
  return tr.scrollIntoView();
}
