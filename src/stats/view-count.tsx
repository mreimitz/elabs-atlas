/**
 * DG-217: the quiet "eye N" on Home cards and Explorer rows: how often the document was viewed
 * in the last 30 days (people and MCP reads; an owner's views of their own draft never count).
 *
 * One request per screen: the screen wraps its list in a `ViewCountScope`; every card or row
 * names its document (`useViewCount`), the scope collects the ids for one short moment and asks
 * DG-205's batch route once (`GET /api/v1/stats/views`, at most 100 ids a request, so a longer
 * list is split into as few requests as that allows). There is no request per card. An id the
 * scope has asked for is never asked again while the screen is shown; ids that appear later
 * (a page loaded further down) are collected into one more request of their own.
 *
 * Without a scope, or for an id the server leaves out (the person may not open it), or after a
 * failed read, no count is shown: the count is a hint, never an error.
 */
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Eye } from "lucide-react";
import { isAbort } from "../managed/client";
import { statsClient } from "./stats-client";
import {
  numberLabel,
  STATS_LABELS,
  VIEW_BATCH_LIMIT,
  type ViewCountBatch,
} from "./stats-model";

/** How long the scope waits for the rest of a screen's ids before it asks. */
export const VIEW_COUNT_COLLECT_MS = 40;

export interface ViewCountClock {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const systemClock: ViewCountClock = {
  setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: (handle) =>
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface ViewCountLoaderOptions {
  /** One batch read; `documentIds` holds 1 to `VIEW_BATCH_LIMIT` ids. */
  fetch: (
    documentIds: readonly string[],
    signal: AbortSignal,
  ) => Promise<ViewCountBatch>;
  collectMs?: number;
  clock?: ViewCountClock;
}

export interface ViewCountLoader {
  /** Names an id the screen shows; it is asked for with the rest of the screen's ids. */
  want(documentId: string): void;
  /** The 30-day count; `undefined` until known, `null` when there is none to show. */
  get(documentId: string): number | null | undefined;
  subscribe(listener: () => void): () => void;
  /** Stops waiting and abandons the reads in flight; ids not answered may be asked again. */
  reset(): void;
}

/** Splits ids into requests of at most `VIEW_BATCH_LIMIT`. */
export function viewCountBatches(ids: readonly string[]): string[][] {
  const batches: string[][] = [];
  for (let start = 0; start < ids.length; start += VIEW_BATCH_LIMIT)
    batches.push(ids.slice(start, start + VIEW_BATCH_LIMIT));
  return batches;
}

export function createViewCountLoader({
  fetch,
  collectMs = VIEW_COUNT_COLLECT_MS,
  clock = systemClock,
}: ViewCountLoaderOptions): ViewCountLoader {
  const counts = new Map<string, number | null>();
  /** Asked for and not yet answered. */
  const asked = new Set<string>();
  /** Named, waiting for the next request. */
  const pending = new Set<string>();
  const listeners = new Set<() => void>();
  const inFlight = new Set<AbortController>();
  let timer: unknown = null;

  const notify = () => {
    for (const listener of listeners) listener();
  };

  async function ask(ids: string[]): Promise<void> {
    const controller = new AbortController();
    inFlight.add(controller);
    try {
      const batch = await fetch(ids, controller.signal);
      if (controller.signal.aborted) return;
      const answered = new Map(
        batch.items.map((item) => [item.documentId, item.total]),
      );
      for (const id of ids) counts.set(id, answered.get(id) ?? null);
    } catch (error) {
      if (controller.signal.aborted || isAbort(error)) return;
      // A hint, never an error: no count, and no second request for these ids.
      for (const id of ids) counts.set(id, null);
    } finally {
      inFlight.delete(controller);
      for (const id of ids) asked.delete(id);
    }
    notify();
  }

  function flush(): void {
    timer = null;
    const ids = [...pending];
    pending.clear();
    for (const id of ids) asked.add(id);
    for (const batch of viewCountBatches(ids)) void ask(batch);
  }

  return {
    want(documentId) {
      if (
        !documentId ||
        counts.has(documentId) ||
        asked.has(documentId) ||
        pending.has(documentId)
      )
        return;
      pending.add(documentId);
      timer ??= clock.setTimeout(flush, collectMs);
    },
    get: (documentId) => counts.get(documentId),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset() {
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
      pending.clear();
      for (const controller of inFlight) controller.abort();
      inFlight.clear();
      asked.clear();
    },
  };
}

/** The id a listed item is counted under: documents only (folders, catalog and Media have none). */
export function documentIdOf(item: {
  kind: string;
  id: string;
}): string | null {
  return item.kind === "document" ? item.id : null;
}

const ViewCountContext = createContext<ViewCountLoader | null>(null);

/** One screen's counts: every `ViewCount` inside it is fetched with the others. */
export function ViewCountScope({
  children,
  loader: given,
}: {
  children: ReactNode;
  /** Tests pass their own; the page uses the statistics client. */
  loader?: ViewCountLoader;
}) {
  const [loader] = useState(
    () =>
      given ??
      createViewCountLoader({
        fetch: (ids, signal) => statsClient().viewCounts(ids, signal),
      }),
  );
  useEffect(() => () => loader.reset(), [loader]);
  return (
    <ViewCountContext.Provider value={loader}>
      {children}
    </ViewCountContext.Provider>
  );
}

const NONE = () => () => {};
const UNKNOWN = () => undefined;

/** The document's 30-day count within the screen's scope (`undefined`: not known yet). */
export function useViewCount(
  documentId: string | null,
): number | null | undefined {
  const loader = useContext(ViewCountContext);
  useEffect(() => {
    if (loader && documentId) loader.want(documentId);
  }, [loader, documentId]);
  return useSyncExternalStore(
    loader?.subscribe ?? NONE,
    loader && documentId ? () => loader.get(documentId) : UNKNOWN,
    UNKNOWN,
  );
}

/**
 * The count itself: an eye and the number, read out as "12 views in the last 30 days". Nothing
 * while unknown or when there is none. `separator` puts the meta line's " · " before it.
 */
export function ViewCount({
  documentId,
  separator = false,
}: {
  documentId: string | null;
  separator?: boolean;
}) {
  const count = useViewCount(documentId);
  if (count === undefined || count === null) return null;
  return (
    <>
      {separator ? <span aria-hidden="true">{" · "}</span> : null}
      <span
        data-slot="view-count"
        data-view-count={count}
        title={STATS_LABELS.viewCount(count)}
        className="inline-flex items-center gap-0.5 align-bottom tabular-nums whitespace-nowrap"
      >
        <Eye aria-hidden="true" className="size-3 shrink-0" />
        <span aria-hidden="true">{numberLabel(count)}</span>
        <span className="sr-only">{STATS_LABELS.viewCount(count)}</span>
      </span>
    </>
  );
}
