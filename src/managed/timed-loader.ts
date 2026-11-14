/**
 * DG-190: one loader rule for the Details panel's tabs and the admin tabs. A read that has not
 * answered after 8 seconds stops waiting: its request is aborted and the view shows "Could not
 * load" with Retry, which starts a new request. Before this, a request the server or the network
 * never answered kept "Loading versions…" on screen with no way out (finding C6, [57]).
 *
 * - `withDeadline` bounds one request. The deadline settles the promise itself, so a request that
 *   ignores its abort signal cannot keep the view loading.
 * - `createTimedLoader` is the store for one non-paged read (an admin tab); `createPager`
 *   (`pager.ts`) takes the same deadline for a cursor-paged list.
 * - The clock is injectable, so the Node tests drive the 8 seconds with a fake clock.
 *
 * Pure: no React, no network of its own (`useTimedLoader` is the one hook).
 */
import { useSyncExternalStore } from "react";
import { createStore, type Store } from "../state/create-store";
import { isAbort, isManagedApiError, managedErrorMessage } from "./client";

/** How long a loader waits for an answer before it offers Retry. */
export const LOADER_TIMEOUT_MS = 8000;

/** The loader's words, in one place (`conventions/i18n-strings`). */
export const LOADER_LABELS = {
  failed: "Could not load",
  retry: "Retry",
  timedOut: "The server did not answer within 8 seconds.",
} as const;

/** The timers a deadline uses; tests pass a fake one. */
export interface LoaderClock {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const systemClock: LoaderClock = {
  setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: (handle) =>
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface DeadlineOptions {
  /** Abandons the request (a closed panel, a newer request): rejects with its `AbortError`. */
  signal?: AbortSignal;
  /** Default `LOADER_TIMEOUT_MS`. */
  timeoutMs?: number;
  clock?: LoaderClock;
}

/** No answer within the deadline. Not an abort: the view shows it, with Retry. */
export class LoaderTimeoutError extends Error {
  readonly timeoutMs: number;
  constructor(timeoutMs: number) {
    super(LOADER_LABELS.timedOut);
    this.name = "LoaderTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export function isLoaderTimeout(error: unknown): error is LoaderTimeoutError {
  return error instanceof LoaderTimeoutError;
}

function abortError(): DOMException {
  return new DOMException("The request was abandoned.", "AbortError");
}

/**
 * Runs `run` with a signal of its own and settles within `timeoutMs`: with its answer, with its
 * failure, with an `AbortError` when `options.signal` aborts first, or with a
 * `LoaderTimeoutError` when the deadline passes first (the request is aborted then too).
 */
export function withDeadline<T>(
  run: (signal: AbortSignal) => Promise<T>,
  {
    signal,
    timeoutMs = LOADER_TIMEOUT_MS,
    clock = systemClock,
  }: DeadlineOptions = {},
): Promise<T> {
  const request = new AbortController();
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      clock.clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      settle();
    };
    const onAbort = () => {
      request.abort();
      finish(() => reject(abortError()));
    };
    const timer = clock.setTimeout(() => {
      request.abort();
      finish(() => reject(new LoaderTimeoutError(timeoutMs)));
    }, timeoutMs);
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    let started: Promise<T>;
    try {
      started = run(request.signal);
    } catch (error) {
      finish(() => reject(error));
      return;
    }
    started.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    );
  });
}

/** What a failed load says: the deadline's sentence, or the server's own. */
export function loaderErrorMessage(error: unknown): string {
  return isLoaderTimeout(error) ? error.message : managedErrorMessage(error);
}

// ── One non-paged read (the admin tabs) ─────────────────────────────────────────────────

export interface TimedLoadState<T> {
  status: "idle" | "loading" | "ready" | "error";
  value: T | null;
  error: string | null;
  /** The last failure was the deadline, not an answer. */
  timedOut: boolean;
  /** The HTTP status of the last refusal (0: no answer); `null` without an error. */
  errorStatus: number | null;
}

export interface TimedLoader<T> {
  store: Store<TimedLoadState<T>>;
  /** Starts a new request (an older one in flight is abandoned). */
  load(): Promise<void>;
  /** The same as `load`: Retry always issues a new request. */
  retry(): Promise<void>;
  /** Abandons the request in flight (unmount, closed tab). */
  abort(): void;
}

export interface TimedLoaderOptions {
  timeoutMs?: number;
  clock?: LoaderClock;
}

export function createTimedLoader<T>(
  fetch: (signal: AbortSignal) => Promise<T>,
  options: TimedLoaderOptions = {},
): TimedLoader<T> {
  const store = createStore<TimedLoadState<T>>({
    status: "idle",
    value: null,
    error: null,
    timedOut: false,
    errorStatus: null,
  });
  let controller: AbortController | null = null;

  async function load(): Promise<void> {
    controller?.abort();
    const request = new AbortController();
    controller = request;
    store.set({
      status: "loading",
      error: null,
      timedOut: false,
      errorStatus: null,
    });
    try {
      const value = await withDeadline(fetch, {
        ...options,
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      store.set({ status: "ready", value });
    } catch (error) {
      // Only an abandoned request is silent; the deadline is a failure the view shows (a
      // `LoaderTimeoutError`, never an `AbortError`, though the request was aborted for it).
      if (request.signal.aborted || isAbort(error)) return;
      store.set({
        status: "error",
        error: loaderErrorMessage(error),
        timedOut: isLoaderTimeout(error),
        errorStatus: isManagedApiError(error) ? error.status : 0,
      });
    } finally {
      if (controller === request) controller = null;
    }
  }

  return {
    store,
    load,
    retry: load,
    abort: () => {
      controller?.abort();
      controller = null;
    },
  };
}

export function useTimedLoader<T>(loader: TimedLoader<T>): TimedLoadState<T> {
  return useSyncExternalStore(
    loader.store.subscribe,
    loader.store.get,
    loader.store.get,
  );
}
