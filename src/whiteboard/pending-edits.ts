/**
 * DG-541: the unsaved edits of a whiteboard, kept on this device so they survive a reload, a crash
 * and a closed tab. One entry per board and account (tenant and subject), in the browser's
 * IndexedDB: the text, the head revision it was edited on, and when. Never sent to the server.
 *
 * Rules: an entry is written at most once a second while unsaved edits exist; it goes when its
 * save succeeds, when the person discards it, at sign-out, and after 14 days. Only the account
 * that wrote it can read it back: another account's entry is neither offered nor named.
 *
 * The rules are written over `PendingRecords`, a small asynchronous record store, so they are
 * tested without a browser; `indexedDbRecords` is the one the app uses. React-free.
 */
import type { KeptEdit } from "../managed/editing/kept-edits";

/** How long unsaved edits are kept. */
export const PENDING_DAYS = 14;
/** The least time between two writes of one board's edits. */
export const PENDING_WRITE_MS = 1000;

const MAX_AGE_MS = PENDING_DAYS * 24 * 60 * 60 * 1000;

/** A board's unsaved edits as they are offered again. */
export interface PendingEdit extends KeptEdit {
  /** When the text was last changed (milliseconds since 1970). */
  changedAt: number;
}

interface PendingRecord extends PendingEdit {
  key: string;
  account: string;
  /** The page that wrote it: only that page's save clears it (two tabs, one board). */
  writer: string;
}

/** The records, by key. Every method may reject: storage can be blocked or full. */
export interface PendingRecords {
  get(key: string): Promise<unknown>;
  put(record: PendingRecord): Promise<void>;
  delete(key: string): Promise<void>;
  all(): Promise<unknown[]>;
}

/** Whether another open page is editing the board now (its edits are its own, not lost). */
export interface PendingPresence {
  /** Says this page has unsaved edits under `key`, until the returned function is called. */
  hold(key: string): () => void;
  heldElsewhere(key: string): Promise<boolean>;
}

const keyOf = (account: string, documentId: string) =>
  JSON.stringify([account, documentId]);

function recordOf(value: unknown): PendingRecord | null {
  const r = value as Partial<PendingRecord> | null | undefined;
  return r &&
    typeof r === "object" &&
    typeof r.key === "string" &&
    typeof r.account === "string" &&
    typeof r.writer === "string" &&
    typeof r.documentId === "string" &&
    typeof r.baseRevisionId === "string" &&
    typeof r.conflict === "boolean" &&
    typeof r.text === "string" &&
    typeof r.changedAt === "number" &&
    (r.returnedFromRevisionIds === undefined ||
      (Array.isArray(r.returnedFromRevisionIds) &&
        r.returnedFromRevisionIds.every((id) => typeof id === "string")))
    ? (r as PendingRecord)
    : null;
}

export interface PendingEdits {
  /**
   * The edits `account` left on `documentId`, or null: none, too old, damaged, or held by another
   * open page, which still has them.
   */
  read(account: string, documentId: string): Promise<PendingEdit | null>;
  /**
   * The board has unsaved edits: keeps what `current` answers (null: nothing to keep). The first
   * at once, later ones at most once a second; asked only when it is written, so a board is not
   * read for every keystroke.
   */
  note(
    account: string,
    documentId: string,
    current: () => KeptEdit | null,
  ): void;
  /** The board's text is saved: what this page kept for it goes. */
  saved(account: string, documentId: string): void;
  /** The person took or discarded the offered edits: the entry goes, whichever page wrote it. */
  drop(account: string, documentId: string): Promise<void>;
  /** Sign-out: every entry of `account` leaves this device (all of them when it is not known). */
  forget(account: string | null): Promise<void>;
  /** Drops every entry past its time, or damaged. */
  sweep(): Promise<void>;
  /** Writes what still waits for its second (the page is being left). */
  flush(): void;
}

export interface PendingOptions {
  records: PendingRecords;
  presence?: PendingPresence;
  /** This page's own name among the writers. */
  writer: string;
  now?: () => number;
  timers?: {
    set(run: () => void, ms: number): unknown;
    clear(handle: unknown): void;
  };
}

const TIMERS = {
  set: (run: () => void, ms: number): unknown => setTimeout(run, ms),
  clear: (handle: unknown) =>
    clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createPendingEdits({
  records,
  presence,
  writer,
  now = Date.now,
  timers = TIMERS,
}: PendingOptions): PendingEdits {
  /** One board's write in this page: its last time, and the newest text still waiting. */
  interface Slot {
    at: number;
    waiting: (() => PendingRecord | null) | null;
    timer: unknown;
    release: () => void;
  }
  const slots = new Map<string, Slot>();
  /** Writes and deletes run in the order they were asked for: a late write must not undo one. */
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(run: () => Promise<T>): Promise<T | undefined> => {
    const next = queue.then(run).catch(() => undefined);
    queue = next;
    return next;
  };

  const write = (slot: Slot) => {
    const { waiting } = slot;
    if (slot.timer !== null) timers.clear(slot.timer);
    slot.timer = null;
    slot.waiting = null;
    const record = waiting?.();
    if (!record) return;
    slot.at = now();
    void enqueue(() => records.put(record));
  };
  const close = (key: string) => {
    const slot = slots.get(key);
    if (!slot) return;
    if (slot.timer !== null) timers.clear(slot.timer);
    slot.release();
    slots.delete(key);
  };
  const expired = (record: PendingRecord) =>
    now() - record.changedAt > MAX_AGE_MS;

  return {
    async read(account, documentId) {
      const key = keyOf(account, documentId);
      const found = await enqueue(() => records.get(key));
      if (found === undefined || found === null) return null;
      const record = recordOf(found);
      if (
        !record ||
        record.account !== account ||
        record.documentId !== documentId ||
        expired(record)
      ) {
        await enqueue(() => records.delete(key));
        return null;
      }
      if (
        record.writer !== writer &&
        (await presence?.heldElsewhere(key).catch(() => false))
      )
        return null;
      const { key: _key, account: _account, writer: _writer, ...edit } = record;
      return edit;
    },
    note(account, documentId, current) {
      const key = keyOf(account, documentId);
      let slot = slots.get(key);
      if (!slot) {
        slot = {
          at: -Infinity,
          waiting: null,
          timer: null,
          release: presence?.hold(key) ?? (() => {}),
        };
        slots.set(key, slot);
      }
      const changedAt = now();
      slot.waiting = () => {
        const edit = current();
        return edit?.documentId === documentId
          ? { ...edit, changedAt, key, account, writer }
          : null;
      };
      const wait = slot.at + PENDING_WRITE_MS - now();
      if (wait <= 0) write(slot);
      else if (slot.timer === null) {
        const held = slot;
        slot.timer = timers.set(() => write(held), wait);
      }
    },
    saved(account, documentId) {
      const key = keyOf(account, documentId);
      // Nothing written by this page: no read of the store for every save.
      if (!slots.has(key)) return;
      close(key);
      void enqueue(async () => {
        const record = recordOf(await records.get(key));
        if (!record || record.writer === writer) await records.delete(key);
      });
    },
    async drop(account, documentId) {
      const key = keyOf(account, documentId);
      close(key);
      await enqueue(() => records.delete(key));
    },
    async forget(account) {
      for (const key of [...slots.keys()]) close(key);
      await enqueue(async () => {
        for (const value of await records.all()) {
          const key = (value as { key?: unknown } | null)?.key;
          if (typeof key !== "string") continue;
          if (account === null || recordOf(value)?.account === account)
            await records.delete(key);
        }
      });
    },
    async sweep() {
      await enqueue(async () => {
        for (const value of await records.all()) {
          const key = (value as { key?: unknown } | null)?.key;
          const record = recordOf(value);
          if (typeof key === "string" && (!record || expired(record)))
            await records.delete(key);
        }
      });
    },
    flush() {
      for (const slot of slots.values()) write(slot);
    },
  };
}

// ── The browser ────────────────────────────────────────────────────────────

const DATABASE = "atlas-whiteboard-edits";
const STORE = "edits";

const asked = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB"));
  });

/** The records in this browser's IndexedDB; opened once, at the first use. */
export function indexedDbRecords(factory: IDBFactory): PendingRecords {
  let opened: Promise<IDBDatabase> | null = null;
  const database = () =>
    (opened ??= (() => {
      const request = factory.open(DATABASE, 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore(STORE, { keyPath: "key" });
      const ready = asked(request);
      ready.then(
        // Another page may ask for a newer version, or the browser may drop the connection.
        (db) => {
          db.onversionchange = () => db.close();
          db.onclose = () => {
            opened = null;
          };
        },
        () => {
          opened = null;
        },
      );
      return ready;
    })());
  const run = async <T>(
    mode: IDBTransactionMode,
    ask: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const transaction = (await database()).transaction(STORE, mode);
    const answer = asked(ask(transaction.objectStore(STORE)));
    if (mode === "readonly") return answer;
    // A write counts once its transaction is committed: full storage fails only there.
    return new Promise<T>((resolve, reject) => {
      const failed = () =>
        reject(transaction.error ?? new Error("IndexedDB write"));
      answer.catch(() => {});
      transaction.oncomplete = () => void answer.then(resolve, reject);
      transaction.onabort = failed;
      transaction.onerror = failed;
    });
  };
  return {
    get: (key) => run("readonly", (store) => store.get(key)),
    put: async (record) => {
      await run("readwrite", (store) => store.put(record));
    },
    delete: async (key) => {
      await run("readwrite", (store) => store.delete(key));
    },
    all: () => run("readonly", (store) => store.getAll()),
  };
}

const LOCK_PREFIX = "atlas-whiteboard-edits:";

/** Open pages name themselves by a Web Lock, which the browser releases when a page ends. */
export function lockPresence(locks: LockManager): PendingPresence {
  const own = new Set<string>();
  return {
    hold(key) {
      own.add(key);
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      void locks
        .request(`${LOCK_PREFIX}${key}`, { mode: "shared" }, () => held)
        .catch(() => {});
      return () => {
        own.delete(key);
        release();
      };
    },
    async heldElsewhere(key) {
      const state = await locks.query();
      const name = `${LOCK_PREFIX}${key}`;
      const holders = (state.held ?? []).filter((lock) => lock.name === name);
      return holders.length > (own.has(key) ? 1 : 0);
    },
  };
}

let shared: PendingEdits | null | undefined;

/** This browser's unsaved edits, or null where it has no IndexedDB (blocked, or none). */
export function pendingEdits(): PendingEdits | null {
  if (shared !== undefined) return shared;
  let factory: IDBFactory | undefined;
  try {
    factory = globalThis.indexedDB;
  } catch {
    factory = undefined;
  }
  if (!factory) return (shared = null);
  shared = createPendingEdits({
    records: indexedDbRecords(factory),
    presence: globalThis.navigator?.locks
      ? lockPresence(navigator.locks)
      : undefined,
    writer: globalThis.crypto?.randomUUID?.() ?? String(Math.random()),
  });
  void shared.sweep();
  return shared;
}
