/**
 * DG-572: in which order an operator restore writes the documents of a backup, and which of them
 * it writes together. An import orders its files the same way (import-references.mjs). Pure.
 */
import { placementIndex } from "./whiteboard-placement-index.mjs";

const WS_REFERENCE =
  /\bws\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?![0-9a-zA-Z-])/g;

/**
 * The ids of the documents a text of this kind names, each once: `ws/<id>` everywhere but on a
 * whiteboard, whose placements hold the bare id. A board pins nothing, but the reference index
 * lists only placed documents that exist when the board is written.
 */
export const referencedIds = (kind, text) => [
  ...new Set(
    kind === "whiteboard"
      ? placementIndex(text).map((p) => p.asset.toLowerCase())
      : [...text.matchAll(WS_REFERENCE)].map((m) => m[1]),
  ),
];

/**
 * The strongly connected components of a graph (Tarjan, without recursion: a chain may be as
 * long as the backup), targets before what names them. `edges(node)` lists a node's targets.
 */
function components(nodes, edges) {
  const index = new Map(),
    low = new Map(),
    open = new Set(),
    stack = [],
    out = [];
  for (const root of nodes) {
    if (index.has(root)) continue;
    const work = [];
    const enter = (node) => {
      index.set(node, index.size);
      low.set(node, index.get(node));
      stack.push(node);
      open.add(node);
      work.push({ node, targets: edges(node), next: 0 });
    };
    enter(root);
    while (work.length) {
      const top = work[work.length - 1];
      if (top.next < top.targets.length) {
        const target = top.targets[top.next++];
        if (!index.has(target)) enter(target);
        else if (open.has(target))
          low.set(top.node, Math.min(low.get(top.node), index.get(target)));
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent)
        low.set(parent.node, Math.min(low.get(parent.node), low.get(top.node)));
      if (low.get(top.node) !== index.get(top.node)) continue;
      const component = [];
      let node;
      do {
        node = stack.pop();
        open.delete(node);
        component.push(node);
      } while (node !== top.node);
      out.push(component);
    }
  }
  return out;
}

/**
 * The units a restore decides and writes, in order: each a list of positions in `items`.
 *
 * - `items[i].refs`: the positions of the items its text names;
 * - `items[i].parent`: the position of the item it belongs to (an owned chart), or null;
 * - `items[i].exists`: whether it is restored onto a live document;
 * - `items[i].needs`: the positions of other new items that must be there with or before it, for
 *   its history or the design its text names; may be absent.
 *
 * What a text names comes before it, so that it can be pinned; a chart comes after the document
 * it belongs to. Documents that name each other in a ring are one unit when all of them are new:
 * none can be written before the others. A ring through a live document is no such unit, since
 * that document can be pinned as it stands.
 */
export function restoreUnits(items) {
  const targets = (i) => [
    ...items[i].refs.filter((t) => t !== i),
    ...(items[i].needs ?? []).filter((t) => t !== i),
    ...(items[i].parent === null || items[items[i].parent].exists
      ? []
      : [items[i].parent]),
  ];
  const units = [];
  for (const ring of components(items.keys(), targets)) {
    if (ring.length === 1) {
      units.push(ring);
      continue;
    }
    const inside = new Set(ring);
    units.push(
      ...components(
        ring.sort((a, b) => a - b),
        (i) => targets(i).filter((t) => inside.has(t) && !items[t].exists),
      ),
    );
  }
  return units.map((unit) => unit.sort((a, b) => a - b));
}
