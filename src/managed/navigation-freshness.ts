/**
 * DG-338 (C2): when the navigation re-reads its expanded folders. A document moved, renamed,
 * created or deleted elsewhere (another tab, a colleague, an MCP client) must leave its old place
 * without a reload.
 *
 * - While the tab's change stream is down (switched off on the server, failing), every route
 *   change re-reads them, as before the stream.
 * - While it is up, a route change reads nothing. A `document.changed` event re-reads them
 *   instead: a second after the first event of a burst, and at most once every ten seconds, so
 *   a colleague's autosaves do not keep the listing busy. An idle page reads nothing.
 * - A stream that reopened without continuing from the tab's last position may have missed
 *   events: one re-read. Events heard while the tab is hidden re-read once it shows again.
 * - DG-339: while it is up, a fallback re-read runs when 60 s passed since the last re-read
 *   (or since the stream came up). A change that names no document the reader may read sends
 *   no event the navigation hears: a folder created, renamed or shared (`folder.policy.changed`
 *   is never delivered, owner decision 2026-11-12), a notice dropped while a sign-in moved the
 *   access clock. A hidden tab runs no fallback; it re-reads once when it shows again.
 * - The person's own saves are heard too (at most one re-read every ten seconds while they
 *   type). They are not skipped: a product or project file's save sets the title and folder
 *   name its `name` names (DG-260), which the navigation shows, and the page does not tell the
 *   navigation about it otherwise.
 *
 * React free; the stream, the page and the clock are injectable for tests.
 */
import type { ChangeStream, StreamPage } from "./change-stream";

/** The wait after the first event of a burst. */
export const NAV_EVENT_REFRESH_MS = 1_000;
/** The least time between two event-driven re-reads. */
export const NAV_EVENT_MIN_GAP_MS = 10_000;
/** DG-339: the longest time without a re-read while the stream is up and the tab visible. */
export const NAV_STREAM_FALLBACK_MS = 60_000;

export interface NavigationFreshness {
  /** The route changed: re-read only while the stream is down. */
  routeChanged(): void;
  stop(): void;
}

export function followNavigation({
  feed,
  revalidate,
  page = () =>
    typeof document === "undefined" ? null : (document as StreamPage),
  now = () => Date.now(),
  timers = {
    setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
    clearTimeout: (handle) =>
      globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
}: {
  feed: Pick<ChangeStream, "up" | "onStatus" | "on">;
  revalidate: () => void;
  page?: () => StreamPage | null;
  now?: () => number;
  timers?: {
    setTimeout(run: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
  };
}): NavigationFreshness {
  const bound = page();
  const visible = () => bound === null || bound.visibilityState !== "hidden";
  let timer: unknown = null;
  let fallback: unknown = null;
  let lastRun = Number.NEGATIVE_INFINITY;
  let missed = false;

  const clearFallback = () => {
    if (fallback !== null) timers.clearTimeout(fallback);
    fallback = null;
  };
  /** While the stream is up: the next fallback re-read, 60 s from now. */
  const armFallback = () => {
    clearFallback();
    if (!feed.up()) return;
    fallback = timers.setTimeout(() => {
      fallback = null;
      if (!feed.up()) return;
      if (timer !== null) return; // an event-driven re-read is already on its way
      run();
    }, NAV_STREAM_FALLBACK_MS);
  };
  const run = () => {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
    if (!visible()) {
      clearFallback();
      missed = true;
      return;
    }
    lastRun = now();
    revalidate();
    armFallback();
  };
  const changed = () => {
    if (timer !== null) return;
    const wait = Math.max(
      NAV_EVENT_REFRESH_MS,
      lastRun + NAV_EVENT_MIN_GAP_MS - now(),
    );
    timer = timers.setTimeout(run, wait);
  };
  const releaseEvents = feed.on("document.changed", changed);
  const releaseStatus = feed.onStatus((status) => {
    if (!status.up) {
      clearFallback();
      return;
    }
    armFallback();
    if (status.reopened && !status.resumed) changed();
  });
  const onVisibility = () => {
    if (!visible() || !missed) return;
    missed = false;
    changed();
  };
  bound?.addEventListener("visibilitychange", onVisibility);
  // Followed while the stream is already up: the fallback starts now.
  armFallback();

  return {
    routeChanged() {
      if (!feed.up()) revalidate();
    },
    stop() {
      if (timer !== null) timers.clearTimeout(timer);
      timer = null;
      clearFallback();
      releaseEvents();
      releaseStatus();
      bound?.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
