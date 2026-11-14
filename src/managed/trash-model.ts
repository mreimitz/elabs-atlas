import type { DeletedDocument, DeletedFolder, ManagedFolder } from "./guards";
import type { Pager } from "./pager";
import { folderPath } from "./folder-path";

export type TrashSort = "newest" | "oldest" | "name";
export interface TrashFilters {
  query: string;
  kind: string;
  owner: string;
  sort: TrashSort;
}
export function trashItems(
  items: readonly DeletedDocument[],
  filters: TrashFilters,
  folders: readonly ManagedFolder[],
): DeletedDocument[] {
  const query = filters.query.trim().toLocaleLowerCase();
  const owner = filters.owner.trim().toLocaleLowerCase();
  return items
    .filter(
      (item) =>
        (filters.kind === "all" || item.kind === filters.kind) &&
        (!owner ||
          item.owner.displayName.toLocaleLowerCase().includes(owner)) &&
        (!query ||
          [item.title, folderPath(item.folderId, folders) ?? ""].some((text) =>
            text.toLocaleLowerCase().includes(query),
          )),
    )
    .sort((a, b) =>
      compareTrash(a.title, a.deletedAt, b.title, b.deletedAt, filters.sort),
    );
}
function compareTrash(
  a: string,
  aDate: string,
  b: string,
  bDate: string,
  sort: TrashSort,
): number {
  return sort === "name"
    ? a.localeCompare(b, undefined, { sensitivity: "base", numeric: true })
    : (Date.parse(bDate) - Date.parse(aDate)) * (sort === "oldest" ? -1 : 1) ||
        a.localeCompare(b);
}
export function trashFolders(
  items: readonly DeletedFolder[],
  filters: TrashFilters,
): DeletedFolder[] {
  const query = filters.query.trim().toLocaleLowerCase();
  return items
    .filter(
      (item) =>
        (filters.kind === "all" || filters.kind === "folder") &&
        !filters.owner.trim() &&
        (!query || item.name.toLocaleLowerCase().includes(query)),
    )
    .sort((a, b) =>
      compareTrash(a.name, a.deletedAt, b.name, b.deletedAt, filters.sort),
    );
}

/** Drain authorized pages sequentially. A bound stops work, never implies exhausted results. */
export async function searchTrashPages<T extends { id: string }>(
  pager: Pager<T>,
  signal: AbortSignal,
  maxPages = 100,
): Promise<boolean> {
  for (let page = 0; page < maxPages; page += 1) {
    if (signal.aborted) return false;
    const state = pager.store.get();
    if (state.status === "error") return false;
    if (state.cursor === null) return true;
    await pager.load(state.cursor !== undefined);
    if (signal.aborted) return false;
  }
  return pager.store.get().cursor === null;
}

/** Cancel a scan without leaving a visible list permanently busy after the filter clears. */
export function abortTrashSearch<T extends { id: string }>(
  pager: Pager<T>,
): void {
  pager.abort();
  if (pager.store.get().status === "loading")
    pager.store.set({ status: "ready" });
}
