/**
 * DG-153 — a folder card's exact item count (owner 2026-10-17: folder tiles show the item
 * count). The server sends no count (it could not count without re-implementing its read policy,
 * which would reveal hidden items), so the explorer counts what it can list: when a folder card,
 * list row or column row whose folder has not been listed comes into view, that folder's
 * contents load through the store's own path, the one opening the folder takes
 * (`managedNavActions.loadDocuments`, cached in the store), and `folderItemCount` becomes known.
 *
 * At most four loads run at once, the rest wait in the order their folders came into view. Each
 * folder is loaded at most once per explorer session: a failure leaves the card saying "Folder",
 * with no retry. A folder that leaves the screen (or unmounts) before its load starts drops out
 * of the line, so a fast scroll past many folders loads only those it stops on; it is asked for
 * again if it comes back. Closing the explorer drops what still waits. A load already running
 * finishes into the store's cache, as an opened folder's would.
 */
import { managedNavActions, managedNavStore } from "../managed/store";
import { explorerStore } from "./explorer-store";

/** How many folder loads run at once. */
export const FOLDER_COUNT_LOADS = 4;

export interface FolderLoadQueue {
  /** A folder's card or row came into view. */
  request(folderId: string): void;
  /** That card or row left the screen or unmounted: a load that has not started is dropped. */
  cancel(folderId: string): void;
  /** The explorer closed: nothing that waits starts. */
  close(): void;
  /** What still waits, in order (for tests). */
  waiting(): readonly string[];
  /** How many loads are running (for tests). */
  running(): number;
}

export function createFolderLoadQueue({
  load,
  listed,
  limit = FOLDER_COUNT_LOADS,
}: {
  /** The store's load of a folder's contents. */
  load: (folderId: string) => Promise<void>;
  /** The store already holds (or is loading) the folder's contents. */
  listed: (folderId: string) => boolean;
  limit?: number;
}): FolderLoadQueue {
  const asked = new Set<string>();
  const queue: string[] = [];
  let active = 0;
  let closed = false;
  const pump = () => {
    while (!closed && active < limit && queue.length > 0) {
      const folderId = queue.shift();
      if (folderId === undefined || listed(folderId)) continue;
      active += 1;
      // A failure is the store's to record (the card keeps "Folder"); it is never asked again.
      void load(folderId)
        .catch(() => undefined)
        .finally(() => {
          active -= 1;
          pump();
        });
    }
  };
  return {
    request(folderId) {
      if (closed || asked.has(folderId)) return;
      asked.add(folderId);
      if (listed(folderId)) return;
      queue.push(folderId);
      pump();
    },
    cancel(folderId) {
      const at = queue.indexOf(folderId);
      if (at === -1) return;
      queue.splice(at, 1);
      // Never loaded: it may be asked for again when it comes back into view.
      asked.delete(folderId);
    },
    close() {
      closed = true;
      queue.length = 0;
    },
    waiting: () => [...queue],
    running: () => active,
  };
}

let session: FolderLoadQueue | null = null;

/** The open explorer's queue (a new one for each time it opens); `null` while it is closed. */
function currentQueue(): FolderLoadQueue | null {
  if (!explorerStore.get().open) return null;
  session ??= createFolderLoadQueue({
    load: (folderId) => managedNavActions.loadDocuments(folderId),
    listed: (folderId) =>
      managedNavStore.get().documents[folderId] !== undefined,
  });
  return session;
}

explorerStore.subscribe(() => {
  if (explorerStore.get().open || !session) return;
  session.close();
  session = null;
});

/** A folder came into view in the open explorer: count it (load its contents) if not yet listed. */
export function requestFolderCount(folderId: string): void {
  currentQueue()?.request(folderId);
}

/** A folder left the view: its count's load is dropped if it has not started. */
export function cancelFolderCount(folderId: string): void {
  session?.cancel(folderId);
}

/**
 * Ask for `folderId`'s count while `element` is on screen (inside the explorer's scrolling
 * panes, which the observer's viewport clips to): asked as it comes into view, cancelled as it
 * leaves and when the watch is cleaned up (a cancel after the load started changes nothing).
 * Returns the cleanup. Without an IntersectionObserver (a static render) nothing is asked.
 */
export function watchFolderCount(
  element: Element,
  folderId: string,
  request: (folderId: string) => void = requestFolderCount,
  Observer:
    typeof IntersectionObserver | undefined = globalThis.IntersectionObserver,
  cancel: (folderId: string) => void = cancelFolderCount,
): () => void {
  if (!Observer) return () => undefined;
  let asked = false;
  const observer = new Observer((entries) => {
    // The latest entry is where the element is now.
    const shown = entries[entries.length - 1]?.isIntersecting ?? asked;
    if (shown === asked) return;
    asked = shown;
    if (shown) request(folderId);
    else cancel(folderId);
  });
  observer.observe(element);
  return () => {
    observer.disconnect();
    if (asked) cancel(folderId);
  };
}
