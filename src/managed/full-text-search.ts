/**
 * DG-111 step 6: the hosted data source of full-text search. The server (`GET /api/v1/search`)
 * authorizes every result and matches the same fields local search does (titles, node ids,
 * references, icons, descriptions), so the browser never filters what the caller may read: it
 * shows what the server returned. Sidebar search and Home search share one
 * bounded request per query: at most `SEARCH_MAX_PAGES` pages of `SEARCH_PAGE_LIMIT`, debounced,
 * the previous query's request aborted, and recent answers cached for this page load.
 */
import { useEffect, useRef, useState } from "react";
import type { ManagedClient } from "./client";
import type {
  CommentSearchHit,
  SearchHit,
  SearchPageWithComments,
} from "./guards";
import { managedClient } from "./store";

export const SEARCH_PAGE_LIMIT = 50;
export const SEARCH_MAX_PAGES = 4;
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

/** Every page of one search, at most `maxPages`, each hit once. */
export async function searchHosted(
  client: Pick<ManagedClient, "searchDocuments">,
  query: string,
  signal?: AbortSignal,
  maxPages = SEARCH_MAX_PAGES,
): Promise<HostedSearchResult> {
  const hits = new Map<string, SearchHit>();
  let comments: readonly CommentSearchHit[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const result = await client.searchDocuments({
      query,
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

// ── DG-482: the search modal's one answer ─────────────────────────────────────────────────

/** RS-38 contract 4, section 12: the modal waits 60 ms after the last key. */
export const FIND_DEBOUNCE_MS = 60;
/** The most hits a page of the ranked answer holds. */
export const FIND_PAGE_LIMIT = 50;

/**
 * What a question asks of the server. Only these change the request: the kind tabs and the
 * time lens read the answer already loaded (`counts`, `timeline`), they never ask again.
 */
export interface FindRequest {
  text: string;
  /** "Titles only": the named matches (tiers 0 to 2) only. */
  titlesOnly: boolean;
  /** "Newest first": ordered by the date, not by rank. */
  newestFirst: boolean;
  /** The typed words as they are, after the person refused the correction. */
  literal: boolean;
}

export interface FindState {
  /** The question (trimmed) this answer is for; `""` before any. */
  text: string;
  /** The answer to `text`: the previous one stays on screen while the next is awaited. */
  answer: SearchPageWithComments | null;
  /** A request is in flight (the older answer stays drawn at full strength). */
  pending: boolean;
  /** A next page is being read. */
  loadingMore: boolean;
  /** More hits follow the loaded ones. */
  hasMore: boolean;
  failure?: HostedSearchFailure;
  /** Ask the same question again (a failure is never cached). */
  retry: () => void;
  /** Read the next page and append it. */
  loadMore: () => void;
}

const FIND_IDLE: FindState = {
  text: "",
  answer: null,
  pending: false,
  loadingMore: false,
  hasMore: false,
  retry: NO_RETRY,
  loadMore: NO_RETRY,
};

/** The arguments of one request of the question: objective `find` (the route's default). */
export function findOptions(request: FindRequest) {
  return {
    query: request.text,
    objective: "find" as const,
    typing: true,
    limit: FIND_PAGE_LIMIT,
    ...(request.titlesOnly ? { titleOnly: true } : {}),
    ...(request.newestFirst ? { sort: "updated" as const } : {}),
    ...(request.literal ? { literal: true } : {}),
  };
}

/**
 * The modal's answer: one request per question, sent 60 ms after the last change; a newer
 * question aborts the older request, and its late answer is dropped. Idle (no request) while
 * `enabled` is false or the question is empty. Nothing is cached across questions.
 */
export function useFindAnswer(
  request: FindRequest,
  enabled: boolean,
  client: Pick<ManagedClient, "searchDocuments"> = managedClient(),
): FindState {
  const text = enabled ? searchText(request.text) : "";
  const { titlesOnly, newestFirst, literal } = request;
  const [state, setState] = useState<FindState>(FIND_IDLE);
  const [attempt, setAttempt] = useState(0);
  const cursor = useRef<string | null>(null);
  const live = useRef(0);
  useEffect(() => {
    const mine = ++live.current;
    if (!text) {
      cursor.current = null;
      setState(FIND_IDLE);
      return;
    }
    const abort = new AbortController();
    const retry = () => setAttempt((n) => n + 1);
    setState((prev) => ({
      ...prev,
      pending: true,
      loadingMore: false,
      failure: undefined,
      retry,
    }));
    const timer = window.setTimeout(() => {
      const loadMore = () => {
        const next = cursor.current;
        if (!next || live.current !== mine) return;
        cursor.current = null;
        setState((prev) => ({ ...prev, loadingMore: true }));
        client
          .searchDocuments({
            ...findOptions({ text, titlesOnly, newestFirst, literal }),
            cursor: next,
            signal: abort.signal,
          })
          .then(
            (page) => {
              if (live.current !== mine) return;
              cursor.current = page.nextCursor;
              setState((prev) => {
                const seen = new Set(prev.answer?.items.map((h) => h.id));
                return {
                  ...prev,
                  loadingMore: false,
                  hasMore: page.nextCursor !== null,
                  answer: prev.answer && {
                    ...prev.answer,
                    items: [
                      ...prev.answer.items,
                      ...page.items.filter((hit) => !seen.has(hit.id)),
                    ],
                    nextCursor: page.nextCursor,
                  },
                };
              });
            },
            () => {
              if (live.current !== mine) return;
              cursor.current = next;
              setState((prev) => ({ ...prev, loadingMore: false }));
            },
          );
      };
      client
        .searchDocuments({
          ...findOptions({ text, titlesOnly, newestFirst, literal }),
          signal: abort.signal,
        })
        .then(
          (answer) => {
            if (live.current !== mine) return;
            cursor.current = answer.nextCursor;
            setState((prev) => ({
              ...prev,
              text,
              answer,
              pending: false,
              hasMore: answer.nextCursor !== null,
              failure: undefined,
              retry,
              loadMore: () => loadMore(),
            }));
          },
          (error: unknown) => {
            if (live.current !== mine) return;
            cursor.current = null;
            setState((prev) => ({
              ...prev,
              text,
              answer: null,
              pending: false,
              hasMore: false,
              failure: failureOf(error),
              retry,
            }));
          },
        );
    }, FIND_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      // A newer question stops the older request; its answer is not drawn.
      abort.abort();
    };
    // `client` is a module seam: stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, titlesOnly, newestFirst, literal, attempt]);
  return text ? state : FIND_IDLE;
}
