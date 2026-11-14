/**
 * DG-338: one poll cadence for the browser's background reads (the inbox count, comments, the
 * design state and the catalog revision). Registered tasks run every `SHARED_POLL_MS` while the
 * page is visible and none while it is hidden; when the page shows again each task runs once at
 * once and the cadence resumes. A task never overlaps itself: a round that is still reading
 * makes the next one wait. React free; the clock and the page are injectable for tests.
 *
 * DG-339 (pollers retired): the cadence follows the tab's change stream (`follow`, wired in
 * `src/managed/tab-change-stream.ts`). While the stream is up, a task runs when a change event
 * it registered for arrives (`wake`; events close together are one read, and one arriving
 * while the task reads runs it once more afterwards), and the timer only runs a fallback round
 * every `STREAM_FALLBACK_POLL_MS` (60 s). The fallback catches what no event announces: inbox
 * rows a cascade deleted, a default design that fell back to the built-in one, a notice the
 * server dropped while a sign-in moved the access clock, a comment reader who reads only the
 * publication. While the stream is down (switched off, failing, no stream on this page) the
 * timer runs every 30 s as before. A stream that reopened without resuming may have missed
 * events: one round at once.
 *
 * A task that throws or rejects is reported (`onError`, the console by default) and runs again
 * at the next tick; the cadence never stops for it.
 *
 * Out of scope here: the open document's own re-read (`document-refresh.ts`, the change stream),
 * the lock lease, presence and the presenter channel.
 */
import type {
  ChangeEvents,
  ChangeEventType,
  ChangeStream,
} from "../managed/change-stream";

/** How often a visible page asks the server for the four kinds of data above, stream down. */
export const SHARED_POLL_MS = 30_000;
/** How often it asks while the change stream is up and events drive the reads. */
export const STREAM_FALLBACK_POLL_MS = 60_000;
/** Events of one task arriving this close together are one read. */
export const POLL_EVENT_COALESCE_MS = 250;

/** What the cadence needs of the tab's change stream. */
export type PollFeed = Pick<ChangeStream, "up" | "onStatus" | "on">;

/** A change event that runs a task at once: its type, and optionally which of them. */
export type PollWake = {
  [K in ChangeEventType]: {
    type: K;
    when?: (event: ChangeEvents[K]) => boolean;
  };
}[ChangeEventType];

export interface PollPage {
  visibilityState: DocumentVisibilityState;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

export interface PollTimers {
  setInterval(run: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
  /** For the event coalescing; the global one when left out. */
  setTimeout?(run: () => void, ms: number): unknown;
  clearTimeout?(handle: unknown): void;
}

export interface PollCadence {
  /**
   * Runs `task` on the cadence until the returned release is called; with `wake`, also when one
   * of those change events arrives on the followed stream.
   */
  register(
    task: () => void | Promise<unknown>,
    options?: { wake?: readonly PollWake[] },
  ): () => void;
  /** Follows the tab's change stream (one at a time); returns the release. */
  follow(feed: PollFeed): () => void;
}

/** A browser's timers have no `unref`; in Node a waiting wake never holds the process open. */
const unref = <T>(timer: T): T => {
  (timer as { unref?: () => void }).unref?.();
  return timer;
};

export function createPollCadence({
  interval = SHARED_POLL_MS,
  fallbackInterval = STREAM_FALLBACK_POLL_MS,
  page = () =>
    typeof document === "undefined" ? null : (document as PollPage),
  timers: given = {
    setInterval: (run, ms) => globalThis.setInterval(run, ms),
    clearInterval: (handle) =>
      globalThis.clearInterval(handle as ReturnType<typeof setInterval>),
  },
  onError = (error) => console.warn("[DG-338] a background read failed", error),
}: {
  /** The cadence while the stream is down. */
  interval?: number;
  /** The cadence while the stream is up. */
  fallbackInterval?: number;
  /** Resolved when the first task registers, so a page that appears later is still found. */
  page?: () => PollPage | null;
  timers?: PollTimers;
  /** A task failed; the cadence goes on. */
  onError?: (error: unknown) => void;
} = {}): PollCadence {
  const timers = {
    setTimeout: (run: () => void, ms: number) =>
      unref(globalThis.setTimeout(run, ms)),
    clearTimeout: (handle: unknown) =>
      globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
    ...given,
  };
  interface Entry {
    task: () => void | Promise<unknown>;
    wake: readonly PollWake[];
    running: boolean;
    /** An event arrived while the task was reading: run it once more when it ends. */
    again: boolean;
    /** The coalescing wait of an event, or null. */
    wakeTimer: unknown;
    /** The listeners on the followed stream. */
    off: (() => void)[];
  }
  const entries = new Set<Entry>();
  let bound: PollPage | null = null;
  let timer: unknown = null;
  /** The interval the running timer was started with. */
  let timerMs = 0;
  let feed: PollFeed | null = null;
  let releaseStatus: (() => void) | null = null;

  const visible = () => bound !== null && bound.visibilityState === "visible";
  const currentInterval = () => (feed?.up() ? fallbackInterval : interval);

  function run(entry: Entry) {
    if (entry.running) return;
    entry.running = true;
    entry.again = false;
    const done = () => {
      entry.running = false;
      if (entry.again && entries.has(entry)) {
        entry.again = false;
        if (visible()) run(entry);
      }
    };
    const failed = (error: unknown) => {
      done();
      try {
        onError(error);
      } catch {
        // A failing report never stops the cadence.
      }
    };
    try {
      const result = entry.task();
      if (result && typeof (result as Promise<unknown>).then === "function")
        (result as Promise<unknown>).then(done, failed);
      else done();
    } catch (error) {
      failed(error);
    }
  }
  const round = () => {
    if (!visible()) return;
    for (const entry of [...entries]) run(entry);
  };
  const startTimer = () => {
    if (timer !== null) return;
    timerMs = currentInterval();
    timer = timers.setInterval(round, timerMs);
  };
  const stopTimer = () => {
    if (timer === null) return;
    timers.clearInterval(timer);
    timer = null;
  };
  /** The stream went up or down: the timer takes the matching interval. */
  const retime = () => {
    if (timer === null || timerMs === currentInterval()) return;
    stopTimer();
    startTimer();
  };
  const onVisibility = () => {
    if (visible()) {
      stopTimer();
      startTimer();
      round();
    } else stopTimer();
  };

  /** A change event for `entry`: one read shortly, never while hidden (showing reads anyway). */
  function woken(entry: Entry) {
    if (!entries.has(entry) || entry.wakeTimer !== null) return;
    entry.wakeTimer = timers.setTimeout(() => {
      entry.wakeTimer = null;
      if (!entries.has(entry) || !visible()) return;
      if (entry.running) entry.again = true;
      else run(entry);
    }, POLL_EVENT_COALESCE_MS);
  }
  function listen(entry: Entry) {
    if (feed === null) return;
    const on = feed.on.bind(feed) as (
      type: ChangeEventType,
      listener: (event: never) => void,
    ) => () => void;
    for (const wake of entry.wake) {
      const when = wake.when as ((event: never) => boolean) | undefined;
      entry.off.push(
        on(wake.type, (event: never) => {
          if (!when || when(event)) woken(entry);
        }),
      );
    }
  }
  function unlisten(entry: Entry) {
    for (const off of entry.off.splice(0)) off();
    if (entry.wakeTimer !== null) {
      timers.clearTimeout(entry.wakeTimer);
      entry.wakeTimer = null;
    }
  }

  return {
    register(task, { wake = [] } = {}) {
      const entry: Entry = {
        task,
        wake,
        running: false,
        again: false,
        wakeTimer: null,
        off: [],
      };
      entries.add(entry);
      listen(entry);
      if (entries.size === 1) {
        bound = page();
        bound?.addEventListener("visibilitychange", onVisibility);
        if (visible()) startTimer();
      }
      return () => {
        if (!entries.delete(entry)) return;
        unlisten(entry);
        if (entries.size > 0) return;
        stopTimer();
        bound?.removeEventListener("visibilitychange", onVisibility);
        bound = null;
      };
    },
    follow(next) {
      if (feed !== null) {
        releaseStatus?.();
        for (const entry of entries) unlisten(entry);
      }
      feed = next;
      for (const entry of entries) listen(entry);
      releaseStatus = next.onStatus((status) => {
        retime();
        // Reopened without continuing from the last position: events may have been missed.
        if (status.up && status.reopened && !status.resumed) round();
      });
      retime();
      return () => {
        if (feed !== next) return;
        releaseStatus?.();
        releaseStatus = null;
        for (const entry of entries) unlisten(entry);
        feed = null;
        retime();
      };
    },
  };
}

/** The page's one cadence. */
export const sharedPollCadence: PollCadence = createPollCadence();
