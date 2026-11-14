import type { Node } from "../compat/flow";
import { TREE_NODE_TYPE } from "../spec/flow-spec/tree";
/** Manual diagrams and folded groups may hide a qualified endpoint; frame its visible owner. */
export function visibleStoryTarget(
  id: string,
  nodes: readonly Node[],
): Node | undefined {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  let candidate = byId.get(id);
  while (!candidate && id.includes(".")) {
    id = id.slice(0, id.lastIndexOf("."));
    candidate = byId.get(id);
  }
  const seen = new Set<string>();
  while (candidate?.hidden) {
    if (seen.has(candidate.id)) return undefined;
    seen.add(candidate.id);
    // Trees express ancestry in data rather than React Flow containment.
    const parent =
      candidate.parentId ??
      (candidate.type === TREE_NODE_TYPE &&
      typeof candidate.data.parent === "string"
        ? candidate.data.parent
        : undefined);
    if (!parent) return undefined;
    candidate = byId.get(parent);
  }
  return candidate?.hidden ? undefined : candidate;
}
/** A group target means its contained content, including arbitrarily nested child groups. */
export function litStoryNodes(
  ids: readonly string[],
  nodes: readonly Node[],
): ReadonlySet<string> {
  const roots = new Set(
    ids.flatMap((id) => {
      const node = visibleStoryTarget(id, nodes);
      return node ? [node.id] : [];
    }),
  );
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const lit = new Set(roots);
  for (const node of nodes) {
    let parent = node.parentId;
    while (parent) {
      if (roots.has(parent)) {
        lit.add(node.id);
        break;
      }
      parent = byId.get(parent)?.parentId;
    }
  }
  return lit;
}
