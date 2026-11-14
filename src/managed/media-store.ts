/**
 * DG-157: one Media listing per document, in memory only. Loaded on demand (the sidebar when a
 * document row expands, the upload dialog and the explorer when they open), dropped after any
 * Media write, and shared by every view of the same document. Uses the one managed client.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import { onStorageAccount } from "./account-storage";
import { isAbort, managedErrorMessage } from "./client";
import type { MediaListing } from "./document-media";
import { managedClient, type LoadStatus } from "./store";

export interface DocumentMediaState {
  status: LoadStatus;
  error: string | null;
  /** The last listing read; kept while a reload runs so the lists do not blink. */
  listing: MediaListing | null;
  /** A Media write happened since `listing` was read: the next `load` asks again. */
  stale: boolean;
}

export type MediaStoreState = Readonly<Record<string, DocumentMediaState>>;

export const mediaStore = createStore<{ documents: MediaStoreState }>({
  documents: {},
});

const IDLE: DocumentMediaState = {
  status: "idle",
  error: null,
  listing: null,
  stale: false,
};

/** Latest request per document: an answer to an older request is dropped. */
const requests = new Map<string, number>();
let counter = 0;

function patch(documentId: string, next: Partial<DocumentMediaState>): void {
  mediaStore.set((state) => ({
    documents: {
      ...state.documents,
      [documentId]: {
        ...(state.documents[documentId] ?? IDLE),
        ...next,
      },
    },
  }));
}

export function documentMediaState(documentId: string): DocumentMediaState {
  return mediaStore.get().documents[documentId] ?? IDLE;
}

export const mediaActions = {
  /**
   * Reads the listing unless a current one is held (or already loading). `force` asks again.
   * Resolves when the state has settled; a failure is in the state, not thrown.
   */
  async load(documentId: string, { force = false } = {}): Promise<void> {
    const held = documentMediaState(documentId);
    if (held.status === "loading" && !force && !held.stale) return;
    if (held.status === "ready" && !held.stale && !force) return;
    const ticket = ++counter;
    requests.set(documentId, ticket);
    patch(documentId, { status: "loading", error: null, stale: false });
    try {
      const listing = await managedClient().listDocumentMedia(documentId);
      if (requests.get(documentId) !== ticket) return;
      patch(documentId, { status: "ready", listing, error: null });
    } catch (error) {
      if (requests.get(documentId) !== ticket || isAbort(error)) return;
      patch(documentId, { status: "error", error: managedErrorMessage(error) });
    }
  },

  /**
   * Marks the held listing out of date. A listing someone is looking at (status `ready`) is read
   * again at once; otherwise the next `load` does it.
   */
  invalidate(documentId: string): Promise<void> {
    const held = documentMediaState(documentId);
    if (held.status === "idle" && !held.listing) return Promise.resolve();
    patch(documentId, { stale: true });
    return mediaActions.load(documentId, { force: true });
  },

  /**
   * Runs one Media write, then invalidates, also when the write failed (a refusal may mean the
   * folder changed under us). Returns the write's result or rethrows its error.
   */
  async write<T>(documentId: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } finally {
      void mediaActions.invalidate(documentId);
    }
  },

  /** Forgets a document's listing (test seam and sign-out). */
  reset(documentId?: string): void {
    if (documentId === undefined) {
      requests.clear();
      mediaStore.set({ documents: {} });
      return;
    }
    requests.delete(documentId);
    mediaStore.set((state) => {
      const documents = { ...state.documents };
      delete documents[documentId];
      return { documents };
    });
  },
};

export function useDocumentMedia(documentId: string): DocumentMediaState {
  return useSyncExternalStore(
    mediaStore.subscribe,
    () => documentMediaState(documentId),
    () => IDLE,
  );
}

/** Another person must never see the previous person's listings or their `canWrite`. */
onStorageAccount(() => mediaActions.reset());
