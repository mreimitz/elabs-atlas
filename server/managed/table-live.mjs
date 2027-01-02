import { AsyncResource } from "node:async_hooks";
import { logSafely } from "./http.mjs";
import { StoreError } from "./store-errors.mjs";
import { liveChanges } from "./table-live-services.mjs";

/**
 * DG-589: the bounds of a table's stream (`GET /api/v1/tables/{id}/changes`
 * with `Accept: text/event-stream`). Each is a ceiling the process enforces;
 * an operator may set those of `TABLE_LIVE_SETTINGS`, a client none.
 *
 * - `heartbeatMs`: a frame at least this often, under the server's 15 s
 *   socket timeout.
 * - `tailMs`: how often the process's one tail asks where the open tables are
 *   (one statement for all of them).
 * - `beatMs`: how often a stream's person leaves a sign of life and their
 *   access is decided again without a change.
 * - `recheckMs`: how often the session is authenticated again.
 * - `lifetimeMs`: a stream ends after this long; the browser reconnects.
 * - `drainMs`, `maxBufferedBytes`: a browser that leaves frames unread this
 *   long, or this many bytes, is closed.
 * - `perPerson`, `perProcess`: open streams; one more is 429.
 * - `concurrency`: database calls of all streams at a time.
 * - `behind`: a stream further behind than this many changes reads the table
 *   again (`reload`) instead of the changes.
 * - `retryMs`: the reconnect delay the stream names.
 */
export const TABLE_LIVE_LIMITS = Object.freeze({
  heartbeatMs: 10000,
  tailMs: 1000,
  beatMs: 10000,
  recheckMs: 60000,
  lifetimeMs: 30 * 60 * 1000,
  drainMs: 30000,
  maxBufferedBytes: 256 * 1024,
  perPerson: 8,
  perProcess: 500,
  concurrency: 4,
  behind: 2000,
  retryMs: 3000,
});
/** The operator settings of the limits an operator may change. */
export const TABLE_LIVE_SETTINGS = Object.freeze({
  perProcess: "ATLAS_TABLE_LIVE_STREAMS",
  perPerson: "ATLAS_TABLE_LIVE_STREAMS_PER_PERSON",
});
const MAX_TIMER_MS = 2147483647;
/** No session recheck is due within this long of the evidence expiry. */
const RECHECK_LEAD_MS = 5000;
const REASON_CODE = /^[a-z][a-z0-9-]{0,63}$/;
const ACCESS_LOST = ["not-found", "forbidden"];
const SESSION_LOST = ["authentication-required", "session-expired"];

function checkedLimits(overrides) {
  const limits = { ...TABLE_LIVE_LIMITS };
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (!Object.hasOwn(TABLE_LIVE_LIMITS, key))
      throw new Error("Unknown table stream limit.");
    if (!Number.isSafeInteger(value) || value < 1 || value > MAX_TIMER_MS)
      throw new Error("Invalid table stream limit.");
    limits[key] = value;
  }
  // The socket timeout (app.mjs) closes a connection silent for 15 s.
  if (limits.heartbeatMs >= 15000)
    throw new Error("The heartbeat must stay under the socket timeout.");
  return Object.freeze(limits);
}

const codeOf = (error) =>
  typeof error?.code === "string" && REASON_CODE.test(error.code)
    ? error.code
    : "internal";
const frame = (event, data, id) =>
  `${id === undefined ? "" : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/**
 * The table streams of one server process.
 *
 * Every open table is a room of streams. The tail asks once per `tailMs`, in
 * one statement, where all open tables are; a write in this process asks at
 * once (`wake`). A room with something new reads the changes once, after its
 * furthest-behind stream, and then decides each stream's access on facts read
 * AFTER those changes: a change is only ever sent on a decision newer than
 * the change, so someone who lost access receives nothing written since. The
 * decision also names the columns the reader may see now.
 *
 * Frames: `open` (where the table is: `changeSeq`, `revisionId`, `erased`),
 * `changes`, `here` (who is in the table, only to those who may edit it),
 * `reload` (read the table again: its definition changed, the stream is too
 * far behind, or changes are gone) and `end` with why (`access`, `session`,
 * `lifetime`). The SSE `id` is the table's own change number, and
 * `Last-Event-ID` resumes after it.
 *
 * `live`: `createTableLiveServices`. `limits`: overrides of
 * `TABLE_LIVE_LIMITS`.
 */
export function createTableLiveHub({
  live,
  clock = Date.now,
  logger,
  limits: overrides,
  timers = globalThis,
} = {}) {
  if (
    !["tail", "raw", "admit", "beat"].every(
      (name) => typeof live?.[name] === "function",
    )
  )
    throw new Error("The table stream requires its services.");
  const limits = checkedLimits(overrides);
  const log = (entry) => logSafely(logger ?? (() => {}), entry);
  // The tail runs in the context the hub was made in, never in the request
  // scope of the stream that happened to start it.
  const detached = AsyncResource.bind((fn) => fn());
  /** Document id to `{ documentId, streams, tail, turning, dirty }`. */
  const rooms = new Map();
  const perPerson = new Map();
  let reserved = 0;
  let closed = false;

  function reserve(personId) {
    if (
      reserved >= limits.perProcess ||
      (perPerson.get(personId) ?? 0) >= limits.perPerson
    )
      throw new StoreError("capacity-exceeded");
    reserved++;
    perPerson.set(personId, (perPerson.get(personId) ?? 0) + 1);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      reserved--;
      const left = perPerson.get(personId) - 1;
      if (left > 0) perPerson.set(personId, left);
      else perPerson.delete(personId);
    };
  }

  // ---- at most `concurrency` database calls of the streams at a time ----
  const waiting = [];
  let running = 0;
  async function limited(run) {
    if (running >= limits.concurrency)
      await new Promise((resolve) => waiting.push(resolve));
    else running++;
    try {
      return await run();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  }

  // ---- the process's one tail ----
  let tailTimer = null,
    tailBusy = false,
    tailAgain = false,
    tailFailing = false;
  function startTail() {
    if (tailTimer || closed) return;
    tailTimer = detached(() => timers.setInterval(tick, limits.tailMs));
    tailTimer?.unref?.();
  }
  function stopTail() {
    if (!tailTimer) return;
    timers.clearInterval(tailTimer);
    tailTimer = null;
  }
  async function tick() {
    if (closed || !rooms.size) return;
    if (tailBusy) {
      tailAgain = true;
      return;
    }
    tailBusy = true;
    try {
      const found = await live.tail([...rooms.keys()]);
      if (tailFailing) log({ event: "table-tail-recovered" });
      tailFailing = false;
      for (const [documentId, tail] of found) {
        const room = rooms.get(documentId);
        if (!room) continue;
        room.tail = { ...tail, hereKey: JSON.stringify(tail.here.map(faceOf)) };
        turn(room);
      }
    } catch (error) {
      // Logged once per outage; the next tick asks again.
      if (!tailFailing)
        log({ event: "table-tail-failed", code: codeOf(error) });
      tailFailing = true;
    } finally {
      tailBusy = false;
      if (tailAgain) {
        tailAgain = false;
        wakeAll();
      }
    }
  }
  const wakeAll = () => detached(() => void tick());

  // ---- one room's deliveries ----
  function needs(stream, tail) {
    if (stream.closed || stream.blocked) return false;
    return (
      stream.position !== tail.changeSeq ||
      stream.revisionId !== tail.revisionId ||
      stream.erased !== tail.erased ||
      (stream.editor && stream.hereKey !== tail.hereKey)
    );
  }
  function turn(room) {
    if (room.turning) {
      room.dirty = true;
      return;
    }
    room.turning = true;
    room.dirty = false;
    void deliverRoom(room)
      .catch((error) =>
        log({ event: "table-delivery-failed", code: codeOf(error) }),
      )
      .finally(() => {
        room.turning = false;
        if (room.dirty && !closed && room.streams.size) turn(room);
      });
  }
  async function deliverRoom(room) {
    const { tail } = room;
    const targets = [...room.streams].filter((s) => needs(s, tail));
    if (!targets.length) return;
    const readable = (s) =>
      s.position < tail.changeSeq &&
      tail.changeSeq - s.position <= limits.behind &&
      s.position >= (tail.historyFrom ?? 0) &&
      s.erased === tail.erased;
    const behind = targets.filter(readable);
    let raw = null;
    if (behind.length) {
      const after = Math.min(...behind.map((s) => s.position));
      try {
        raw = await limited(() => live.raw({ storeId: tail.storeId, after }));
      } catch (error) {
        // Changes are gone from the log: everyone behind reads again.
        if (error?.code !== "changes-expired") throw error;
      }
    }
    await Promise.all(
      targets.map((stream) => deliver(stream, tail, readable(stream) && raw)),
    );
    if (raw?.more) room.dirty = true;
  }
  async function deliver(stream, tail, raw) {
    const reader = await decide(stream, "admit", raw ? raw.forms : []);
    if (!reader || stream.closed) return;
    if (stream.blocked) return;
    let text = "";
    const past = stream.position !== tail.changeSeq;
    if (
      reader.revisionId !== stream.revisionId ||
      stream.erased !== tail.erased ||
      (past && !raw && stream.position < tail.changeSeq) ||
      stream.position > (raw ? raw.upto : tail.changeSeq)
    ) {
      // Whatever the browser reads now is at least this new.
      stream.position = Math.max(tail.changeSeq, raw ? raw.upto : 0);
      stream.revisionId = reader.revisionId;
      stream.erased = tail.erased;
      text += frame(
        "reload",
        { revisionId: reader.revisionId, changeSeq: stream.position },
        stream.position,
      );
    } else if (raw && raw.upto > stream.position) {
      const seen = liveChanges(raw, reader, stream.position);
      stream.position = raw.upto;
      text += seen.changes.length
        ? frame("changes", { ...seen, changeSeq: raw.upto }, raw.upto)
        : `id: ${raw.upto}\n\n`;
    }
    if (reader.editor && stream.hereKey !== tail.hereKey) {
      stream.hereKey = tail.hereKey;
      text += frame("here", { here: tail.here });
    } else if (!reader.editor && stream.hereKey !== null) {
      // They may no longer edit: they are told nobody is here.
      stream.hereKey = null;
      text += frame("here", { here: [] });
    }
    if (text) write(stream, text);
  }
  /** The stream's access now, or null after ending it or on an outage. */
  async function decide(stream, how, forms = []) {
    try {
      const reader = await limited(() =>
        stream.closed
          ? null
          : stream.run(() =>
              live[how]({
                actor: stream.actor,
                documentId: stream.documentId,
                ...(forms?.length ? { forms } : {}),
              }),
            ),
      );
      if (reader) stream.editor = reader.editor;
      return reader;
    } catch (error) {
      const code = codeOf(error);
      if (ACCESS_LOST.includes(code)) finish(stream, "access", error);
      else if (SESSION_LOST.includes(code)) finish(stream, "session", error);
      else if (code === "table-unreadable") finish(stream, "lifetime", error);
      // Anything else is an outage: nothing is sent, and the next tick or
      // beat decides again.
      return null;
    }
  }

  // ---- one stream ----
  function write(stream, text) {
    if (stream.closed) return;
    const ok = stream.res.write(text);
    if (stream.res.writableLength > limits.maxBufferedBytes)
      return finish(stream, "slow-consumer");
    if (ok || stream.blocked) return;
    stream.blocked = true;
    stream.timers.drain = timers.setTimeout(
      () => finish(stream, "slow-consumer"),
      limits.drainMs,
    );
    stream.res.once("drain", () => {
      if (stream.closed) return;
      timers.clearTimeout(stream.timers.drain);
      stream.timers.drain = null;
      stream.blocked = false;
      const room = rooms.get(stream.documentId);
      if (room?.tail) turn(room);
    });
  }
  async function beat(stream) {
    // One beat at a time: a slow database never piles them up. A browser
    // that reads nothing leaves no sign of life.
    if (stream.closed || stream.beating || stream.blocked) return;
    stream.beating = true;
    try {
      await decide(stream, "beat");
    } finally {
      stream.beating = false;
    }
  }
  function scheduleSession(stream) {
    timers.clearTimeout(stream.timers.expiry);
    timers.clearTimeout(stream.timers.recheck);
    const left = stream.actor.expiresAt - clock();
    if (!(left > 0)) return finish(stream, "session");
    stream.timers.expiry = timers.setTimeout(
      () => finish(stream, "session"),
      Math.min(left, MAX_TIMER_MS),
    );
    if (left <= RECHECK_LEAD_MS) return;
    stream.timers.recheck = timers.setTimeout(
      () => void stream.run(() => recheck(stream)),
      Math.min(limits.recheckMs, left - RECHECK_LEAD_MS, MAX_TIMER_MS),
    );
  }
  async function recheck(stream) {
    let actor;
    try {
      actor = await stream.reauthenticate();
    } catch (error) {
      return finish(stream, "session", error);
    }
    if (stream.closed) return;
    if (
      actor?.id !== stream.actor.id ||
      actor.sessionId !== stream.actor.sessionId ||
      !Number.isFinite(actor.expiresAt)
    )
      return finish(stream, "session");
    stream.actor = actor;
    scheduleSession(stream);
  }
  const ENDS = { access: "access", session: "session", lifetime: "lifetime" };
  function finish(stream, reason, error) {
    if (stream.closed) return;
    stream.closed = true;
    for (const timer of Object.values(stream.timers)) {
      timers.clearTimeout(timer);
      timers.clearInterval(timer);
    }
    const room = rooms.get(stream.documentId);
    room?.streams.delete(stream);
    if (room && !room.streams.size) rooms.delete(stream.documentId);
    stream.release();
    if (!rooms.size) stopTail();
    // Never the table or the person: presence leaves no trace in the logs.
    log({
      event: "table-stream-closed",
      requestId: stream.requestId,
      reason,
      ...(error ? { code: codeOf(error) } : {}),
    });
    try {
      if (reason !== "client-closed")
        stream.res.write(frame("end", { reason: ENDS[reason] ?? "lifetime" }));
      stream.res.end();
    } catch {
      stream.res.destroy?.();
    }
  }

  return Object.freeze({
    limits,
    /**
     * Opens a stream on `res` for `actor` on `documentId`, after the
     * capacity bounds and the access decision (both before any byte).
     * `after`: the last change number the browser holds; absent, the stream
     * starts where the table is now. Resolves once the first frame is out.
     */
    async open({ res, actor, documentId, after, reauthenticate, requestId }) {
      if (closed) throw new StoreError("store-unavailable");
      if (typeof actor?.id !== "string" || typeof reauthenticate !== "function")
        throw new StoreError("authentication-required");
      const release = reserve(actor.id);
      let stream;
      try {
        const reader = await live.beat({ actor, documentId });
        const now = (await live.tail([documentId])).get(documentId);
        if (!now) throw new StoreError("not-found");
        if (closed) throw new StoreError("store-unavailable");
        if (res.destroyed || res.writableEnded) return release();
        stream = {
          documentId,
          actor,
          res,
          requestId,
          reauthenticate,
          release,
          position: after ?? now.changeSeq,
          revisionId: reader.revisionId,
          erased: now.erased,
          editor: reader.editor,
          hereKey: null,
          closed: false,
          blocked: false,
          beating: false,
          timers: {},
          // Decisions run in this request's own scope, whoever wakes them.
          run: AsyncResource.bind((fn) => fn()),
        };
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
        });
        let room = rooms.get(documentId);
        if (!room) {
          room = {
            documentId,
            streams: new Set(),
            tail: null,
            turning: false,
            dirty: false,
          };
          rooms.set(documentId, room);
        }
        room.streams.add(stream);
        res.on("close", () => finish(stream, "client-closed"));
        write(
          stream,
          `retry: ${limits.retryMs}\n${frame(
            "open",
            {
              changeSeq: now.changeSeq,
              revisionId: reader.revisionId,
              erased: now.erased,
            },
            stream.position,
          )}`,
        );
      } catch (error) {
        release();
        throw error;
      }
      if (stream.closed) return;
      stream.timers.heartbeat = timers.setInterval(() => {
        if (!stream.blocked) write(stream, ": heartbeat\n\n");
      }, limits.heartbeatMs);
      stream.timers.beat = timers.setInterval(
        () => void beat(stream),
        limits.beatMs,
      );
      stream.timers.lifetime = timers.setTimeout(
        () => finish(stream, "lifetime"),
        limits.lifetimeMs,
      );
      scheduleSession(stream);
      startTail();
      // Who is here, to this person and the others, without waiting a tick.
      wakeAll();
    },
    /** A write in this process changed the table: ask at once. */
    wake(documentId) {
      if (!closed && rooms.has(documentId)) wakeAll();
    },
    /** Open streams, open tables and reserved places (tests, diagnostics). */
    size: () => ({
      streams: [...rooms.values()].reduce((n, r) => n + r.streams.size, 0),
      tables: rooms.size,
      reserved,
    }),
    /** Ends every stream and stops the tail (server shutdown). */
    close() {
      closed = true;
      for (const room of [...rooms.values()])
        for (const stream of [...room.streams]) finish(stream, "lifetime");
      stopTail();
    },
  });
}

/** What makes a different list of people: who, their name and colour. */
const faceOf = ({ id, displayName, markerColor }) => [
  id,
  displayName,
  markerColor,
];

/**
 * `services` with each of `methods` waking the table's streams once its write
 * is done. `hub()` answers the hub, or null while the stream is off.
 */
export function wakingOn(services, methods, hub) {
  const out = { ...services };
  for (const name of methods)
    if (typeof services[name] === "function")
      out[name] = async (input) => {
        const result = await services[name](input);
        hub()?.wake(String(input?.documentId).toLowerCase());
        return result;
      };
  return Object.freeze(out);
}
