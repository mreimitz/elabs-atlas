/**
 * DG-589: the browser's end of `GET /api/v1/tables/{id}/changes` (React free). One stream per shown
 * table; when it cannot be had, the same address is asked for its JSON page every 10 seconds.
 *
 * - The stream carries on from the last change number after every break (`after`).
 * - Refused because too many people watch (429): `paused`, asked for again after a minute.
 * - Refused because live changes are switched off here (503 `table-live-disabled`): only the page
 *   is asked, without a word.
 * - Access gone, or the person signed out: it stops for good and says so.
 */
import { ManagedApiError, isAbort } from "../client";
import { noteAuthRefusal } from "../session-end";
import type { LockViewer } from "../../presence/lock-client";
import {
  readPeople,
  tableTransport,
  type TableTransport,
} from "./table-client";
import type { LiveChange, LiveOp } from "./table-live-rows";

export const POLL_MS = 10_000;
/** The server sends a sign of life every 10 seconds; three missed ones are a dead stream. */
export const SILENCE_MS = 30_000;
export const STREAM_AGAIN_MS = 60_000;
export const HIDDEN_GRACE_MS = 30_000;
const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
const PAGE_LIMIT = 500;

/** `live`: the stream is open; `paused`: too many people, asking every 10 seconds; `quiet`: between. */
export type LiveMode = "quiet" | "live" | "paused";

export interface LiveHandlers {
  onChanges(
    changes: readonly LiveChange[],
    people: Readonly<Record<string, string>>,
  ): void;
  /** Who else is in the table, while the stream is open; null when it is not. */
  onHere(viewers: readonly LockViewer[] | null): void;
  onMode(mode: LiveMode): void;
  /** The head revision the server speaks of. */
  onRevision(revisionId: string): void;
  /** The changes do not reach back to where the page is: its rows are read again. */
  onReload(): void;
  /** The person may no longer read the table. */
  onGone(): void;
}

export interface TableLive {
  close(): void;
}

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const OPS = new Set(["add", "set", "move", "delete"]);
const whole = (value: unknown): number | null =>
  Number.isSafeInteger(value) ? (value as number) : null;

export function readLiveChanges(value: unknown): LiveChange[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    const c = record(entry);
    const seq = whole(c?.seq);
    if (!c || seq === null || typeof c.rowId !== "string") return [];
    if (typeof c.op !== "string" || !OPS.has(c.op)) return [];
    return [
      {
        seq,
        rowId: c.rowId,
        op: c.op as LiveOp,
        keys: Array.isArray(c.keys)
          ? c.keys.filter((k): k is string => typeof k === "string")
          : [],
        author: typeof c.author === "string" ? c.author : null,
        version: whole(c.version),
        values: record(c.values) ?? {},
        position: typeof c.position === "string" ? c.position : null,
      },
    ];
  });
}

function readViewers(value: unknown): LockViewer[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    const v = record(entry);
    return v && typeof v.id === "string" && typeof v.displayName === "string"
      ? [v as unknown as LockViewer]
      : [];
  });
}

/** The names of a changes answer: a list of people there, a map for the rest of the page. */
function readNames(value: unknown): Readonly<Record<string, string>> {
  if (!Array.isArray(value)) return readPeople(value);
  return readPeople(
    Object.fromEntries(
      value.flatMap((entry: unknown) => {
        const p = record(entry);
        return p && typeof p.id === "string" ? [[p.id, p.displayName]] : [];
      }),
    ),
  );
}

export interface StreamEvent {
  readonly event: string;
  readonly id: string | null;
  readonly data: string;
}

/** Splits a stream's text into events, whatever the pieces it arrives in. */
export function createEventReader(onEvent: (event: StreamEvent) => void) {
  let buffer = "";
  return (text: string) => {
    buffer += text;
    for (;;) {
      const end = /\r?\n\r?\n/.exec(buffer);
      if (!end) return;
      const block = buffer.slice(0, end.index);
      buffer = buffer.slice(end.index + end[0].length);
      let event = "";
      let id: string | null = null;
      const data: string[] = [];
      for (const line of block.split(/\r?\n/)) {
        if (line === "" || line.startsWith(":")) continue;
        const at = line.indexOf(":");
        const field = at < 0 ? line : line.slice(0, at);
        const value = at < 0 ? "" : line.slice(at + 1).replace(/^ /, "");
        if (field === "event") event = value;
        else if (field === "id") id = value;
        else if (field === "data") data.push(value);
      }
      if (event !== "" || id !== null || data.length > 0)
        onEvent({ event, id, data: data.join("\n") });
    }
  };
}

export interface TableLiveOptions {
  readonly tableId: string;
  /** The change number the page's rows were read at. */
  readonly after: number;
  readonly handlers: LiveHandlers;
  readonly fetcher?: typeof fetch;
  readonly transport?: TableTransport;
  /** Whether the browser page is hidden, and how to hear of it. */
  readonly page?: {
    hidden(): boolean;
    onChange(listener: () => void): () => void;
  };
}

const browserPage = {
  hidden: () => typeof document !== "undefined" && document.hidden === true,
  onChange(listener: () => void) {
    if (typeof document === "undefined") return () => {};
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
};

export function openTableLive(options: TableLiveOptions): TableLive {
  const { tableId, handlers } = options;
  const fetcher: typeof fetch =
    options.fetcher ?? ((...a) => globalThis.fetch(...a));
  const page = options.page ?? browserPage;
  const address = `/api/v1/tables/${encodeURIComponent(tableId)}/changes`;
  let after = options.after;
  let erased: number | null = null;
  let closed = false;
  let mode: LiveMode = "quiet";
  let failures = 0;
  let asleep = false;
  let stream: AbortController | null = null;
  let poll: AbortController | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let againTimer: ReturnType<typeof setTimeout> | undefined;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;

  const setMode = (next: LiveMode) => {
    if (next === mode) return;
    mode = next;
    if (next !== "live") handlers.onHere(null);
    handlers.onMode(next);
  };

  function halt() {
    clearTimeout(pollTimer);
    clearTimeout(againTimer);
    clearTimeout(silenceTimer);
    stream?.abort();
    poll?.abort();
    stream = null;
    poll = null;
  }

  function stop(gone: boolean) {
    if (closed) return;
    closed = true;
    halt();
    clearTimeout(graceTimer);
    forgetPage();
    setMode("quiet");
    if (gone) handlers.onGone();
  }

  /** Takes over the numbers an answer carries; false when the rows have to be read again. */
  function follow(body: Record<string, unknown>): boolean {
    if (typeof body.revisionId === "string")
      handlers.onRevision(body.revisionId);
    const count = whole(body.erased);
    if (count === null) return true;
    const changed = erased !== null && erased !== count;
    erased = count;
    return !changed;
  }

  function reload(to: number | null) {
    if (to !== null) after = to;
    handlers.onReload();
  }

  function onEvent({ event, id, data }: StreamEvent) {
    const upto = id !== null && /^\d+$/.test(id) ? Number(id) : null;
    let body: Record<string, unknown> = {};
    if (data !== "")
      try {
        body = record(JSON.parse(data)) ?? {};
      } catch {
        return;
      }
    if (event === "open") {
      if (!follow(body)) reload(upto ?? whole(body.changeSeq));
      return;
    }
    if (event === "changes") {
      const changes = readLiveChanges(body.changes);
      after = upto ?? whole(body.changeSeq) ?? after;
      if (changes.length > 0)
        handlers.onChanges(changes, readNames(body.people));
      return;
    }
    if (event === "here") {
      handlers.onHere(readViewers(body.here));
      return;
    }
    if (event === "reload") {
      follow(body);
      reload(upto ?? whole(body.changeSeq));
      return;
    }
    if (event === "end") {
      if (body.reason === "access") stop(true);
      // A session that ended is said by the next request's answer; a full lifetime just goes on.
      else if (stream !== null) {
        stream.abort();
        stream = null;
        setMode("quiet");
        void connect();
      }
      return;
    }
    if (upto !== null) after = upto;
  }

  function schedulePoll(delay = POLL_MS) {
    clearTimeout(pollTimer);
    if (!closed && !asleep && mode !== "live")
      pollTimer = setTimeout(() => void ask(), delay);
  }

  function again(delay: number) {
    clearTimeout(againTimer);
    if (!closed && !asleep)
      againTimer = setTimeout(() => void connect(), delay);
  }

  const failed = () =>
    again(BACKOFF_MS[Math.min(failures++, BACKOFF_MS.length - 1)] as number);

  /** Asks for the JSON page until nothing is left, then again in 10 seconds. */
  async function ask() {
    if (closed || asleep || poll !== null || mode === "live") return;
    const mine = new AbortController();
    poll = mine;
    const transport = options.transport ?? tableTransport();
    try {
      for (;;) {
        const body = record(
          await transport.read(
            `${address}?after=${after}&limit=${PAGE_LIMIT}`,
            mine.signal,
          ),
        );
        if (closed || mine.signal.aborted || !body) break;
        const changes = readLiveChanges(body.changes);
        const upto = whole(body.changeSeq);
        const ahead = upto !== null && upto > after;
        if (!follow(body)) {
          reload(upto);
          break;
        }
        if (ahead) after = upto;
        if (changes.length > 0)
          handlers.onChanges(changes, readNames(body.people));
        if (body.more !== true || !ahead) break;
      }
    } catch (error) {
      if (!closed && !isAbort(error)) refused(error);
    } finally {
      if (poll === mine) poll = null;
      schedulePoll();
    }
  }

  /** What a refused JSON page means. */
  function refused(error: unknown) {
    if (!(error instanceof ManagedApiError)) return;
    if (error.code === "changes-expired") void catchUp();
    else if (error.status === 401) stop(false);
    else if (error.status === 403 || error.status === 404) stop(true);
  }

  /** The changes since then are no longer kept: carries on from now, with the rows read again. */
  async function catchUp() {
    try {
      const body = record(
        await (options.transport ?? tableTransport()).read(address),
      );
      if (closed || !body) return;
      follow(body);
      reload(whole(body.changeSeq));
    } catch {
      // The next ask is refused the same way and tries again.
    }
  }

  async function connect() {
    if (closed || asleep || stream !== null) return;
    const mine = new AbortController();
    stream = mine;
    const current = () => stream === mine && !closed;
    const heard = () => {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => mine.abort(), SILENCE_MS);
    };
    heard();
    let opened = false;
    try {
      const response = await fetcher(`${address}?after=${after}`, {
        cache: "no-store",
        credentials: "same-origin",
        headers: { Accept: "text/event-stream" },
        signal: mine.signal,
      });
      if (!current()) return;
      if (!response.ok || !response.body) {
        const body = record(await response.json().catch(() => null));
        if (!current()) return;
        stream = null;
        clearTimeout(silenceTimer);
        const code = typeof body?.code === "string" ? body.code : null;
        if (response.status === 401) {
          noteAuthRefusal(401, code ?? "authentication-required");
          stop(false);
        } else if (response.status === 403 || response.status === 404)
          stop(true);
        else if (response.status === 409) {
          await catchUp();
          failed();
        } else if (response.status === 429) {
          setMode("paused");
          schedulePoll();
          again(STREAM_AGAIN_MS);
        } else if (code === "table-live-disabled") {
          setMode("quiet");
          schedulePoll();
        } else {
          setMode("quiet");
          schedulePoll();
          failed();
        }
        return;
      }
      const decoder = new TextDecoder();
      const push = createEventReader((event) => {
        if (current()) onEvent(event);
      });
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done || !current()) break;
        heard();
        if (!opened) {
          opened = true;
          clearTimeout(pollTimer);
          poll?.abort();
          setMode("live");
        }
        push(decoder.decode(value, { stream: true }));
        failures = 0;
      }
    } catch {
      // Broken, or silent for too long: tried again below.
    }
    if (!current()) return;
    clearTimeout(silenceTimer);
    mine.abort();
    stream = null;
    setMode("quiet");
    schedulePoll();
    failed();
  }

  // A page nobody looks at holds no stream; it carries on from its last change when shown again.
  const forgetPage = page.onChange(() => {
    clearTimeout(graceTimer);
    if (closed) return;
    if (page.hidden())
      graceTimer = setTimeout(() => {
        asleep = true;
        halt();
        setMode("quiet");
      }, HIDDEN_GRACE_MS);
    else if (asleep) {
      asleep = false;
      failures = 0;
      void connect();
    }
  });
  if (page.hidden()) asleep = true;
  else void connect();

  return { close: () => stop(false) };
}
