import type { CatalogLookup } from "../spec/dialect/catalog-refs";
/** Follow the mutable head through authorized reads; immutable history stays pinned. */
import { isManagedApiError, type ManagedClient } from "./client";
import { snapshotCatalog, snapshotComponentFiles } from "./component-files";
import type { EditingLoaded } from "./editing/managed-editing";
import type { ComponentFiles } from "../spec/compose/resolver";
import type { ChangeStream } from "./change-stream";

/**
 * DG-338 (C2, client freshness): an open document is re-read when the tab's change stream
 * (`change-stream.ts`) names it in a `document.changed` event, once per burst, and never on a
 * timer while the stream is up. While the stream is down (switched off on the server, failing,
 * or the tab hidden for a while) it is checked every 30 s instead, the cadence of the page's
 * other background reads; this replaces the one-second poll of 2026-10-22. Returning to the tab
 * or the window checks at once when the stream may have missed something (`resume`). A failed
 * check retries, doubling from 2 s up to 30 s while the stream is up.
 */
export const DOCUMENT_STREAM_DOWN_MS = 30_000;
export const DOCUMENT_RETRY_MS = 2_000;
export const DOCUMENT_REFRESH_MAX_RETRY_MS = 30_000;
/** Events arriving this close together are one re-read. */
export const DOCUMENT_EVENT_COALESCE_MS = 100;

/**
 * The wait before the next check after a successful one: none while the stream is up (the next
 * event asks), 30 s while it is down. The one place the open document's poll rate is chosen.
 * A hidden page checks nothing: `refresh` returns without scheduling the next check.
 */
export function refreshDelay(streamUp: boolean): number | null {
  return streamUp ? null : DOCUMENT_STREAM_DOWN_MS;
}

/** What the follower needs of the change stream (`ChangeStream`). */
export type DocumentChangeFeed = Pick<ChangeStream, "up" | "onStatus" | "on">;

/** No stream: the document is polled as when the stream is down. */
const NO_FEED: DocumentChangeFeed = {
  up: () => false,
  onStatus: () => () => {},
  on: () => () => {},
};

const refreshRequests = new Set<() => void>();

/**
 * Ask every open document to check its head now, not at its next scheduled check: this page
 * changed something the server writes into documents, as a folder move does when it rewrites
 * the `children` of the products it moves between (DG-257). An edit made right after it is then
 * based on the head the server wrote, not on the one before.
 */
export function requestDocumentRefresh(): void {
  for (const listener of [...refreshRequests]) listener();
}

/** Calls `listener` on every `requestDocumentRefresh`; returns its release. */
export function onDocumentRefreshRequest(listener: () => void): () => void {
  refreshRequests.add(listener);
  return () => {
    refreshRequests.delete(listener);
  };
}

export interface RefreshedDocument extends EditingLoaded {
  components: ComponentFiles;
  catalog: CatalogLookup;
  snapshotRevisionId?: string;
}

/**
 * One read at a time; unchanged heads never download YAML or recompile the canvas. A change is
 * any new document ETag: someone else's save, a rename, or this page's own save.
 */
export function followManagedDocument({
  id,
  client,
  current,
  apply,
  unavailable,
  feed = NO_FEED,
  visible = () => document.visibilityState !== "hidden",
}: {
  id: string;
  client: ManagedClient;
  current: () => RefreshedDocument | null;
  /** Returns `false` when the page could not take it now: it is read again soon. */
  apply: (loaded: RefreshedDocument, since: string) => boolean | void;
  unavailable: (error: unknown) => void;
  /** The tab's change stream; without one the document is polled every 30 s. */
  feed?: DocumentChangeFeed;
  visible?: () => boolean;
}) {
  let stopped = false;
  let running = false;
  let retry = DOCUMENT_RETRY_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let eventTimer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | null = null;
  // A check asked for while one was reading: the head may have moved after that read began.
  let again = false;
  // Something may have been missed: a check asked for while the tab was hidden or the page
  // showed no document, one that failed or was declined, or one still to follow the last.
  let missed = false;

  /**
   * The next check after this one, or none. A head the page declined is read again from 2 s,
   * doubling, whether or not the stream is up: nothing on the server failed.
   */
  function plan(failed: boolean, declined = false): number | null {
    if (!failed && !declined) {
      retry = DOCUMENT_RETRY_MS;
      return refreshDelay(feed.up());
    }
    if (!declined && !feed.up()) return DOCUMENT_STREAM_DOWN_MS;
    const wait = retry;
    retry = Math.min(retry * 2, DOCUMENT_REFRESH_MAX_RETRY_MS);
    return wait;
  }

  async function refresh() {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    clearTimeout(timer);
    timer = undefined;
    if (!visible()) {
      missed = true;
      return;
    }
    missed = false;
    running = true;
    let failed = false;
    let declined = false;
    controller = new AbortController();
    const signal = controller.signal;
    const timeout = setTimeout(() => controller?.abort(), 10_000);
    try {
      const before = current();
      if (!before) {
        missed = true;
        return;
      }
      const { value: document, etag } = await client.getDocument(id, signal);
      if (stopped || signal.aborted) return;
      const needsSnapshot =
        before.snapshotRevisionId !== undefined &&
        before.snapshotRevisionId !== document.headRevisionId;
      if (etag !== before.etag || needsSnapshot) {
        const changed = document.headRevisionId !== before.head.id;
        // Both name the document's head, so they are read together.
        const [head, snapshot] = await Promise.all([
          changed
            ? client.getRevision(id, document.headRevisionId, signal)
            : before.head,
          changed || needsSnapshot
            ? client.getRevisionSnapshot(id, document.headRevisionId, signal)
            : null,
        ]);
        const components =
          changed || needsSnapshot
            ? snapshotComponentFiles(snapshot)
            : before.components;
        const catalog =
          changed || needsSnapshot ? snapshotCatalog(snapshot) : before.catalog;
        if (
          !stopped &&
          !signal.aborted &&
          current()?.head.id === before.head.id &&
          apply(
            {
              document,
              etag,
              head,
              components,
              catalog,
              snapshotRevisionId: head.id,
            },
            before.head.id,
          ) === false
        ) {
          // The page could not take it yet (still showing the previous document, or saving):
          // read again soon. No event will ask again: this head's came already (DG-552).
          declined = true;
          missed = true;
        }
      }
    } catch (error) {
      if (stopped) return;
      if (isManagedApiError(error) && [401, 403, 404].includes(error.status)) {
        stopped = true;
        unavailable(error);
      } else {
        failed = true;
        missed = true;
      }
    } finally {
      clearTimeout(timeout);
      controller = null;
      running = false;
      if (again) missed = true;
      const next = again ? 0 : plan(failed, declined);
      again = false;
      if (!stopped && next !== null)
        timer = setTimeout(() => void refresh(), next);
    }
  }

  /** Events close together are one check; one arriving during a read checks again after it. */
  const onChanged = () => {
    if (stopped || eventTimer !== undefined) return;
    eventTimer = setTimeout(() => {
      eventTimer = undefined;
      void refresh();
    }, DOCUMENT_EVENT_COALESCE_MS);
  };
  const releaseEvents = feed.on("document.changed", (event) => {
    if (event.resourceId === id) onChanged();
  });
  const releaseStatus = feed.onStatus((status) => {
    if (stopped) return;
    if (status.up) {
      // Up: no timer. Check once when a change may have been missed: the stream did not continue
      // from this tab's last position, or a check is still owed (it failed or was declined, and
      // its timer is cleared here).
      if (!running) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (!status.resumed || missed) void refresh();
    } else if (!running && timer === undefined)
      timer = setTimeout(() => void refresh(), DOCUMENT_STREAM_DOWN_MS);
  });

  if (!feed.up())
    timer = setTimeout(() => void refresh(), DOCUMENT_STREAM_DOWN_MS);
  return {
    refresh,
    /**
     * The tab or window came back: check at once unless the stream is up and nothing was
     * missed (every change while it was shown arrived as an event).
     */
    resume() {
      if (!feed.up() || missed) void refresh();
    },
    /**
     * Ends the follower. Returns whether a check is still owed: one was asked for (a change
     * event, a read under way) and no read has succeeded since. That event will not come
     * again, so the document's next follower must check once when it starts. A document whose
     * access was refused owes nothing.
     */
    stop(): boolean {
      const owed = !stopped && (eventTimer !== undefined || running || missed);
      stopped = true;
      clearTimeout(timer);
      clearTimeout(eventTimer);
      releaseEvents();
      releaseStatus();
      controller?.abort();
      return owed;
    },
  };
}
