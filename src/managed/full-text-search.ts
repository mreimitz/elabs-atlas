/**
 * DG-111 step 6: the hosted data source of full-text search. The server (`GET /api/v1/search`)
 * authorizes every result and matches the same fields local search does (titles, node ids,
 * references, icons, descriptions), so the browser never filters what the caller may read: it
 * shows what the server returned. Sidebar search, Home search and the ⌘K palette share one
 * bounded request per query: at most `SEARCH_MAX_PAGES` pages of `SEARCH_PAGE_LIMIT`, debounced,
 * the previous query's request aborted, and recent answers cached for this page load.
 *
 * DG-284 (owner decision Q7, 2026-10-31): the palette also reads every title hit
 * (`titleOnly`, at most `TITLE_MAX_PAGES` pages), so the title tiers it ranks are complete even
 * when the whole search stopped at its page cap: a document whose title holds the query is
 * never lost behind content hits that come before it in id order.
 */
import { useEffect, useState } from "react";
import type { ManagedClient } from "./client";
import type { CommentSearchHit, SearchHit } from "./guards";
import { managedClient } from "./store";

export const SEARCH_PAGE_LIMIT = 50;
export const SEARCH_MAX_PAGES = 4;
/** DG-284: the most pages of title hits (each page matches titles only, so it is cheap). */
export const TITLE_MAX_PAGES = 10;
/** DG-284 (RS-24 §"Global search layout and ranking"): 150 ms before a remote search starts. */
export const SEARCH_DEBOUNCE_MS = 150;
const CACHE_LIMIT = 20;
const CACHE_MS = 30_000;

export interface HostedSearchResult {
  hits: readonly SearchHit[];
  /** DG-216: the comment threads the first page found (none from a server without them). */
  comments: readonly CommentSearchHit[];
  /** False when the page cap stopped the search before the server's last page. */
  complete: boolean;
}

/** DG-284: why a search has no answer. `unavailable`: the server said so (5xx). */
export type HostedSearchFailure = "unavailable" | "failed";

export interface HostedSearchState {
  /** The trimmed query these hits answer; `""` when idle. */
  query: string;
  hits: readonly SearchHit[];
  comments: readonly CommentSearchHit[];
  /** A request for the current query is in flight. */
  pending: boolean;
  complete: boolean;
  error: boolean;
  /** DG-284: what failed, when `error`. */
  failure?: HostedSearchFailure;
  /** DG-284: ask again (a failure is never cached). */
  retry: () => void;
}

/** The query as the server receives it, or `""` when there is nothing to search. */
export function searchText(query: string): string {
  const text = query.trim().replace(/\s+/g, " ");
  return [...text].length > 256 || text.split(" ").length > 16 ? "" : text;
}

/**
 * DG-284: whether `state`'s hits answer `query` as typed now. While a newer query is still
 * being answered the state keeps the older answer's hits; those must not be listed as matches
 * of the newer query (they may stay where the caller's own filter finds the words in them).
 */
export function answersQuery(state: HostedSearchState, query: string): boolean {
  return state.query === searchText(query);
}

/** Every page of one search, at most `maxPages`, each hit once. */
export async function searchHosted(
  client: Pick<ManagedClient, "searchDocuments">,
  query: string,
  signal?: AbortSignal,
  maxPages = SEARCH_MAX_PAGES,
  titleOnly = false,
): Promise<HostedSearchResult> {
  const hits = new Map<string, SearchHit>();
  let comments: readonly CommentSearchHit[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const result = await client.searchDocuments({
      query,
      ...(titleOnly ? { titleOnly: true } : {}),
      cursor,
      limit: SEARCH_PAGE_LIMIT,
      signal,
    });
    if (page === 0) comments = result.comments ?? [];
    for (const hit of result.items)
      if (!hits.has(hit.id)) hits.set(hit.id, hit);
    if (!result.nextCursor)
      return { hits: [...hits.values()], comments, complete: true };
    cursor = result.nextCursor;
  }
  return { hits: [...hits.values()], comments, complete: false };
}

/** DG-284 (Q7): every document whose title alone holds the query, at most `TITLE_MAX_PAGES`. */
export function searchHostedTitles(
  client: Pick<ManagedClient, "searchDocuments">,
  query: string,
  signal?: AbortSignal,
): Promise<HostedSearchResult> {
  return searchHosted(client, query, signal, TITLE_MAX_PAGES, true);
}

/**
 * DG-284: the title hits first (each once), then the whole search's other hits in its order;
 * the comments are the whole search's. Complete when both are.
 */
export function mergeTitleHits(
  titles: HostedSearchResult,
  all: HostedSearchResult,
): HostedSearchResult {
  const seen = new Set(titles.hits.map((hit) => hit.id));
  return {
    hits: [...titles.hits, ...all.hits.filter((hit) => !seen.has(hit.id))],
    comments: all.comments,
    complete: titles.complete && all.complete,
  };
}

export { hitMatch } from "./library-collections";

interface CachedSearch {
  at: number;
  result: Promise<HostedSearchResult>;
  controller: AbortController;
  /** Mounted searches waiting for this answer (sidebar, Home and palette share one). */
  users: number;
  settled: boolean;
}

const cache = new Map<string, CachedSearch>();

type Run = (
  client: Pick<ManagedClient, "searchDocuments">,
  query: string,
  signal: AbortSignal,
) => Promise<HostedSearchResult>;

function shareRun(
  key: string,
  query: string,
  client: Pick<ManagedClient, "searchDocuments">,
  run: Run,
): { result: Promise<HostedSearchResult>; release: () => void } {
  const now = Date.now();
  let entry = cache.get(key);
  if (!entry || now - entry.at >= CACHE_MS) {
    const controller = new AbortController();
    const created: CachedSearch = {
      at: now,
      controller,
      users: 0,
      settled: false,
      result: run(client, query, controller.signal),
    };
    created.result.then(
      () => {
        created.settled = true;
      },
      () => {
        created.settled = true;
        // A failure is not remembered: the next search asks again.
        if (cache.get(key) === created) cache.delete(key);
      },
    );
    cache.set(key, created);
    while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    entry = created;
  }
  const shared = entry;
  shared.users += 1;
  let released = false;
  return {
    result: shared.result,
    release() {
      if (released) return;
      released = true;
      shared.users -= 1;
      if (shared.users > 0 || shared.settled) return;
      if (cache.get(key) === shared) cache.delete(key);
      shared.controller.abort();
    },
  };
}

/**
 * One shared search for `query`: a recent answer, the request already in flight, or a new one.
 * `release` once the answer is no longer wanted: when no one else waits for an unsettled
 * request, it is aborted (a superseded keystroke stops paging) and forgotten.
 */
export function shareSearch(
  query: string,
  client: Pick<ManagedClient, "searchDocuments"> = managedClient(),
): { result: Promise<HostedSearchResult>; release: () => void } {
  return shareRun(query, query, client, (c, q, signal) =>
    searchHosted(c, q, signal),
  );
}

/** DG-284 (Q7): `shareSearch` for the title-only search, cached apart from the whole search. */
export function shareTitleSearch(
  query: string,
  client: Pick<ManagedClient, "searchDocuments"> = managedClient(),
): { result: Promise<HostedSearchResult>; release: () => void } {
  return shareRun(`\0title:${query}`, query, client, searchHostedTitles);
}

/** Test seam: forget cached answers (also after a sign-in change). */
export function resetHostedSearch(): void {
  for (const entry of cache.values())
    if (!entry.settled) entry.controller.abort();
  cache.clear();
}

const NO_RETRY = () => {};

const IDLE: HostedSearchState = {
  query: "",
  hits: [],
  comments: [],
  pending: false,
  complete: true,
  error: false,
  retry: NO_RETRY,
};

/** DG-284: a 5xx (or a 503 the gateway sent) is "unavailable", anything else "failed". */
function failureOf(error: unknown): HostedSearchFailure {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 500 ? "unavailable" : "failed";
}

type Share = (query: string) => {
  result: Promise<HostedSearchResult>;
  release: () => void;
};

function useShared(
  query: string,
  enabled: boolean,
  share: Share,
): HostedSearchState {
  const text = enabled ? searchText(query) : "";
  const [state, setState] = useState<HostedSearchState>(IDLE);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!text) {
      setState(IDLE);
      return;
    }
    let live = true;
    let release: (() => void) | undefined;
    const retry = () => setAttempt((n) => n + 1);
    setState((prev) => ({
      ...prev,
      pending: true,
      error: false,
      failure: undefined,
      retry,
    }));
    const timer = window.setTimeout(() => {
      const search = share(text);
      release = search.release;
      search.result.then(
        (result) => {
          if (live)
            setState({
              query: text,
              hits: result.hits,
              comments: result.comments,
              complete: result.complete,
              pending: false,
              error: false,
              retry,
            });
        },
        (error: unknown) => {
          if (live)
            setState({
              query: text,
              hits: [],
              comments: [],
              complete: false,
              pending: false,
              error: true,
              failure: failureOf(error),
              retry,
            });
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
      // A superseded query stops paging unless another view still waits for it.
      release?.();
    };
    // `share` is a module function: stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, attempt]);
  return text ? state : IDLE;
}

/** The server's hits for `query` while `enabled`; idle (no request) otherwise. */
export function useHostedSearch(
  query: string,
  enabled: boolean,
): HostedSearchState {
  return useShared(query, enabled, shareSearch);
}

/** DG-284 (Q7): the server's title-only hits for `query` while `enabled`. */
export function useHostedTitleSearch(
  query: string,
  enabled: boolean,
): HostedSearchState {
  return useShared(query, enabled, shareTitleSearch);
}
