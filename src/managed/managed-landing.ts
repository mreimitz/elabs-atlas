/**
 * What the managed Home's cards and collection pages say about a document, from data the page
 * already holds: the folder a document lives in, and a document the navigation already listed.
 * Pure and React-free. DG-489 removed the "Recently opened" band's filters and its Public
 * stand-in (Home's slots in `home/` replace them).
 */
import { sharedFolderLabel, sharedFolderText, AREA_LABELS } from "./areas";
import type { ManagedFolder } from "./guards";
import type { FolderListing } from "./library-collections";

/**
 * Where a document lives, as the sidebar names it: "Personal" for the person's own Personal
 * root, a shared folder with its owner ("Deployment designs (in Bea Author’s Personal)"), else
 * the folder's name. `null` when the folder is not loaded: the Home never guesses an area.
 */
export function folderLabel(
  folderId: string,
  personalRootId: string | null,
  known: readonly ManagedFolder[],
): string | null {
  if (folderId === personalRootId) return AREA_LABELS.personal;
  const folder = known.find((candidate) => candidate.id === folderId);
  return folder ? sharedFolderText(sharedFolderLabel(folder)) : null;
}

/**
 * A document the navigation already listed (any loaded folder), so the Home can name it and
 * its folder before its own read answers. `undefined` when no loaded folder lists it.
 */
export function listedDocument(
  documents: Readonly<Record<string, { items: readonly FolderListing[] }>>,
  id: string,
): FolderListing | undefined {
  for (const folder of Object.values(documents)) {
    const found = folder.items.find((doc) => doc.id === id);
    if (found) return found;
  }
  return undefined;
}
