/**
 * Folder names for a search row's path. The search modal's rows come from the server's ranked
 * answer (`search-modal/model.ts`); nothing here ranks or filters (DG-482 removed the palette's
 * own groups, tiers and highlights).
 */

/** Folder names from the top of a folder's tree down to the folder itself, as far as known. */
export function folderTrail(
  folderId: string | null | undefined,
  folders: readonly { id: string; parentId: string | null; name: string }[],
): string[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const trail: string[] = [];
  let current = folderId ? byId.get(folderId) : undefined;
  for (let depth = 0; current && depth < 16; depth += 1) {
    trail.unshift(current.name);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return trail;
}
