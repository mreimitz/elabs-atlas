/**
 * DG-338 (RS-28 §5.6, "remember answers"): the hosted pages' query cache. A product or project
 * page, and the reads its sections make, keep their last answer here, so returning to a page
 * paints it at once from memory and asks the server again in the background
 * (stale-while-revalidate). The cache is TanStack Query (the concept's call); the navigation
 * store (`store.ts`) is not on it and keeps its own reads.
 *
 * - A read whose answer carries an ETag revalidates with `If-None-Match`; the server's 304 keeps
 *   what the cache holds (`revalidate`). No route is assumed to answer 304: a route that ignores
 *   the header answers 200 and the new answer replaces the old.
 * - A refusal (401, 403, 404, 410) is never kept as data and never hides behind an older answer:
 *   it empties that entry, so the page shows its failure and a later read starts afresh.
 * - Another failure (the network, a 5xx) keeps the answer the page already shows.
 * - In memory only, for one signed-in account: a change of account, a sign-out and a session that
 *   ended empty the whole cache; so does a new managed client (`configureManaged`).
 * - Reads are not retried by themselves and not repeated on window focus: a failed read offers
 *   Retry as before, and freshness is the pages' own concern (DG-338's stream and pollers).
 *
 * The hooks pass the one client explicitly, so a page drawn outside the provider (a test, a
 * separately mounted root) reads the same cache.
 */
import {
  createElement,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import {
  QueryCache,
  QueryClient,
  QueryClientProvider,
  timeoutManager,
  useQuery,
  type QueryKey,
} from "@tanstack/react-query";
import { onStorageAccount } from "./account-storage";
import { ManagedApiError } from "./client";
import { onSessionEnded } from "./session-end";

/** How long an answer no page shows is kept before it is dropped. */
export const PAGE_CACHE_KEEP_MS = 30 * 60_000;

const REFUSED = new Set([401, 403, 404, 410]);

/** A refused read: the caller may not (or no longer) see it, or it is gone. */
export function isRefusal(error: unknown): boolean {
  return error instanceof ManagedApiError && REFUSED.has(error.status);
}

/** What the cache holds for one read: the answer and its version, when the server sent one. */
export interface Held<T> {
  value: T;
  etag: string | null;
}

/**
 * The cache's own timers (an unshown answer leaves after `PAGE_CACHE_KEEP_MS`) never hold a
 * Node process open: a test that drew a page still exits. A browser's timers have no `unref`
 * and are unchanged. Set before any client is made, as the library asks.
 */
const unref = <T>(timer: T): T => {
  (timer as { unref?: () => void }).unref?.();
  return timer;
};
timeoutManager.setTimeoutProvider({
  setTimeout: (callback, delay) =>
    unref(globalThis.setTimeout(callback, delay)),
  clearTimeout: (timer) => globalThis.clearTimeout(timer),
  setInterval: (callback, delay) =>
    unref(globalThis.setInterval(callback, delay)),
  clearInterval: (timer) => globalThis.clearInterval(timer),
});

export function createPageCache(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        // A refusal leaves nothing behind that a later page could show.
        if (isRefusal(error))
          query.setState({ data: undefined, dataUpdatedAt: 0 });
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 0,
        gcTime: PAGE_CACHE_KEEP_MS,
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
      },
    },
  });
}

let shared: QueryClient | null = null;

/** The one page cache of this tab. */
export function pageCache(): QueryClient {
  shared ??= createPageCache();
  return shared;
}

/** Every remembered answer leaves (another account, sign-out, a new client). */
export function clearPageCache(): void {
  shared?.clear();
}

onStorageAccount(clearPageCache);
onSessionEnded(clearPageCache);

/** The hosted app's root: the page cache for every page below it. */
export function PageCacheProvider({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: pageCache() }, children);
}

export interface PageRead<T> {
  /** The whole read. */
  read: (signal: AbortSignal) => Promise<T>;
  /** The read under `If-None-Match: etag`; `null` is the server's 304 (unchanged). */
  readIfChanged?: (etag: string, signal: AbortSignal) => Promise<T | null>;
  /** The answer's version, sent back as `If-None-Match` next time. */
  etagOf?: (value: T) => string | null;
}

/**
 * One read for `key`: conditional when the cache holds a versioned answer and the route can be
 * asked conditionally, whole otherwise. A 304 answers what the cache holds, unchanged.
 */
export async function revalidate<T>(
  cache: QueryClient,
  key: QueryKey,
  read: PageRead<T>,
  signal: AbortSignal,
): Promise<Held<T>> {
  const held = cache.getQueryData<Held<T>>(key);
  if (held?.etag && read.readIfChanged) {
    const fresh = await read.readIfChanged(held.etag, signal);
    if (fresh === null) return held;
    return { value: fresh, etag: read.etagOf?.(fresh) ?? null };
  }
  const value = await read.read(signal);
  return { value, etag: read.etagOf?.(value) ?? null };
}

/** Waits `ms` (at once for 0), or rejects when `signal` aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

export type PageReadState<T> =
  { kind: "loading" } | { kind: "failed" } | { kind: "ready"; value: T };

/**
 * A page read through the cache. `key` null reads nothing (loading). `version` names what the
 * answer depends on beyond the key (a new head revision, a changed reference): when it changes
 * for the same key, the read is asked again while the page keeps what it shows. `delayMs`
 * pauses each read: `"always"` before every read, `"revalidate"` only when an answer is held
 * (the first read of an empty entry starts at once).
 */
export function usePageRead<T>(
  key: QueryKey | null,
  read: PageRead<T>,
  {
    version = "",
    delayMs = 0,
    delay = "revalidate",
  }: {
    version?: string;
    delayMs?: number;
    delay?: "always" | "revalidate";
  } = {},
): {
  state: PageReadState<T>;
  retry: () => void;
  replace: (value: T) => void;
} {
  const cache = pageCache();
  const latest = useRef(read);
  latest.current = read;
  const query = useQuery(
    {
      queryKey: key ?? ["page-cache", "none"],
      enabled: key !== null,
      queryFn: async ({ queryKey, signal }) => {
        const held = cache.getQueryData<Held<T>>(queryKey) !== undefined;
        await pause(delay === "always" || held ? delayMs : 0, signal);
        return revalidate(cache, queryKey, latest.current, signal);
      },
    },
    cache,
  );
  const { refetch } = query;
  const seen = useRef<{ key: string; version: string } | null>(null);
  const keyText = key === null ? null : JSON.stringify(key);
  useEffect(() => {
    if (keyText === null) return;
    const previous = seen.current;
    seen.current = { key: keyText, version };
    // The mount (or a new key) reads by itself; only a new version of the same key asks again.
    if (previous?.key === keyText && previous.version !== version)
      void refetch();
  }, [keyText, version, refetch]);
  const data = key === null ? undefined : query.data;
  const state: PageReadState<T> =
    data !== undefined
      ? { kind: "ready", value: data.value }
      : key !== null && query.status === "error"
        ? { kind: "failed" }
        : { kind: "loading" };
  const retry = useCallback(() => {
    if (keyText !== null) void refetch();
  }, [keyText, refetch]);
  const replace = useCallback(
    (value: T) => {
      if (keyText !== null)
        cache.setQueryData<Held<T>>(JSON.parse(keyText) as QueryKey, {
          value,
          etag: latest.current.etagOf?.(value) ?? null,
        });
    },
    [keyText, cache],
  );
  return { state, retry, replace };
}
