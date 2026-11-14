import type { ManagedFolder } from "./guards";

/** Names only folders already authorized and known to the caller; never resolves hidden parents. */
export function folderPath(
  folderId: string | null,
  folders: readonly ManagedFolder[],
): string | null {
  if (!folderId) return null;
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const seen = new Set<string>();
  const parts: string[] = [];
  let folder = byId.get(folderId);
  if (!folder) return null;
  while (folder && !seen.has(folder.id) && parts.length < 33) {
    seen.add(folder.id);
    parts.unshift(
      folder.ownerDisplay
        ? `${folder.name} (in ${folder.ownerDisplay}’s Personal)`
        : folder.name,
    );
    folder = folder.parentId ? byId.get(folder.parentId) : undefined;
  }
  return parts.join(" / ");
}
