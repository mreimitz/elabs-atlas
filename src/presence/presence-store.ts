/**
 * DG-204 — what the browser knows about each open document's draft lock, and the controller
 * that keeps it true:
 *
 * - Entering edit mode acquires the lock; while it is held a heartbeat renews it every
 *   `HOLDER_BEAT_MS` (the server's lease is 120 s, its contract heartbeat 20 s); leaving edit
 *   mode, closing the tab (`pageHide`) or losing the lock ends it.
 * - A document that is open and not held by this tab is read every `VIEW_POLL_MS`, which also
 *   records presence. The poll is not paused while the page is hidden: a hidden tab's timers
 *   slow to once a minute at worst, still inside the 2-minute lease for a holder, and a
 *   viewer's late read costs nothing.
 * - While the tab's change stream is up (owner decision 2026-11-13, "Live lock notice") that
 *   read runs on a `lock.changed` naming the document (a burst within `LOCK_EVENT_COALESCE_MS`
 *   is one read) and otherwise only every `VIEW_STREAM_FALLBACK_MS`: the server announces a
 *   new, released, handed-over or taken-over holder, but not a lock that simply expires
 *   (an editor who closed the laptop), so the fallback shows that within a minute. Viewers
 *   are recorded by the same reads, so presence ages on the fallback too. While the stream is
 *   down: every `VIEW_POLL_MS` as before. A stream that reopened without resuming reads each
 *   open document once.
 * - The holder's heartbeat answer carries a pending take-over request (`hand over` /
 *   `keepEditing`). A person who asked is read every `ASKING_POLL_MS` and enters edit mode
 *   once the lock is theirs. That stays so while the stream is up: the person is waiting on
 *   screen, and a declined request (the holder keeps the lock) sends no event.
 *
 * - While a shown table's own stream is open (DG-589, `live`) it says who is here: that
 *   document is not read on a timer, and its viewers are the stream's. Its holder still comes
 *   from the read a `lock.changed` asks for. When the stream ends the reads start again.
 *
 * Nothing here decides who may see what: the server answers `holder: null` and no viewers to
 * people who may not edit (owner decision 2026-10-25), and the views render nothing then.
 * Store and controller are React free and take the mode store as a `PresenceHost`, so the
 * rules are testable without a browser (`presence-host.ts` wires the real ones).
 */
import { createStore } from "../state/create-store";
import { POLL_EVENT_COALESCE_MS, type PollFeed } from "../state/poll-cadence";
import {
  isLocked,
  type DocumentLock,
  type LockClient,
  type LockPerson,
  type LockViewer,
} from "./lock-client";

export const HOLDER_BEAT_MS = 10_000;
export const VIEW_POLL_MS = 20_000;
export const ASKING_POLL_MS = 5_000;
/** While the change stream is up: the read of an open document when no event came. */
export const VIEW_STREAM_FALLBACK_MS = 60_000;
/** Events about one document within this time are one read. */
export const LOCK_EVENT_COALESCE_MS = POLL_EVENT_COALESCE_MS;

export interface PresenceState {
  /** The last answer per document ID. */
  locks: Record<string, DocumentLock>;
  /** This person asked the holder to hand over and waits. */
  asking: Record<string, boolean>;
  /** The server's sentence for a save or heartbeat refused because someone else holds the lock. */
  notice: Record<string, string>;
}

export const presenceStore = createStore<PresenceState>({
  locks: {},
  asking: {},
  notice: {},
});

/** What the controller needs of the shell. */
export interface PresenceHost {
  /** IDs of the open managed documents that are in edit mode. */
  editing(): string[];
  subscribe(listener: () => void): () => void;
  /** View mode now, keeping unsaved text as the draft. True when edit mode ended. */
  leaveEdit(documentId: string): boolean;
  enterEdit(documentId: string): void;
}

/** Who to draw for a lock: the holder first, then the other viewers, never the caller. */
export function presenceFaces(
  lock: DocumentLock | undefined,
  selfId: string | null,
): { person: LockPerson; editing: boolean }[] {
  if (!lock) return [];
  const faces: { person: LockPerson; editing: boolean }[] = [];
  if (lock.holder && !lock.mine)
    faces.push({ person: lock.holder, editing: true });
  for (const viewer of lock.viewers)
    if (
      viewer.id !== selfId &&
      !faces.some((face) => face.person.id === viewer.id)
    )
      faces.push({ person: viewer, editing: false });
  return faces;
}

export type BannerKind = "none" | "held-by-other" | "takeover-request";

/** Which banner a document shows: nothing unless someone is editing or asking. */
export function bannerKind(lock: DocumentLock | undefined): BannerKind {
  if (!lock || !lock.holder) return "none";
  if (lock.mine) return lock.takeoverRequest ? "takeover-request" : "none";
  return "held-by-other";
}

export interface Presence {
  open(documentId: string): void;
  close(documentId: string): void;
  requestTakeover(documentId: string): Promise<void>;
  handOver(documentId: string): Promise<void>;
  keepEditing(documentId: string): Promise<void>;
  noteLockedSave(documentId: string, message: string): void;
  blocksEdit(documentId: string): boolean;
  /** Who a table's open stream says is here; null when it ended and the reads take over. */
  live(documentId: string, viewers: readonly LockViewer[] | null): void;
  pageHide(): void;
  destroy(): void;
}

export function createPresence({
  client,
  host,
  store = presenceStore,
  feed = null,
}: {
  client: LockClient;
  host: PresenceHost;
  store?: typeof presenceStore;
  /** The tab's change stream; none (tests, no stream) polls as while it is down. */
  feed?: PollFeed | null;
}): Presence {
  const held = new Set<string>();
  const acquiring = new Set<string>();
  const suppressed = new Set<string>();
  const opened = new Set<string>();
  const polls = new Map<string, ReturnType<typeof setTimeout>>();
  const beats = new Map<string, ReturnType<typeof setInterval>>();
  /** Documents whose open stream names their viewers. */
  const streamed = new Map<string, LockViewer[]>();

  const patch = <K extends keyof PresenceState>(
    key: K,
    id: string,
    value: PresenceState[K][string] | undefined,
  ) =>
    store.set((state) => {
      const { [id]: _old, ...rest } = state[key] as Record<string, unknown>;
      return {
        [key]: value === undefined ? rest : { ...rest, [id]: value },
      } as Partial<PresenceState>;
    });

  function apply(answer: DocumentLock) {
    const id = answer.documentId;
    const here = streamed.get(id);
    const lock = here ? { ...answer, viewers: here } : answer;
    patch("locks", id, lock);
    if (!lock.holder || lock.mine) patch("notice", id, undefined);
    if (store.get().asking[id]) {
      if (lock.mine || lock.holder === null) void finishAsk(id);
      else if (lock.takeoverRequest === null) patch("asking", id, undefined);
    }
  }

  /** Per document, the number of the newest lock read started. */
  const reads = new Map<string, number>();
  async function refresh(id: string) {
    const sequence = (reads.get(id) ?? 0) + 1;
    reads.set(id, sequence);
    try {
      const lock = await client.read(id);
      // An event read and a fallback read can overlap: an answer to an
      // older read arriving late must not overwrite a newer one.
      if (reads.get(id) !== sequence) return;
      apply(lock);
    } catch {
      // A missed read leaves what is known; the next poll tries again.
    }
  }

  async function finishAsk(id: string) {
    patch("asking", id, undefined);
    try {
      const lock = await client.takeover(id);
      held.add(id);
      patch("locks", id, lock);
      startBeat(id);
      host.enterEdit(id);
    } catch {
      void refresh(id);
    }
  }

  function startBeat(id: string) {
    if (beats.has(id)) return;
    beats.set(
      id,
      setInterval(() => void beat(id), HOLDER_BEAT_MS),
    );
  }

  function stopHeld(id: string) {
    held.delete(id);
    const timer = beats.get(id);
    if (timer !== undefined) clearInterval(timer);
    beats.delete(id);
  }

  async function beat(id: string) {
    try {
      const lock = await client.acquire(id);
      // Released or handed over while this beat was in flight: the answer is stale.
      if (!held.has(id)) return;
      patch("locks", id, lock);
    } catch (error) {
      if (isLocked(error)) lost(id, error.message);
      // Anything else (a network blip) is retried by the next beat.
    }
  }

  /** Another person holds the draft now: leave edit mode, keep the text as the draft. */
  function lost(id: string, message: string) {
    stopHeld(id);
    patch("notice", id, message);
    void refresh(id);
    host.leaveEdit(id);
  }

  async function acquire(id: string) {
    acquiring.add(id);
    try {
      const lock = await client.acquire(id);
      if (!host.editing().includes(id)) {
        if (!suppressed.has(id)) await client.release(id).catch(() => {});
        return;
      }
      held.add(id);
      patch("locks", id, lock);
      startBeat(id);
    } catch (error) {
      if (isLocked(error)) {
        patch("notice", id, error.message);
        void refresh(id);
        host.leaveEdit(id);
      } else {
        // Not refused, just not answered: the heartbeat tries again.
        held.add(id);
        startBeat(id);
      }
    } finally {
      acquiring.delete(id);
    }
  }

  function release(id: string) {
    stopHeld(id);
    void client.release(id).catch(() => {});
    void refresh(id);
  }

  function sync() {
    const editing = new Set(host.editing());
    for (const id of editing)
      if (!held.has(id) && !acquiring.has(id)) void acquire(id);
    for (const id of [...held])
      if (!editing.has(id) && !suppressed.has(id)) release(id);
  }
  const unsubscribe = host.subscribe(sync);
  sync();

  const pollDelay = (id: string) =>
    store.get().asking[id]
      ? ASKING_POLL_MS
      : feed?.up()
        ? VIEW_STREAM_FALLBACK_MS
        : VIEW_POLL_MS;

  /** A `lock.changed` for an open document this tab does not hold: one read per burst. */
  const wakes = new Map<string, ReturnType<typeof setTimeout>>();
  function woken(id: string) {
    if (!opened.has(id) || held.has(id) || wakes.has(id)) return;
    wakes.set(
      id,
      setTimeout(() => {
        wakes.delete(id);
        if (!opened.has(id)) return;
        if (!held.has(id)) void refresh(id);
        schedule(id);
      }, LOCK_EVENT_COALESCE_MS),
    );
  }
  const clearWake = (id: string) => {
    const timer = wakes.get(id);
    if (timer !== undefined) clearTimeout(timer);
    wakes.delete(id);
  };
  const releaseEvents =
    feed?.on("lock.changed", (event) => {
      if (event.resourceId) woken(event.resourceId);
    }) ?? null;
  const releaseStatus =
    feed?.onStatus((status) => {
      // The fallback follows the stream: 60 s while up, 20 s while down.
      for (const id of opened) schedule(id);
      if (!status.up || !status.reopened || status.resumed) return;
      for (const id of opened) if (!held.has(id)) void refresh(id);
    }) ?? null;

  function schedule(id: string) {
    const old = polls.get(id);
    if (old !== undefined) clearTimeout(old);
    if (!opened.has(id)) return;
    polls.set(
      id,
      setTimeout(async () => {
        if (!opened.has(id)) return;
        if (!held.has(id) && (!streamed.has(id) || store.get().asking[id]))
          await refresh(id);
        schedule(id);
      }, pollDelay(id)),
    );
  }

  return {
    open(id) {
      if (opened.has(id)) return;
      opened.add(id);
      if (!held.has(id)) void refresh(id);
      schedule(id);
    },
    close(id) {
      opened.delete(id);
      const timer = polls.get(id);
      if (timer !== undefined) clearTimeout(timer);
      polls.delete(id);
      clearWake(id);
    },
    async requestTakeover(id) {
      patch("asking", id, true);
      try {
        apply(await client.requestTakeover(id));
        patch("asking", id, true);
        schedule(id);
      } catch {
        patch("asking", id, undefined);
        void refresh(id);
      }
    },
    async handOver(id) {
      const request = store.get().locks[id]?.takeoverRequest;
      if (!request || !held.has(id)) return;
      suppressed.add(id);
      try {
        if (!host.leaveEdit(id)) return;
        try {
          patch(
            "locks",
            id,
            await client.answer(id, request.requestedBy.id, true),
          );
        } catch {
          // The request moved on: free the lock rather than keep it for nobody.
          await client.release(id).catch(() => {});
        }
        stopHeld(id);
      } finally {
        suppressed.delete(id);
        sync();
      }
    },
    async keepEditing(id) {
      const request = store.get().locks[id]?.takeoverRequest;
      if (!request) return;
      try {
        patch(
          "locks",
          id,
          await client.answer(id, request.requestedBy.id, false),
        );
      } catch {
        void refresh(id);
      }
    },
    noteLockedSave(id, message) {
      if (held.has(id)) lost(id, message);
      else {
        patch("notice", id, message);
        void refresh(id);
      }
    },
    blocksEdit(id) {
      const lock = store.get().locks[id];
      const blocked = Boolean(lock?.holder && !lock.mine);
      if (blocked) void refresh(id);
      return blocked;
    },
    live(id, viewers) {
      if (viewers === null) {
        if (!streamed.delete(id) || !opened.has(id)) return;
        if (!held.has(id)) void refresh(id);
        schedule(id);
        return;
      }
      streamed.set(id, [...viewers]);
      const lock = store.get().locks[id] ?? {
        documentId: id,
        holder: null,
        mine: false,
        expiresAt: null,
        takeoverRequest: null,
        viewers: [],
        heartbeatSeconds: 20,
        expirySeconds: 120,
      };
      patch("locks", id, { ...lock, viewers: [...viewers] });
    },
    pageHide() {
      for (const id of held) client.releaseOnPageHide(id);
    },
    destroy() {
      unsubscribe();
      releaseEvents?.();
      releaseStatus?.();
      for (const id of [...wakes.keys()]) clearWake(id);
      for (const timer of polls.values()) clearTimeout(timer);
      for (const timer of beats.values()) clearInterval(timer);
      polls.clear();
      beats.clear();
      reads.clear();
      opened.clear();
      streamed.clear();
    },
  };
}
