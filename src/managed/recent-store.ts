/**
 * The documents a person (or an assistant acting as them) worked on and opened last, for the
 * managed Home's "Recently opened" band, the command palette and the reference picker (DG-487).
 * The server keeps them (`GET /me/recent`), per person across devices, so nothing is stored in
 * this browser. The store holds the newest page of that read; anything that changes what the read
 * would answer (a rename, a delete, a move to the trash, a visit) calls `invalidateRecent`, which
 * reads again while a screen shows the list and otherwise marks it stale for the next one.
 */
import { useEffect, useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import { onStorageAccount } from "./account-storage";
import type { ManagedClient } from "./client";
import type { DocumentKind, RecentAction, RecentWorkItem } from "./guards";
import { managedClient } from "./store";

/** One recent document as the screens use it. */
export interface RecentItem {
  id: string;
  kind: DocumentKind;
  title: string;
  folderId: string | null;
  place: string;
  lastAction: RecentAction;
  /** When `lastAction` happened, in milliseconds. */
  openedAt: number;
  unseen: boolean;
  unpublishedChanges: boolean;
  changedSinceVisit: boolean;
  owner?: RecentWorkItem["owner"];
}

/** The newest page the server answers at most (the contract's largest `limit`). */
export const RECENT_LIMIT = 50;

export type RecentStatus = "idle" | "loading" | "ready" | "error";

interface RecentState {
  status: RecentStatus;
  items: RecentItem[];
  /** The list changed after it was read (or it was never read): the next screen reads again. */
  stale: boolean;
}

const EMPTY: RecentState = { status: "idle", items: [], stale: true };

export const recentStore = createStore<RecentState>(EMPTY);

export function recentItem(row: RecentWorkItem): RecentItem {
  return {
    id: row.documentId,
    kind: row.kind,
    title: row.title,
    folderId: row.folderId,
    place: row.place,
    lastAction: row.lastAction,
    openedAt: Date.parse(row.at),
    unseen: row.unseen,
    unpublishedChanges: row.unpublishedChanges,
    changedSinceVisit: row.changedSinceVisit,
    ...(row.owner ? { owner: row.owner } : {}),
  };
}

/** Screens showing the list right now: an invalidation reads again only when one does. */
let watchers = 0;
/** Each read and each invalidation moves this on, so an answer to an older read is dropped. */
let generation = 0;

/** Read the newest page again. A failed read keeps the list shown before it. */
export async function loadRecent(
  client: ManagedClient = managedClient(),
): Promise<void> {
  const mine = ++generation;
  recentStore.set((state) => ({
    status: state.status === "ready" ? "ready" : "loading",
    stale: false,
  }));
  try {
    const page = await client.listRecent({ limit: RECENT_LIMIT });
    if (mine !== generation) return;
    recentStore.set({
      status: "ready",
      items: page.items.map(recentItem),
      stale: false,
    });
  } catch {
    if (mine !== generation) return;
    // Kept stale so the next screen to ask tries again.
    recentStore.set({ status: "error", stale: true });
  }
}

/**
 * What the read answers has changed (a rename, a delete or trash, a visit). Reads again at once
 * when a screen shows the list; otherwise the next screen reads it.
 */
export function invalidateRecent(): void {
  generation += 1;
  recentStore.set({ stale: true });
  if (watchers > 0) void loadRecent();
}

/** Documents that are gone: it leaves the shown list at once, then the read confirms. */
export function forgetRecent(...ids: string[]): void {
  recentStore.set((state) => ({
    items: state.items.filter((item) => !ids.includes(item.id)),
  }));
  invalidateRecent();
}

// Another account signed in (or none): nothing of the previous one's list stays.
onStorageAccount(() => {
  generation += 1;
  recentStore.set(EMPTY);
  if (watchers > 0) void loadRecent();
});

/**
 * The recent documents, newest first, and how far the read is; reads them from the server while a
 * screen shows them.
 */
export function useRecentState(): {
  items: RecentItem[];
  status: RecentStatus;
} {
  const state = useSyncExternalStore(
    recentStore.subscribe,
    recentStore.get,
    recentStore.get,
  );
  useEffect(() => {
    watchers += 1;
    const { status, stale } = recentStore.get();
    if (stale && status !== "loading") void loadRecent();
    return () => {
      watchers -= 1;
    };
  }, []);
  return { items: state.items, status: state.status };
}

/** The recent documents, newest first. */
export function useRecent(): RecentItem[] {
  return useRecentState().items;
}

/** Test seam: start over, as at a fresh page load. */
export function resetRecent(): void {
  generation += 1;
  watchers = 0;
  recentStore.set(EMPTY);
}
