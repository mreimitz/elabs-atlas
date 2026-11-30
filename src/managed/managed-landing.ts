/**
 * What the managed Home's landing shows (owner decision of 2026-10-06: the server Home uses
 * the landing parts' design). Pure and React-free: the "Recently opened" filters, the Public diagrams
 * listed before anything was opened, and the folder a document lives in, from data the Home
 * already holds.
 */
import { sharedFolderLabel, sharedFolderText, AREA_LABELS } from "./areas";
import type { ManagedFolder, PublishedDocumentItem } from "./guards";
import {
  hostedCollectionKind,
  inPublicTree,
  type FolderListing,
} from "./library-collections";
import type { RecentItem } from "./recent-store";

/**
 * The chips of "Recently opened". Managed mode has no bundled examples. DG-256: a product file
 * (kind `product`) has its own chip. Owner decision 2026-11-30: images and brand templates are never
 * recorded as opened, so they have no chip.
 */
export const MANAGED_RECENT_FILTERS = [
  ["all", "All"],
  ["diagram", "Diagrams"],
  ["component", "Components"],
  ["doc", "Documents"],
  ["story", "Stories"],
  ["project", "Projects"],
  ["product", "Products"],
] as const;

export type ManagedRecentFilter = (typeof MANAGED_RECENT_FILTERS)[number][0];

/** The recent documents Home lists: every opened kind but a catalog entry. */
export function managedRecents<T extends Pick<RecentItem, "kind">>(
  items: readonly T[],
  filter: ManagedRecentFilter = "all",
): T[] {
  return items.filter(
    (item) =>
      item.kind !== "catalog-entry" &&
      (filter === "all" || item.kind === filter),
  );
}

/**
 * The "Recently opened" band. Before anything was opened, `changes` are the Public diagrams the
 * band lists instead (`publicDocs`, newest first); once something was opened, none.
 */
export function managedLanding(
  recent: readonly RecentItem[],
  filter: ManagedRecentFilter,
  visible: number,
  publicDocs: readonly PublishedDocumentItem[] = [],
): {
  /** Every listed recent document. */
  opened: RecentItem[];
  matching: RecentItem[];
  shown: RecentItem[];
  changes: PublishedDocumentItem[];
} {
  const opened = managedRecents(recent);
  const matching = managedRecents(opened, filter);
  return {
    opened,
    matching,
    shown: matching.slice(0, visible),
    changes: opened.length ? [] : [...publicDocs],
  };
}

/** At most this many Public diagrams stand in for "Recently opened", as many as it holds. */
export const PUBLIC_CHANGES_LIMIT = 12;

/**
 * Owner request of 2026-10-12: before a person opened anything, the band lists the diagrams
 * published in Public most recently, newest first. Only documents whose folder the loaded folders
 * place in the Public tree, and only diagrams (a template, component or catalog entry is not).
 * A publication is the change a reader sees; listings carry no draft edit time.
 */
export function publicChanges(
  items: readonly PublishedDocumentItem[],
  folders: readonly Pick<ManagedFolder, "id" | "parentId" | "slot">[],
  limit = PUBLIC_CHANGES_LIMIT,
): PublishedDocumentItem[] {
  return items
    .filter(
      (item) =>
        inPublicTree(item.folderId, folders) &&
        hostedCollectionKind(item, folders) === "diagram",
    )
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .slice(0, limit);
}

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
