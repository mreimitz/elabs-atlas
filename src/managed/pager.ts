/**
 * One cursor-paged list (revision history, Trash): first page, next page, retry, and the
 * contract's cursor rule. A refused cursor (`invalid-cursor`) clears the list, so the retry
 * restarts from the first page instead of resending the refused cursor. Counts are never
 * derived: `nextCursor` only says whether more may exist.
 *
 * DG-190: with `timeoutMs` (the Details panel's tabs pass `LOADER_TIMEOUT_MS`), a page that has
 * not answered by then is abandoned and the pager shows an error (`timedOut`), so the view offers
 * Retry instead of loading forever (`timed-loader.ts`).
 */
import { useSyncExternalStore } from "react";
import { createStore, type Store } from "../state/create-store";
import { isAbort, isInvalidCursor, isManagedApiError } from "./client";
import type { Page } from "./guards";
import {
  isLoaderTimeout,
  loaderErrorMessage,
  withDeadline,
  type LoaderClock,
} from "./timed-loader";

export interface PagerState<T> {
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  /** The HTTP status of the last refusal (0 for no answer); `null` without an error. */
  errorStatus: number | null;
  items: T[];
  /** `undefined` before the first page or after a restart; `null` when exhausted. */
  cursor: string | null | undefined;
  /** The last page was empty but continued: the server's scan budget stopped it. */
  emptyContinuation: boolean;
  /** The last error was the deadline (`PagerOptions.timeoutMs`), not the server's answer. */
  timedOut: boolean;
}

export interface PagerOptions {
  /** Abandon a page after this long and show an error; no deadline when absent. */
  timeoutMs?: number;
  clock?: LoaderClock;
}

export interface Pager<T> {
  store: Store<PagerState<T>>;
  /** The first page (`more = false`, replacing everything) or the next one. */
  load(more?: boolean): Promise<void>;
  /** After an error: continue when items and a cursor are kept, else restart. */
  retry(): Promise<void>;
  remove(id: string): void;
  /** Put a newer copy of a listed item in its place (after a command answered it). */
  replace(item: T): void;
  /** Abandon any request in flight (unmount, closed panel). */
  abort(): void;
}

export function createPager<T extends { id: string }>(
  fetchPage: (cursor: string | null, signal: AbortSignal) => Promise<Page<T>>,
  { timeoutMs, clock }: PagerOptions = {},
): Pager<T> {
  const store = createStore<PagerState<T>>({
    status: "idle",
    error: null,
    errorStatus: null,
    items: [],
    cursor: undefined,
    emptyContinuation: false,
    timedOut: false,
  });
  let controller: AbortController | null = null;

  async function load(more = false): Promise<void> {
    const current = store.get();
    if (more && !current.cursor) return;
    controller?.abort();
    const request = new AbortController();
    controller = request;
    const from = more ? (current.cursor ?? null) : null;
    store.set({
      status: "loading",
      error: null,
      errorStatus: null,
      timedOut: false,
      ...(more
        ? {}
        : { items: [], cursor: undefined, emptyContinuation: false }),
    });
    try {
      const page =
        timeoutMs === undefined
          ? await fetchPage(from, request.signal)
          : await withDeadline((signal) => fetchPage(from, signal), {
              signal: request.signal,
              timeoutMs,
              clock,
            });
      if (request.signal.aborted) return;
      store.set((state) => {
        const seen = new Set(state.items.map((item) => item.id));
        return {
          status: "ready",
          items: [
            ...state.items,
            ...page.items.filter((item) => !seen.has(item.id)),
          ],
          cursor: page.nextCursor,
          emptyContinuation:
            page.items.length === 0 && page.nextCursor !== null,
        };
      });
    } catch (error) {
      if (request.signal.aborted || isAbort(error)) return;
      store.set({
        status: "error",
        error: loaderErrorMessage(error),
        timedOut: isLoaderTimeout(error),
        errorStatus: isManagedApiError(error) ? error.status : 0,
        ...(isInvalidCursor(error)
          ? { items: [], cursor: undefined, emptyContinuation: false }
          : {}),
      });
    } finally {
      if (controller === request) controller = null;
    }
  }

  return {
    store,
    load,
    retry: () => {
      const { items, cursor } = store.get();
      return load(items.length > 0 && Boolean(cursor));
    },
    remove: (id) =>
      store.set((state) => ({
        items: state.items.filter((item) => item.id !== id),
      })),
    replace: (item) =>
      store.set((state) => ({
        items: state.items.map((current) =>
          current.id === item.id ? item : current,
        ),
      })),
    abort: () => {
      controller?.abort();
      controller = null;
    },
  };
}

export function usePager<T>(pager: Pager<T & { id: string }>): PagerState<T> {
  return useSyncExternalStore(
    pager.store.subscribe,
    pager.store.get,
    pager.store.get,
  ) as PagerState<T>;
}
