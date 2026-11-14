/**
 * The managed documents a person opened, newest first, for the managed Home's hero and
 * "Recently opened" band. Per signed-in account (owner decision of 2026-10-06): the list
 * survives a reload in this browser under the account's own key (`account-storage.ts`, removed
 * at sign-out), so another account on this browser never reads it. Storage holds only each
 * document's ID, kind and opening time, never a title, a visibility or diagram text. A title
 * and visibility seen in this tab stay in memory; after a reload the Home asks the server again.
 * Another tab of the same account updates the list through the `storage` event.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import {
  onStorageAccount,
  readAccountValue,
  writeAccountValue,
} from "./account-storage";
import {
  DOCUMENT_KINDS,
  type DocumentKind,
  type ManagedDocument,
} from "./guards";
import { isCanonicalUuid } from "./uuid";

export interface RecentManaged {
  id: string;
  kind: DocumentKind;
  openedAt: number;
  /** Known in this tab only, never stored: after a reload the server supplies it. */
  title?: string;
  /** Known in this tab only, never stored. */
  visibility?: ManagedDocument["visibility"];
}

export const RECENT_LIMIT = 12;

/** The account storage name (`atlas.managed.recent.v1:<tenant>:<subject>`). */
export const RECENT_STORAGE_NAME = "recent";

/** What one stored entry may hold: exactly these three fields. */
interface StoredRecent {
  id: string;
  kind: DocumentKind;
  openedAt: number;
}

function storedEntry(value: unknown): StoredRecent | null {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return null;
  const { id, kind, openedAt } = value as Record<string, unknown>;
  if (!isCanonicalUuid(id)) return null;
  if (!DOCUMENT_KINDS.includes(kind as DocumentKind)) return null;
  if (typeof openedAt !== "number" || !Number.isFinite(openedAt)) return null;
  return { id, kind: kind as DocumentKind, openedAt };
}

const isList = (value: unknown): value is unknown[] => Array.isArray(value);

/**
 * The account's stored list: valid entries only, once each, newest first, capped. Titles and
 * visibility seen in this tab (`known`) are kept for the same documents.
 */
function readStored(known: readonly RecentManaged[] = []): RecentManaged[] {
  const memory = new Map(known.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const items: RecentManaged[] = [];
  for (const value of readAccountValue(RECENT_STORAGE_NAME, isList, [])) {
    const entry = storedEntry(value);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const { title, visibility } = memory.get(entry.id) ?? {};
    items.push({
      ...entry,
      ...(title !== undefined ? { title } : {}),
      ...(visibility !== undefined ? { visibility } : {}),
    });
  }
  return items.sort((a, b) => b.openedAt - a.openedAt).slice(0, RECENT_LIMIT);
}

function persist(items: readonly RecentManaged[]): void {
  writeAccountValue(
    RECENT_STORAGE_NAME,
    items.map(({ id, kind, openedAt }): StoredRecent => ({
      id,
      kind,
      openedAt,
    })),
  );
}

export const recentManagedStore = createStore<{ items: RecentManaged[] }>({
  items: readStored(),
});

// Another account signed in (or none): its own list, nothing of the previous one's memory.
onStorageAccount(() => recentManagedStore.set({ items: readStored() }));

// Another tab of this account opened or forgot a document.
if (
  typeof window !== "undefined" &&
  typeof window.addEventListener === "function"
)
  window.addEventListener("storage", (event: StorageEvent) => {
    if (
      event.key === null ||
      event.key.startsWith(`atlas.managed.${RECENT_STORAGE_NAME}.`)
    )
      recentManagedStore.set((state) => ({ items: readStored(state.items) }));
  });

/** Put a document the person just opened at the top. A missing kind counts as a diagram. */
export function recordManagedOpen(
  document: Pick<ManagedDocument, "id" | "title" | "visibility"> &
    Partial<Pick<ManagedDocument, "kind">>,
  now = Date.now(),
): void {
  recentManagedStore.set((state) => ({
    items: [
      {
        id: document.id,
        kind: document.kind ?? "diagram",
        openedAt: now,
        title: document.title,
        visibility: document.visibility,
      },
      ...state.items.filter((item) => item.id !== document.id),
    ].slice(0, RECENT_LIMIT),
  }));
  persist(recentManagedStore.get().items);
}

/** Forget a document that is gone (deleted, or no longer readable). */
export function forgetManagedOpen(id: string): void {
  const { items } = recentManagedStore.get();
  if (!items.some((item) => item.id === id)) return;
  recentManagedStore.set({ items: items.filter((item) => item.id !== id) });
  persist(recentManagedStore.get().items);
}

/** A title the server returned for a recent document, kept in memory for this tab. */
export function noteManagedTitle(
  document: Pick<ManagedDocument, "id" | "title" | "visibility" | "kind">,
): void {
  const { items } = recentManagedStore.get();
  const item = items.find((entry) => entry.id === document.id);
  if (
    !item ||
    (item.title === document.title &&
      item.visibility === document.visibility &&
      item.kind === document.kind)
  )
    return;
  recentManagedStore.set({
    items: items.map((entry) =>
      entry.id === document.id
        ? {
            ...entry,
            title: document.title,
            visibility: document.visibility,
            kind: document.kind,
          }
        : entry,
    ),
  });
  // A kind learned from the server (an older entry without one) is worth keeping.
  if (item.kind !== document.kind) persist(recentManagedStore.get().items);
}

export function useRecentManaged(): RecentManaged[] {
  return useSyncExternalStore(
    recentManagedStore.subscribe,
    () => recentManagedStore.get().items,
    () => recentManagedStore.get().items,
  );
}
