/**
 * The signed-in person's API keys (DG-82): one list shared by Settings → Personal and the MCP
 * connection tab. Held in memory only. A new key's secret is never put here: `create` hands it
 * back to the caller, which shows it once and drops it.
 *
 * The server keeps "Last used" (owner report of 2026-10-04: it read "Never" right after a key
 * was used), so the list is read again whenever it can be stale: each time Settings → Personal
 * shows it, after every create and revoke, and when the window regains focus (`refresh`). A
 * list already shown stays on screen while it is read again.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../../state/create-store";
import { isNotMounted } from "../areas";
import {
  isAbort,
  isManagedApiError,
  managedErrorMessage,
  type CreateApiKeyInput,
} from "../client";
import { managedClient } from "../store";
import type { ApiKey, CreatedApiKey } from "./guards";

export interface ApiKeysState {
  /** `unavailable`: this server does not offer API keys yet (404, or 401 for an unmounted path). */
  status: "idle" | "loading" | "ready" | "unavailable" | "error";
  items: ApiKey[];
  /** The most active keys one person may hold, as the server reports it. */
  limit: number;
  error: string | null;
}

/** The decided maximum, used until the server's list says otherwise. */
export const DEFAULT_KEY_LIMIT = 5;

const initial = (): ApiKeysState => ({
  status: "idle",
  items: [],
  limit: DEFAULT_KEY_LIMIT,
  error: null,
});

export const apiKeysStore = createStore<ApiKeysState>(initial());

export function useApiKeys<T>(select: (state: ApiKeysState) => T): T {
  return useSyncExternalStore(
    apiKeysStore.subscribe,
    () => select(apiKeysStore.get()),
    () => select(apiKeysStore.get()),
  );
}

export function activeKeyCount(items: readonly ApiKey[]): number {
  return items.filter((key) => key.status === "active").length;
}

export const API_KEY_ERRORS = {
  unavailable: "API keys are not available on this server yet.",
  atLimit: (limit: number) =>
    `You already have ${limit} active keys, the most allowed. Revoke one to create another.`,
} as const;

/** The sentence for a refused create. */
export function createKeyErrorMessage(error: unknown, limit: number): string {
  if (isManagedApiError(error)) {
    if (error.code === "conflict") return API_KEY_ERRORS.atLimit(limit);
    if (isNotMounted(error)) return API_KEY_ERRORS.unavailable;
  }
  return managedErrorMessage(error);
}

let loading: AbortController | null = null;
/** When the last read started (`refresh` skips a second one within `REFRESH_MIN_MS`). */
let lastLoad = -Infinity;

/** Window focus and visibility both fire on return to the page: one read for both. */
export const REFRESH_MIN_MS = 1000;

export const apiKeysActions = {
  /**
   * Read the list again; keeps the shown list while it loads. A list that is already `ready`
   * stays `ready` (no loading state flashes on a background re-read).
   */
  async load(): Promise<void> {
    loading?.abort();
    const controller = new AbortController();
    loading = controller;
    lastLoad = Date.now();
    if (apiKeysStore.get().status !== "ready")
      apiKeysStore.set({ status: "loading", error: null });
    try {
      const list = await managedClient().listApiKeys(controller.signal);
      if (controller.signal.aborted) return;
      apiKeysStore.set({
        status: "ready",
        items: list.items,
        limit: list.limit,
        error: null,
      });
    } catch (error) {
      if (controller.signal.aborted || isAbort(error)) return;
      apiKeysStore.set(
        isNotMounted(error)
          ? { status: "unavailable", items: [], error: null }
          : { status: "error", error: managedErrorMessage(error) },
      );
    } finally {
      if (loading === controller) loading = null;
    }
  },

  /**
   * Read the list again unless a read is already out or one started within
   * `REFRESH_MIN_MS` (window focus). Only once the list has been read at all.
   */
  refresh(): Promise<void> {
    const { status } = apiKeysStore.get();
    if (status === "idle" || status === "unavailable") return Promise.resolve();
    if (loading || Date.now() - lastLoad < REFRESH_MIN_MS)
      return Promise.resolve();
    return apiKeysActions.load();
  },

  /**
   * Create a key. The answer (with its one-time secret) goes back to the caller only; the list
   * shows the new key at once and is then read again from the server.
   */
  async create(input: CreateApiKeyInput): Promise<CreatedApiKey> {
    const created = await managedClient().createApiKey(input);
    apiKeysStore.set((state) => ({
      items: [
        created.key,
        ...state.items.filter((k) => k.id !== created.key.id),
      ],
    }));
    void apiKeysActions.load();
    return created;
  },

  /** Revoke a key. A key the server no longer has is gone either way. */
  async revoke(keyId: string): Promise<void> {
    try {
      await managedClient().revokeApiKey(keyId);
    } catch (error) {
      if (!(isManagedApiError(error) && error.status === 404)) throw error;
    }
    apiKeysStore.set((state) => ({
      items: state.items.filter((key) => key.id !== keyId),
    }));
    void apiKeysActions.load();
  },

  /** Test seam and sign-out: forget everything. */
  reset(): void {
    loading?.abort();
    loading = null;
    lastLoad = -Infinity;
    apiKeysStore.set(initial());
  },
};
