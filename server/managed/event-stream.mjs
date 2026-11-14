import { AsyncResource } from "node:async_hooks";
import { CursorError, cursorContextFromActor } from "./cursors.mjs";
import { DELIVERED_EVENT_TYPES, EVENT_PAGE_LIMIT } from "./event-services.mjs";
import { logSafely } from "./http.mjs";
import { StoreError } from "./store-errors.mjs";

/** The types a frame may name: the filter's own ruled types, checked again here. */
const DELIVERED = new Set(DELIVERED_EVENT_TYPES);

/**
 * DG-338: the bounds of the change stream (`GET /api/v1/events`). Every
 * value is a ceiling the process enforces, never a client choice.
 *
 * - `heartbeatMs`: a comment frame (carrying a freshly sealed resume ID)
 *   at least this often, under the server's 15 s socket timeout.
 * - `tailMs`: how often the process's one outbox tail reads the event
 *   clock while any stream is open (one small read for the whole process).
 * - `fallbackMs`: each stream rescans from its cursor at least this often
 *   even without a wake, so a missed or failed tail costs latency only.
 * - `recheckMs`: the session is authenticated again at least this often
 *   (and before its evidence expires); a refusal closes the stream.
 * - `lifetimeMs`: a stream closes after this long; the browser reconnects
 *   with its resume ID and passes every connect check again.
 * - `drainMs`, `maxBufferedBytes`: a consumer that leaves frames unread
 *   this long, or this many bytes, is closed (no unbounded buffer).
 * - `perActor`, `perProcess`: concurrent streams; one more is 429.
 * - `scanConcurrency`, `pagesPerTurn`: delivery scans run at most this many
 *   at a time for the process, each at most this many outbox pages before
 *   it yields to the other streams.
 * - `retryMs`: the reconnect delay the stream tells the browser.
 */
export const EVENT_STREAM_LIMITS = Object.freeze({
  heartbeatMs: 10000,
  tailMs: 1000,
  fallbackMs: 30000,
  recheckMs: 60000,
  lifetimeMs: 30 * 60 * 1000,
  drainMs: 30000,
  maxBufferedBytes: 256 * 1024,
  perActor: 8,
  perProcess: 500,
  scanConcurrency: 4,
  pagesPerTurn: 10,
  retryMs: 3000,
});

/** The cursor purpose of a resume ID (cursors.mjs binds it). */
export const EVENT_CURSOR_PURPOSE = "events";
const SEQUENCE = /^(0|[1-9][0-9]{0,18})$/;
const MAX_SEQUENCE = 9223372036854775807n;
const MAX_TIMER_MS = 2147483647;
const REASON_CODE = /^[a-z][a-z0-9-]{0,63}$/;
/**
 * The cursor codec's refusal of an actor's session evidence when sealing or
 * resuming (cursors.mjs `validateContext` and `encode`: `cursor-context-invalid`,
 * `cursor-context-expired`). Only this is a denial of the session.
 */
const isSessionEvidenceRefusal = (error) =>
  error instanceof TypeError &&
  typeof error.message === "string" &&
  error.message.startsWith("cursor-context-");
/** No session recheck is scheduled within this long of the evidence expiry. */
const RECHECK_LEAD_MS = 5000;

const sequence = (value) =>
  typeof value === "string" &&
  SEQUENCE.test(value) &&
  BigInt(value) <= MAX_SEQUENCE;

function checkedLimits(overrides = {}) {
  const limits = { ...EVENT_STREAM_LIMITS };
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (!Object.hasOwn(EVENT_STREAM_LIMITS, key))
      throw new Error("Unknown event stream limit.");
    if (!Number.isSafeInteger(value) || value < 1 || value > MAX_TIMER_MS)
      throw new Error("Invalid event stream limit.");
    limits[key] = value;
  }
  // The socket timeout (app.mjs) closes a connection silent for 15 s.
  if (limits.heartbeatMs >= 15000)
    throw new Error("The heartbeat must stay under the socket timeout.");
  return Object.freeze(limits);
}

/**
 * The change stream of the hosted server (DG-338, RS-28 stage 2). One hub
 * per process holds every open stream, one outbox tail, and the scan queue.
 *
 * Delivery: each stream keeps a cursor, the outbox sequence it has delivered
 * up to, and reads onward only through `events.listVisible` for its own
 * actor, so every event is authorized for that reader at delivery time
 * against current facts (a revoked reader stops receiving at the next event)
 * and only a type with a reader rule (`DELIVERED_EVENT_TYPES`: since DG-339
 * `document.changed`, `comment.changed`, `design.changed`,
 * `publication.created`, `catalog.changed`, `release.available`,
 * `inbox.changed`) is ever delivered (the filter withholds every other
 * type). Nothing is cached between scans except the actor's identity
 * evidence, which each scan's transaction rechecks against the session row.
 *
 * Wake-up: the outbox tail reads the event clock every `tailMs` while any
 * stream is open and wakes the streams behind it; each stream also rescans
 * every `fallbackMs`, so a missed wake only delays delivery.
 *
 * Resume IDs: an outbox sequence is never sent in the clear (the gaps would
 * count other people's hidden events). Each event's SSE `id` and every
 * heartbeat's `id` is the position sealed with the cursor codec (AEAD, bound
 * to tenant, actor, session, identity evidence and expiry; cursors.mjs), so
 * the browser's `Last-Event-ID` resumes exactly after what it received. A
 * heartbeat reseals the position every time, so its ID changes whether or
 * not hidden events passed, and reveals nothing.
 *
 * `events`: `createEventServices` (listVisible, head, tail). `codec`: a
 * `createCursorCodec`. `limits`: overrides of `EVENT_STREAM_LIMITS`.
 */
export function createEventStreamHub({
  events,
  codec,
  tenantId,
  clock = Date.now,
  logger,
  limits: overrides,
  timers = globalThis,
} = {}) {
  if (
    typeof events?.listVisible !== "function" ||
    typeof events?.head !== "function" ||
    typeof events?.tail !== "function" ||
    typeof codec?.encode !== "function" ||
    typeof codec?.decode !== "function" ||
    typeof tenantId !== "string" ||
    !tenantId ||
    typeof clock !== "function"
  )
    throw new Error("The event stream requires its services.");
  const limits = checkedLimits(overrides);
  const log = (entry) => logSafely(logger ?? (() => {}), entry);
  // The tail runs in the context the hub was created in (the composition),
  // never in the request scope of whichever stream happened to start it.
  const detached = AsyncResource.bind((fn) => fn());
  const streams = new Set();
  const perActor = new Map();
  let reserved = 0;
  let closed = false;

  function reserve(actorId) {
    if (
      reserved >= limits.perProcess ||
      (perActor.get(actorId) ?? 0) >= limits.perActor
    )
      throw new StoreError("capacity-exceeded");
    reserved++;
    perActor.set(actorId, (perActor.get(actorId) ?? 0) + 1);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      reserved--;
      const left = perActor.get(actorId) - 1;
      if (left > 0) perActor.set(actorId, left);
      else perActor.delete(actorId);
    };
  }

  const contextOf = (actor) => cursorContextFromActor(actor, { tenantId });
  function seal(stream, position) {
    return codec.encode({
      purpose: EVENT_CURSOR_PURPOSE,
      // No policy version is bound: every event is authorized again at
      // delivery, so a policy change never invalidates a position.
      context: { ...contextOf(stream.actor), policyVersion: "events" },
      filters: {},
      limit: EVENT_PAGE_LIMIT,
      position,
    });
  }
  function resume(actor, text) {
    const { position } = codec.decode(text, {
      purpose: EVENT_CURSOR_PURPOSE,
      context: contextOf(actor),
      filters: {},
      limit: EVENT_PAGE_LIMIT,
    });
    if (!sequence(position)) throw new CursorError();
    return position;
  }

  // ---- the process's outbox tail ----
  let tailTimer = null,
    tailBusy = false,
    tailFailing = false,
    knownHead = 0n;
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
    if (tailBusy || !streams.size) return;
    tailBusy = true;
    try {
      const head = await events.tail();
      if (!sequence(head)) throw new StoreError("store-unavailable");
      if (BigInt(head) > knownHead) knownHead = BigInt(head);
      if (tailFailing) log({ event: "event-tail-recovered" });
      tailFailing = false;
      for (const stream of streams)
        if (BigInt(stream.position) < knownHead) request(stream);
    } catch (error) {
      // Logged once per outage; the streams' fallback scans keep going.
      if (!tailFailing)
        log({ event: "event-tail-failed", code: codeOf(error) });
      tailFailing = true;
    } finally {
      tailBusy = false;
    }
  }

  // ---- the scan queue: at most `scanConcurrency` scans for the process ----
  const queue = new Set();
  let running = 0;
  function request(stream) {
    if (stream.closed) return;
    if (stream.scanning || stream.blocked) {
      stream.dirty = true;
      return;
    }
    queue.add(stream);
    pump();
  }
  function pump() {
    while (running < limits.scanConcurrency && queue.size) {
      const stream = queue.values().next().value;
      queue.delete(stream);
      if (stream.closed) continue;
      if (stream.blocked) {
        stream.dirty = true;
        continue;
      }
      running++;
      stream.scanning = true;
      stream.dirty = false;
      stream
        .run(() => scan(stream))
        .catch((error) => finish(stream, "delivery-failed", error))
        .finally(() => {
          running--;
          stream.scanning = false;
          if (stream.dirty && !stream.closed && !stream.blocked) {
            stream.dirty = false;
            queue.add(stream);
          }
          pump();
        });
    }
  }
  async function scan(stream) {
    for (let page = 0; page < limits.pagesPerTurn; page++) {
      // Every event at or below a head read earlier is committed, so an
      // empty page means nothing exists up to it.
      const target = knownHead;
      const result = await events.listVisible({
        actor: stream.actor,
        after: stream.position,
        limit: EVENT_PAGE_LIMIT,
        positions: true,
      });
      if (stream.closed) return;
      if (
        !Array.isArray(result?.items) ||
        !Array.isArray(result.positions) ||
        result.positions.length !== result.items.length ||
        !sequence(result.nextAfter) ||
        BigInt(result.nextAfter) < BigInt(stream.position) ||
        result.positions.some(
          (p) =>
            !sequence(p) ||
            BigInt(p) <= BigInt(stream.position) ||
            BigInt(p) > BigInt(result.nextAfter),
        )
      )
        throw new StoreError("store-unavailable");
      let text = "";
      for (let i = 0; i < result.items.length; i++) {
        const item = result.items[i];
        // The filter's own guarantee, checked again at the transport.
        if (!DELIVERED.has(item?.type))
          throw new StoreError("store-unavailable");
        text += `id: ${seal(stream, result.positions[i])}\nevent: ${item.type}\ndata: ${JSON.stringify(item)}\n\n`;
      }
      if (text && !write(stream, text)) {
        if (stream.closed) return;
      }
      if (!result.items.length && result.nextAfter === stream.position) {
        if (target > BigInt(stream.position)) stream.position = String(target);
        return;
      }
      stream.position = result.nextAfter;
      if (BigInt(stream.position) >= target || stream.blocked) {
        if (stream.blocked) stream.dirty = true;
        return;
      }
    }
    // More to read: yield to the other streams and come back.
    stream.dirty = true;
  }

  // ---- one stream ----
  function write(stream, text) {
    if (stream.closed) return false;
    const ok = stream.res.write(text);
    if (stream.res.writableLength > limits.maxBufferedBytes) {
      finish(stream, "slow-consumer");
      return false;
    }
    if (!ok && !stream.blocked) {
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
        if (stream.dirty) {
          stream.dirty = false;
          request(stream);
        }
      });
    }
    return ok;
  }
  function heartbeat(stream) {
    if (stream.closed || stream.blocked) return;
    try {
      write(stream, `: heartbeat\nid: ${seal(stream, stream.position)}\n\n`);
    } catch (error) {
      // Sealing refuses an actor whose evidence has expired.
      finish(stream, "session-expired", error);
    }
  }
  function scheduleSession(stream) {
    timers.clearTimeout(stream.timers.expiry);
    timers.clearTimeout(stream.timers.recheck);
    const left = stream.actor.expiresAt - clock();
    if (!(left > 0)) return finish(stream, "session-expired");
    stream.timers.expiry = timers.setTimeout(
      () => finish(stream, "session-expired"),
      Math.min(left, MAX_TIMER_MS),
    );
    // Recheck at least every recheckMs and once more 5 s before the
    // evidence runs out (a recheck may extend it). Within those last 5 s no
    // recheck is due: the expiry closes the stream, and the browser
    // reconnects through every connect check.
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
      !actor ||
      actor.id !== stream.actor.id ||
      actor.sessionId !== stream.actor.sessionId ||
      !Number.isFinite(actor.expiresAt)
    )
      return finish(stream, "session");
    stream.actor = actor;
    scheduleSession(stream);
  }
  function finish(stream, reason, error) {
    if (stream.closed) return;
    stream.closed = true;
    for (const timer of Object.values(stream.timers)) {
      timers.clearTimeout(timer);
      timers.clearInterval(timer);
    }
    queue.delete(stream);
    streams.delete(stream);
    stream.release();
    if (!streams.size) stopTail();
    log({
      event: "event-stream-closed",
      requestId: stream.requestId,
      reason,
      ...(error ? { code: codeOf(error) } : {}),
    });
    try {
      // A clean end: the browser reconnects with its resume ID and passes
      // every connect check again (a revoked session gets 401 there).
      stream.res.end();
    } catch {
      stream.res.destroy?.();
    }
  }

  return Object.freeze({
    limits,
    /**
     * Opens a stream on `res` for an authenticated `actor`, after the
     * capacity bounds, the resume ID (`lastEventId`, 400 `invalid-cursor`
     * when it is not this session's) and a session recheck in the head
     * read. Throws before any byte is written; resolves once the stream's
     * first frame is out. `reauthenticate()` authenticates the request's
     * session again and returns the current actor.
     */
    async open({ res, actor, lastEventId, reauthenticate, requestId }) {
      if (closed) throw new StoreError("store-unavailable");
      if (typeof actor?.id !== "string" || typeof reauthenticate !== "function")
        throw new StoreError("authentication-required");
      const release = reserve(actor.id);
      let stream, opening;
      try {
        const resumed =
          lastEventId === undefined ? null : resume(actor, lastEventId);
        const head = await events.head({ actor });
        if (!sequence(head)) throw new StoreError("store-unavailable");
        // A position past the head was not sealed by this outbox (a restored
        // database, say): the browser starts over instead of waiting.
        if (resumed !== null && BigInt(resumed) > BigInt(head))
          throw new CursorError();
        if (closed) throw new StoreError("store-unavailable");
        if (BigInt(head) > knownHead) knownHead = BigInt(head);
        stream = {
          actor,
          res,
          requestId,
          reauthenticate,
          release,
          position: resumed ?? head,
          closed: false,
          scanning: false,
          dirty: false,
          blocked: false,
          timers: {},
          // Scans and rechecks run in this request's own scope (its acting
          // person and its cost line), whoever wakes them.
          run: AsyncResource.bind((fn) => fn()),
        };
        // Sealing first: an actor whose evidence cannot seal is refused
        // before any byte is written.
        opening = `retry: ${limits.retryMs}\nid: ${seal(stream, stream.position)}\n: open\n\n`;
        if (res.destroyed || res.writableEnded) {
          release();
          return;
        }
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "X-Accel-Buffering": "no",
        });
        streams.add(stream);
      } catch (error) {
        release();
        // Only the cursor codec refusing the actor's session evidence
        // (cursor-context-invalid, cursor-context-expired) is a denial of
        // the session: 401, and the route clears the cookie. Any other
        // error, a programming error included, stays an outage (503
        // service-unavailable) and never signs the person out.
        throw isSessionEvidenceRefusal(error)
          ? new StoreError("authentication-required")
          : error;
      }
      res.on("close", () => finish(stream, "client-closed"));
      write(stream, opening);
      if (stream.closed) return;
      stream.timers.heartbeat = timers.setInterval(
        () => heartbeat(stream),
        limits.heartbeatMs,
      );
      stream.timers.fallback = timers.setInterval(
        () => request(stream),
        limits.fallbackMs,
      );
      stream.timers.lifetime = timers.setTimeout(
        () => finish(stream, "lifetime"),
        limits.lifetimeMs,
      );
      scheduleSession(stream);
      startTail();
      if (BigInt(stream.position) < knownHead) request(stream);
    },
    /** Open streams and reserved slots (tests and diagnostics). */
    size: () => ({ streams: streams.size, reserved }),
    /** Ends every stream and stops the tail (server shutdown). */
    close() {
      closed = true;
      for (const stream of [...streams]) finish(stream, "shutdown");
      stopTail();
    },
  });
}

function codeOf(error) {
  const code = error?.code;
  return typeof code === "string" && REASON_CODE.test(code) ? code : "internal";
}
