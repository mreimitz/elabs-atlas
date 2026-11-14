/**
 * DG-197: the folder picker's search. Typing part of a folder's name keeps that folder and the
 * folders above it, so a match is always shown where it lives; everything else is hidden.
 * Plain data, no React, so the rule is tested on its own.
 */
import type { FolderNode } from "./starters";

/** The search text as compared: trimmed and case-folded; empty means no filter. */
export function folderQuery(text: string): string {
  return text.trim().toLocaleLowerCase();
}

/**
 * The folders whose name contains `text` (any case), each with its ancestors and, below a
 * match, only the folders that match too. An empty search returns the tree unchanged.
 */
export function filterFolderNodes(
  nodes: readonly FolderNode[],
  text: string,
): FolderNode[] {
  const query = folderQuery(text);
  if (!query) return [...nodes];
  const visit = (list: readonly FolderNode[]): FolderNode[] =>
    list.flatMap((node) => {
      const children = visit(node.children);
      return node.name.toLocaleLowerCase().includes(query) ||
        children.length > 0
        ? [{ ...node, children }]
        : [];
    });
  return visit(nodes);
}

/** Every folder of a tree, outermost first: what a filtered tree shows expanded. */
export function folderPaths(nodes: readonly FolderNode[]): string[] {
  return nodes.flatMap((node) => [node.path, ...folderPaths(node.children)]);
}
