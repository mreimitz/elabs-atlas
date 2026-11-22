/**
 * DG-165: one Blocks listing per document, in memory only, kept as DG-157 keeps Media
 * (`media-store.ts`). Loaded on demand (the sidebar when a document's Blocks row expands, the
 * explorer's document card, the insert dialog and the block page), read again after any block
 * write, and shared by every view of the same document. Uses the one managed client.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import { onStorageAccount } from "./account-storage";
import { isAbort, managedErrorMessage } from "./client";
import type { BlockListing } from "./document-blocks";
import { managedClient, type LoadStatus } from "./store";
import { forgetDocumentBlocks } from "./figures/document-block";

export interface DocumentBlocksState {
  status: LoadStatus;
  error: string | null;
  /** The last listing read; kept while a reload runs so the lists do not blink. */
  listing: BlockListing | null;
  /** A block write happened since `listing` was read: the next `load` asks again. */
  stale: boolean;
}

export type BlocksStoreState = Readonly<Record<string, DocumentBlocksState>>;

export const blocksStore = createStore<{ documents: BlocksStoreState }>({
  documents: {},
});

const IDLE: DocumentBlocksState = {
  status: "idle",
  error: null,
  listing: null,
  stale: false,
};

/** Latest request per document: an answer to an older request is dropped. */
const requests = new Map<string, number>();
let counter = 0;

function patch(documentId: string, next: Partial<DocumentBlocksState>): void {
  blocksStore.set((state) => ({
    documents: {
      ...state.documents,
      [documentId]: {
        ...(state.documents[documentId] ?? IDLE),
        ...next,
      },
    },
  }));
}

export function documentBlocksState(documentId: string): DocumentBlocksState {
  return blocksStore.get().documents[documentId] ?? IDLE;
}

export const blocksActions = {
  /**
   * Reads the listing unless a current one is held (or already loading). `force` asks again.
   * Resolves when the state has settled; a failure is in the state, not thrown.
   */
  async load(documentId: string, { force = false } = {}): Promise<void> {
    const held = documentBlocksState(documentId);
    if (held.status === "loading" && !force && !held.stale) return;
    if (held.status === "ready" && !held.stale && !force) return;
    const ticket = ++counter;
    requests.set(documentId, ticket);
    patch(documentId, { status: "loading", error: null, stale: false });
    try {
      const listing = await managedClient().listDocumentBlocks(documentId);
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
    const held = documentBlocksState(documentId);
    if (held.status === "idle" && !held.listing) return Promise.resolve();
    patch(documentId, { stale: true });
    return blocksActions.load(documentId, { force: true });
  },

  /**
   * Runs one block write, then invalidates, also when the write failed (a refusal may mean the
   * Blocks changed under us). Returns the write's result or rethrows its error.
   */
  async write<T>(documentId: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } finally {
      void blocksActions.invalidate(documentId);
    }
  },

  /** Forgets a document's listing (test seam and sign-out). */
  reset(documentId?: string): void {
    if (documentId === undefined) {
      requests.clear();
      blocksStore.set({ documents: {} });
      return;
    }
    requests.delete(documentId);
    blocksStore.set((state) => {
      const documents = { ...state.documents };
      delete documents[documentId];
      return { documents };
    });
  },
};

export function useDocumentBlocks(documentId: string): DocumentBlocksState {
  return useSyncExternalStore(
    blocksStore.subscribe,
    () => documentBlocksState(documentId),
    () => IDLE,
  );
}

/**
 * Another person must never see the previous person's listings or their `canWrite`, nor a
 * block drawing read for the previous person (3a's read cache, `forgetDocumentBlocks`).
 */
onStorageAccount(() => {
  blocksActions.reset();
  forgetDocumentBlocks();
});
