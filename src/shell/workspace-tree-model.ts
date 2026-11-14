/** One workspace hierarchy shared by collection browsing and editable navigation. */
import type { WorkspaceFile, WorkspaceTree } from "../workspace/client";

export type WorkspaceCollection = "diagrams" | "components" | "templates";

export interface TreeFolder {
  kind: "folder";
  name: string;
  path: string;
  children: TreeEntry[];
}

export interface TreeFile {
  kind: "file";
  name: string;
  path: string;
  title: string;
  file: WorkspaceFile;
}

export type TreeEntry = TreeFolder | TreeFile;

const baseName = (path: string) => path.split("/").pop() ?? path;
const parentOf = (path: string) =>
  path.slice(0, Math.max(0, path.lastIndexOf("/")));

export function workspaceCollection(path: string): WorkspaceCollection {
  if (path === "components" || path.startsWith("components/"))
    return "components";
  if (path === "templates" || path.startsWith("templates/")) return "templates";
  return "diagrams";
}

/** Follow a selected folder through a move; trash returns to its surviving parent. */
export function relocatedBrowseFolder(
  current: string,
  from: string,
  to: string | null,
): string | null {
  if (current !== from && !current.startsWith(`${from}/`)) return null;
  return to === null ? parentOf(from) : to + current.slice(from.length);
}

/** Flat service data becomes folders first, then files, retaining empty folders. */
export function buildTree(tree: WorkspaceTree): TreeEntry[] {
  const root: TreeFolder = { kind: "folder", name: "", path: "", children: [] };
  const folders = new Map<string, TreeFolder>([["", root]]);
  const folderAt = (path: string): TreeFolder => {
    const found = folders.get(path);
    if (found) return found;
    const folder: TreeFolder = {
      kind: "folder",
      name: baseName(path),
      path,
      children: [],
    };
    folders.set(path, folder);
    folderAt(parentOf(path)).children.push(folder);
    return folder;
  };
  tree.folders.forEach(folderAt);
  for (const file of tree.files) {
    folderAt(parentOf(file.path)).children.push({
      kind: "file",
      name: baseName(file.path),
      path: file.path,
      title: file.title?.trim() || baseName(file.path).replace(/\.ya?ml$/i, ""),
      file,
    });
  }
  const sort = (entries: TreeEntry[]) => {
    entries.sort((a, b) =>
      a.kind !== b.kind
        ? a.kind === "folder"
          ? -1
          : 1
        : a.name.localeCompare(b.name),
    );
    entries.forEach((entry) => entry.kind === "folder" && sort(entry.children));
  };
  sort(root.children);
  return root.children;
}

/** Collection roots replace their physical root folders; no second copy of any file. */
export function groupWorkspaceEntries(
  entries: readonly TreeEntry[],
): Record<WorkspaceCollection, TreeEntry[]> {
  const groups: Record<WorkspaceCollection, TreeEntry[]> = {
    diagrams: [],
    components: [],
    templates: [],
  };
  for (const entry of entries) {
    if (entry.path === "_trash") continue;
    const collection = workspaceCollection(entry.path);
    if (
      entry.kind === "folder" &&
      (entry.path === "components" || entry.path === "templates")
    ) {
      groups[collection].push(...entry.children);
    } else groups[collection].push(entry);
  }
  return groups;
}
