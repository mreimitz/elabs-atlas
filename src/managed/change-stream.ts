/**
 * DG-338 (C2, client freshness): the tab's one change stream, `GET /api/v1/events` (Server-Sent
 * Events, `subscribeEvents`). Every part of the page that wants to hear about changes shares it:
 * the open document's follower (`document-refresh.ts`), the navigation and the product and
 * project pages' inline documents. It opens when the first of them acquires it and closes two
 * seconds after the last lets go, so a page whose subscriber unmounts just before the next one
 * mounts (a route change, React's double-mounted effects in development) keeps its one stream.
 *
 * - **Up or down.** `up()` is true while a stream is open. Anything else is down: switched off
 *   on this server (503 `events-disabled`, production until DG-339's event-time step), a failure
 *   to open, a broken connection, a hidden tab. While it is down the page falls back to polling
 *   (the document every 30 s, the navigation on each route change).
 * - **Events.** A small typed registry (`ChangeEvents`, `on`): each known type has a parser and
 *   its listeners; a type the page does not know, or a frame that does not parse, is ignored.
 *   The page listens to `document.changed` (the open document, the navigation, inline
 *   documents) and, since DG-339, to `comment.changed`, `design.changed`, `catalog.changed`,
 *   `inbox.changed` and `publication.created`, which wake the background reads of the shared
 *   poll cadence (`src/state/poll-cadence.ts`). Every event is payload-free: it names at most
 *   one resource, never its content.
 * - **Resume.** Every frame's `id` is the server's sealed resume ID; a reopen sends the last one
 *   as `Last-Event-ID`, so the server replays what this tab missed. A refused one (400
 *   `invalid-cursor`: expired, another session's) is dropped and the stream reopens without it;
 *   its status then says `resumed: false`, and listeners read once to catch up.
 * - **Retry.** A clean end (the server ends a stream after 30 minutes) reopens after the server's
 *   `retry` (3 s). A failure doubles the wait up to five minutes. `events-disabled` waits ten
 *   minutes, never a tight loop. A 401 is the session ending (`session-end.ts`, reported by the
 *   client): the stream does not reopen on this page.
 * - **Hidden tab.** A tab hidden for a minute closes its stream: it holds one of the six
 *   connections a browser keeps per origin over HTTP/1.1 and one of the eight streams the server
 *   allows a person. Showing the tab reopens it with the last resume ID. Nothing opens while the
 *   tab is hidden.
 *
 * React free; the opener, the page and the clock are injectable for tests.
 */
import { isAbort, isManagedApiError } from "./client";

/** The wait before reopening after a clean end, until the server sends its own `retry`. */
export const STREAM_RETRY_MS = 3_000;
/** The longest wait between attempts after failures. */
export const STREAM_MAX_RETRY_MS = 5 * 60_000;
/** The wait after `events-disabled`: the server's setting does not change often. */
export const STREAM_DISABLED_RETRY_MS = 10 * 60_000;
/** How long a hidden tab keeps its stream open. */
export const STREAM_HIDDEN_CLOSE_MS = 60_000;
/** How long the stream stays open after its last user lets go; acquiring again keeps it. */
export const STREAM_IDLE_CLOSE_MS = 2_000;

/** `document.changed`: a document's head, name, place or access changed (contract `Event`). */
export interface DocumentChanged {
  id: string;
  type: "document.changed";
  /** The document that changed. */
  resourceId: string;
  occurredAt: string;
  requestId: string;
}

/**
 * DG-339: the other payload-free notices the page listens to (contract `Event`). Each names
 * the resource it is about, or none (`catalog.changed`): `comment.changed` a document whose
 * comments changed, `design.changed` the document that is now a tenant design default,
 * `inbox.changed` the reader themself, `publication.created` the published document,
 * `lock.changed` the document whose draft lock changed holder.
 */
export interface ResourceNotice<T extends string> {
  id: string;
  type: T;
  resourceId: string | null;
  occurredAt: string;
  requestId: string;
}

/** The event types the page understands, by SSE `event:` name. */
export interface ChangeEvents {
  "document.changed": DocumentChanged;
  "comment.changed": ResourceNotice<"comment.changed">;
  "design.changed": ResourceNotice<"design.changed">;
  "catalog.changed": ResourceNotice<"catalog.changed">;
  "inbox.changed": ResourceNotice<"inbox.changed">;
  "publication.created": ResourceNotice<"publication.created">;
  "lock.changed": ResourceNotice<"lock.changed">;
}
export type ChangeEventType = keyof ChangeEvents;

const text = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

/** A notice of `type`: its `type` field must match, its `resourceId` is a text or null. */
function notice<T extends string>(type: T) {
  return (value: unknown): ResourceNotice<T> | null => {
    if (typeof value !== "object" || value === null) return null;
    const event = value as Record<string, unknown>;
    if (event.type !== type) return null;
    if (event.resourceId !== null && !text(event.resourceId)) return null;
    return {
      id: text(event.id) ? event.id : "",
      type,
      resourceId: event.resourceId,
      occurredAt: text(event.occurredAt) ? event.occurredAt : "",
      requestId: text(event.requestId) ? event.requestId : "",
    };
  };
}

/** One parser per known type; a value that is not that type's shape is `null` (ignored). */
const PARSERS: {
  [K in ChangeEventType]: (value: unknown) => ChangeEvents[K] | null;
} = {
  "document.changed": (value) => {
    if (typeof value !== "object" || value === null) return null;
    const event = value as Record<string, unknown>;
    return event.type === "document.changed" && text(event.resourceId)
      ? {
          id: text(event.id) ? event.id : "",
          type: "document.changed",
          resourceId: event.resourceId,
          occurredAt: text(event.occurredAt) ? event.occurredAt : "",
          requestId: text(event.requestId) ? event.requestId : "",
        }
      : null;
  },
  "comment.changed": notice("comment.changed"),
  "design.changed": notice("design.changed"),
  "catalog.changed": notice("catalog.changed"),
  "inbox.changed": notice("inbox.changed"),
  "publication.created": notice("publication.created"),
  "lock.changed": notice("lock.changed"),
};

/** What a status listener hears when the stream opens or goes down. */
export interface StreamStatus {
  up: boolean;
  /** Up only: the server continued from this tab's last resume ID, so nothing was missed. */
  resumed: boolean;
  /** Up only: an earlier stream of this page was open before, so this is a reopen. */
  reopened: boolean;
}

export interface ChangeStream {
  /** Keeps the stream open until the returned release is called. */
  acquire(): () => void;
  /** True while a stream is open. */
  up(): boolean;
  onStatus(listener: (status: StreamStatus) => void): () => void;
  on<K extends ChangeEventType>(
    type: K,
    listener: (event: ChangeEvents[K]) => void,
  ): () => void;
  /** Closes the stream for good on this page (the session ended). */
  stop(): void;
}

export interface StreamPage {
  visibilityState: DocumentVisibilityState;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

export interface StreamTimers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** A browser's timers have no `unref`; in Node a waiting reopen never holds the process open. */
const unref = <T>(timer: T): T => {
  (timer as { unref?: () => void }).unref?.();
  return timer;
};

export function createChangeStream({
  open,
  page = () =>
    typeof document === "undefined" ? null : (document as StreamPage),
  timers = {
    setTimeout: (run, ms) => unref(globalThis.setTimeout(run, ms)),
    clearTimeout: (handle) =>
      globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
}: {
  /** Opens the stream; resolves with the open response or throws the refusal. */
  open: (lastEventId: string | null, signal: AbortSignal) => Promise<Response>;
  /** Resolved when the first user acquires, so a page that appears later is still found. */
  page?: () => StreamPage | null;
  timers?: StreamTimers;
}): ChangeStream {
  const listeners = new Map<string, Set<(event: never) => void>>();
  const statusListeners = new Set<(status: StreamStatus) => void>();
  let users = 0;
  let isUp = false;
  let everUp = false;
  let stopped = false;
  let lastId: string | null = null;
  let retryMs = STREAM_RETRY_MS;
  let failures = 0;
  /** The stream being opened or read; null while none is. */
  let current: AbortController | null = null;
  let retryTimer: unknown = null;
  /** A reopen came due while the tab was hidden: it runs when the tab shows again. */
  let due = false;
  let hiddenTimer: unknown = null;
  /** The close pending after the last user let go. */
  let idleTimer: unknown = null;
  let bound: StreamPage | null = null;

  const visible = () => bound === null || bound.visibilityState !== "hidden";

  function setStatus(up: boolean, resumed = false) {
    if (up === isUp && !up) return;
    const reopened = up && everUp;
    isUp = up;
    if (up) everUp = true;
    const status: StreamStatus = up
      ? { up, resumed, reopened }
      : { up, resumed: false, reopened: false };
    for (const listener of [...statusListeners]) {
      try {
        listener(status);
      } catch {
        // One listener's failure never stops the others.
      }
    }
  }

  function clearRetry() {
    if (retryTimer === null) return;
    timers.clearTimeout(retryTimer);
    retryTimer = null;
  }

  function schedule(ms: number) {
    clearRetry();
    retryTimer = timers.setTimeout(() => {
      retryTimer = null;
      connect();
    }, ms);
  }

  const backoff = () =>
    Math.min(retryMs * 2 ** failures++, STREAM_MAX_RETRY_MS);

  function dispatch(type: string, data: string) {
    if (!Object.hasOwn(PARSERS, type)) return;
    let value: unknown;
    try {
      value = JSON.parse(data);
    } catch {
      return;
    }
    const event = PARSERS[type as ChangeEventType](value);
    if (event === null) return;
    for (const listener of [...(listeners.get(type) ?? [])]) {
      try {
        (listener as (event: unknown) => void)(event);
      } catch {
        // As above.
      }
    }
  }

  /** Reads the SSE frames until the stream ends; returns how many frames arrived. */
  async function read(
    body: ReadableStream<Uint8Array>,
    signal: AbortSignal,
  ): Promise<number> {
    const reader = body.getReader();
    const cancel = () => void reader.cancel().catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    const decoder = new TextDecoder();
    let buffer = "";
    let frames = 0;
    let id: string | null = null;
    let type = "";
    let data: string[] = [];
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done || signal.aborted) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const raw of lines) {
          const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
          if (line === "") {
            frames += 1;
            if (id !== null) lastId = id === "" ? null : id;
            if (data.length > 0) dispatch(type || "message", data.join("\n"));
            id = null;
            type = "";
            data = [];
            continue;
          }
          if (line.startsWith(":")) continue;
          const colon = line.indexOf(":");
          const field = colon < 0 ? line : line.slice(0, colon);
          let value = colon < 0 ? "" : line.slice(colon + 1);
          if (value.startsWith(" ")) value = value.slice(1);
          if (field === "id" && !value.includes("\0")) id = value;
          else if (field === "event") type = value;
          else if (field === "data") data.push(value);
          else if (field === "retry" && /^\d+$/.test(value))
            retryMs = Number(value);
        }
      }
    } finally {
      signal.removeEventListener("abort", cancel);
    }
    return frames;
  }

  function failed(error: unknown, sent: string | null) {
    setStatus(false);
    if (isManagedApiError(error)) {
      // The session ended: the client reported it; the sign-in screen takes over.
      if (error.status === 401) {
        stopped = true;
        return;
      }
      if (error.status === 503 && error.code === "events-disabled") {
        schedule(STREAM_DISABLED_RETRY_MS);
        return;
      }
      // A resume ID the server no longer accepts: reopen at once without it.
      if (
        error.status === 400 &&
        error.code === "invalid-cursor" &&
        sent !== null
      ) {
        lastId = null;
        schedule(0);
        return;
      }
    }
    schedule(backoff());
  }

  function connect() {
    if (stopped || users === 0 || current !== null) return;
    if (!visible()) {
      due = true;
      return;
    }
    due = false;
    clearRetry();
    const own = new AbortController();
    current = own;
    const sent = lastId;
    void (async () => {
      let response: Response;
      try {
        response = await open(sent, own.signal);
      } catch (error) {
        if (current !== own) return;
        current = null;
        failed(isAbort(error) ? new Error("aborted") : error, sent);
        return;
      }
      if (current !== own) {
        void response.body?.cancel().catch(() => {});
        return;
      }
      if (!response.body) {
        current = null;
        failed(new Error("no-body"), sent);
        return;
      }
      setStatus(true, sent !== null);
      let frames = 0;
      try {
        frames = await read(response.body, own.signal);
      } catch {
        // A broken connection ends the stream like a clean end.
      }
      if (current !== own) return;
      current = null;
      setStatus(false);
      // Beyond its opening frame, a healthy stream has carried a heartbeat or an event.
      if (frames > 1) failures = 0;
      schedule(backoff());
    })();
  }

  /** Ends the open stream and any waiting reopen. */
  function close() {
    const open = current;
    current = null;
    open?.abort();
    clearRetry();
    due = false;
    setStatus(false);
  }

  /**
   * A tab hidden for a while: the open stream ends and reopens when the tab shows again. A
   * waiting reopen keeps its time (its `connect` waits for the tab to show).
   */
  function closeHidden() {
    const open = current;
    if (open === null) return;
    current = null;
    open.abort();
    due = true;
    setStatus(false);
  }

  function clearHidden() {
    if (hiddenTimer === null) return;
    timers.clearTimeout(hiddenTimer);
    hiddenTimer = null;
  }

  const onVisibility = () => {
    if (!visible()) {
      if (hiddenTimer === null)
        hiddenTimer = timers.setTimeout(() => {
          hiddenTimer = null;
          if (!visible()) closeHidden();
        }, STREAM_HIDDEN_CLOSE_MS);
      return;
    }
    clearHidden();
    if (due && retryTimer === null) connect();
  };

  function bind() {
    bound = page();
    bound?.addEventListener("visibilitychange", onVisibility);
  }
  function unbind() {
    bound?.removeEventListener("visibilitychange", onVisibility);
    bound = null;
    clearHidden();
  }
  function clearIdle() {
    if (idleTimer === null) return;
    timers.clearTimeout(idleTimer);
    idleTimer = null;
  }

  return {
    acquire() {
      users += 1;
      if (users === 1) {
        if (idleTimer !== null) {
          // Acquired again within the grace: keep the open stream and any waiting reopen; a
          // reopen that came due meanwhile (and found no user) runs now.
          clearIdle();
          if (current === null && retryTimer === null) connect();
        } else {
          bind();
          connect();
        }
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        users -= 1;
        if (users > 0 || stopped) return;
        idleTimer = timers.setTimeout(() => {
          idleTimer = null;
          if (users > 0) return;
          close();
          unbind();
        }, STREAM_IDLE_CLOSE_MS);
      };
    },
    up: () => isUp,
    onStatus(listener) {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
    on(type, listener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener as (event: never) => void);
      return () => {
        set.delete(listener as (event: never) => void);
      };
    },
    stop() {
      stopped = true;
      clearIdle();
      close();
      unbind();
    },
  };
}
