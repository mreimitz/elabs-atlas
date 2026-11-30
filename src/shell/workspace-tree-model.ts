/**
 * Which workspace collection a path belongs to. Local mode's workspace tree, which built its
 * folders from this module, left with DG-113 slice 5; the document tabs still pick a tab's icon
 * by collection.
 */
export type WorkspaceCollection = "diagrams" | "components" | "templates";

export function workspaceCollection(path: string): WorkspaceCollection {
  if (path === "components" || path.startsWith("components/"))
    return "components";
  if (path === "templates" || path.startsWith("templates/")) return "templates";
  return "diagrams";
}
