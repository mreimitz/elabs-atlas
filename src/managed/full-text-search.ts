/**
 * DG-111 step 6: the hosted data source of full-text search. The server (`GET /api/v1/search`)
 * authorizes every result and matches the same fields local search does (titles, node ids,
 * references, icons, descriptions), so the browser never filters what the caller may read: it
 * shows what the server returned. `searchHosted` reads a bounded number of pages of one query for
 * the pickers. DG-482: the search window reads one ranked answer (`useFindAnswer`); the Home
 * library filter and the explorer's tree filter read the same answer (`useFilterHits`).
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

export interface HostedSearchResult {
  hits: readonly SearchHit[];
  /** DG-216: the comment threads the first page found (none from a server without them). */
  comments: readonly CommentSearchHit[];
  /** False when the page cap stopped the search before the server's last page. */
  complete: boolean;
}

/** DG-284: why a search has no answer. `unavailable`: the server said so (5xx). */
export type HostedSearchFailure = "unavailable" | "failed";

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

const NO_RETRY = () => {};

/** DG-284: a 5xx (or a 503 the gateway sent) is "unavailable", anything else "failed". */
function failureOf(error: unknown): HostedSearchFailure {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 500 ? "unavailable" : "failed";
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
  /** DG-483: "In": only this area (`undefined`: everywhere). */
  area?: "public" | "shared" | "personal";
  /** DG-483: the tags chosen; an asset must carry every one. */
  tags?: readonly string[];
  /** DG-483: which date the range and "Newest first" read. */
  dateField?: "updated" | "created";
  /** DG-483: the range, RFC 3339 and inclusive; `null` or absent is open. */
  from?: string | null;
  to?: string | null;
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
    ...(request.area ? { area: request.area } : {}),
    ...(request.tags?.length ? { tags: [...request.tags] } : {}),
    // The date field matters only once something reads it (a range, or the newest-first order),
    // so switching the timeline's Updated and Created alone asks nothing.
    ...(request.dateField && (request.from || request.to || request.newestFirst)
      ? { dateField: request.dateField }
      : {}),
    ...(request.from ? { from: request.from } : {}),
    ...(request.to ? { to: request.to } : {}),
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
  const { titlesOnly, newestFirst, literal, area } = request;
  const from = request.from ?? undefined;
  const to = request.to ?? undefined;
  // As in `findOptions`: the date field changes the request only while something reads it.
  const dateField = from || to || newestFirst ? request.dateField : undefined;
  // The list of tags is compared by value: a new array of the same tags asks nothing.
  const tagsKey = (request.tags ?? []).join("\n");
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
            ...findOptions({
              text,
              titlesOnly,
              newestFirst,
              literal,
              area,
              tags: tagsKey ? tagsKey.split("\n") : undefined,
              dateField,
              from,
              to,
            }),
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
          ...findOptions({
            text,
            titlesOnly,
            newestFirst,
            literal,
            area,
            tags: tagsKey ? tagsKey.split("\n") : undefined,
            dateField,
            from,
            to,
          }),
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
  }, [
    text,
    titlesOnly,
    newestFirst,
    literal,
    area,
    tagsKey,
    dateField,
    from,
    to,
    attempt,
  ]);
  return text ? state : FIND_IDLE;
}

/**
 * DG-482 (owner decision 2026-12-01, "Filter in place"): the hits the Home library filter and
 * the explorer's tree filter narrow their list by. They ask the search window's own question (the
 * same `useFindAnswer` request, objective find) and take its hits in its order, so the filters and
 * the search window always agree. `null` while the answer for `query` is pending or failed, or
 * when there is nothing to ask: the caller's loaded titles stand in then. `pages` follows the
 * answer's next pages (Home lists up to four pages of 50, the tree one); a page that fails is
 * counted, so a failure is never asked for without end.
 */
export function useFilterHits(
  query: string,
  enabled: boolean,
  {
    pages = 1,
    client,
  }: {
    pages?: number;
    client?: Pick<ManagedClient, "searchDocuments">;
  } = {},
): readonly SearchHit[] | null {
  const text = enabled ? searchText(query) : "";
  const find = useFindAnswer(
    { text, titlesOnly: false, newestFirst: false, literal: false },
    enabled,
    client,
  );
  const asked = useRef({ text: "", more: 0 });
  const { answer, pending, failure, hasMore, loadingMore, loadMore } = find;
  useEffect(() => {
    if (!answer || pending || failure) {
      asked.current = { text: "", more: 0 };
      return;
    }
    if (asked.current.text !== find.text)
      asked.current = { text: find.text, more: 0 };
    if (!hasMore || loadingMore || asked.current.more >= pages - 1) return;
    asked.current.more += 1;
    loadMore();
  }, [
    answer,
    pending,
    failure,
    hasMore,
    loadingMore,
    loadMore,
    find.text,
    pages,
  ]);
  // The answer is for `find.text`: on the render a new query arrives it still holds the old one.
  return text && find.text === text && answer && !pending && !failure
    ? answer.items
    : null;
}
