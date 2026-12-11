import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import {
  CursorError,
  createCursorCodec,
  cursorContextFromActor,
} from "../../server/managed/cursors.mjs";
import {
  EVENT_CURSOR_PURPOSE,
  EVENT_STREAM_LIMITS,
  createEventStreamHub,
} from "../../server/managed/event-stream.mjs";
import { eventRoutes } from "../../server/managed/routes/events.mjs";
import { COOKIE_NAMES } from "../../server/managed/routes/transport.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  EVENT_STREAM_ENVIRONMENT,
  EVENT_STREAM_LIFETIME_ENVIRONMENT,
  ManagedConfigError,
  loadManagedConfig,
} from "../../server/managed/config.mjs";

// DG-338: the change stream hub and route, over a fake outbox, fake timers
// and a fake response. The DB suite (scripts/integration/
// managed-event-stream.test.mjs) proves the same rules over PostgreSQL.

const TENANT = "tenant-1";
// The types the fake filter passes, written out here rather than imported
// from the filter, so a stream that drops a ruled type fails on its own.
const RULED_TYPES = [
  "document.changed",
  "comment.changed",
  "design.changed",
  "catalog.changed",
  "inbox.changed",
  // DG-339, owner decision 2026-11-12.
  "publication.created",
  "release.available",
  // Owner decision 2026-11-13 ("Live lock notice").
  "lock.changed",
];
const START = 1_800_000_000_000;

function fakeTimers() {
  let now = START,
    next = 1;
  const pending = new Map();
  const add = (fn, ms, every) => {
    const id = next++;
    pending.set(id, { fn, at: now + Math.max(1, ms), every });
    return id;
  };
  const clear = (id) => void pending.delete(id);
  return {
    clock: () => now,
    timers: {
      setTimeout: (fn, ms) => add(fn, ms, null),
      setInterval: (fn, ms) => add(fn, ms, Math.max(1, ms)),
      clearTimeout: clear,
      clearInterval: clear,
    },
    pending: () => pending.size,
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        let id = null,
          due = null;
        for (const [key, timer] of pending)
          if (timer.at <= end && (!due || timer.at < due.at))
            [id, due] = [key, timer];
        if (!due) break;
        now = due.at;
        if (due.every) due.at += due.every;
        else pending.delete(id);
        due.fn();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

function actorFor(id, clock, extra = {}) {
  return {
    id,
    sessionId: `session-${id}`,
    sessionVersion: "1",
    identityVersion: "1",
    expiresAt: clock() + 600_000,
    ...extra,
  };
}

/** An outbox whose `listVisible` filters like event-services.mjs. */
function fakeEvents() {
  const rows = [];
  let head = 0n;
  const revoked = new Set();
  const calls = { list: 0, tail: 0 };
  let tailFails = false;
  const check = (actor) => {
    if (revoked.has(actor.id)) throw new StoreError("authentication-required");
  };
  return {
    calls,
    revoke: (id) => revoked.add(id),
    failTail: (value) => (tailFails = value),
    /** Appends one event; `readers` may read its document. */
    add({ type = "document.changed", readers = [], resourceId = "doc-1" }) {
      head += 1n;
      rows.push({
        sequence: head,
        readers: new Set(readers),
        item: {
          id: `00000000-0000-4000-8000-${String(head).padStart(12, "0")}`,
          type,
          resourceId,
          occurredAt: "2026-11-12T00:00:00.000Z",
          requestId: "req",
        },
      });
      return String(head);
    },
    bump: () => (head += 1n),
    async listVisible({ actor, after, limit, positions }) {
      calls.list++;
      check(actor);
      assert.equal(positions, true);
      const page = rows
        .filter((r) => r.sequence > BigInt(after))
        .slice(0, limit);
      const items = [],
        seqs = [];
      for (const row of page)
        if (RULED_TYPES.includes(row.item.type) && row.readers.has(actor.id)) {
          items.push({ ...row.item });
          seqs.push(String(row.sequence));
        }
      return {
        items,
        positions: seqs,
        nextAfter: page.length ? String(page.at(-1).sequence) : after,
      };
    },
    async head({ actor }) {
      check(actor);
      return String(head);
    },
    async tail() {
      calls.tail++;
      if (tailFails) throw new StoreError("store-unavailable");
      return String(head);
    },
  };
}

function fakeRes({ accept = () => true } = {}) {
  const res = new EventEmitter();
  res.frames = "";
  res.status = null;
  res.headers = null;
  res.ended = false;
  res.destroyed = false;
  res.writableEnded = false;
  res.writableLength = 0;
  res.headersSent = false;
  res.writeHead = (status, headers) => {
    res.status = status;
    res.headers = headers;
    res.headersSent = true;
  };
  res.write = (text) => {
    assert.ok(res.headersSent, "a frame before the head");
    assert.ok(!res.ended, "a frame after the end");
    res.frames += text;
    const ok = accept(text);
    if (!ok) res.writableLength += Buffer.byteLength(text);
    return ok;
  };
  res.end = () => {
    res.ended = true;
    res.writableEnded = true;
  };
  res.setHeader = (name, value) => {
    res.headers = { ...res.headers, [name]: value };
  };
  return res;
}

function setup({ limits = {}, codecTtl } = {}) {
  const t = fakeTimers();
  const events = fakeEvents();
  const codec = createCursorCodec({
    keys: [{ id: "k1", key: Buffer.alloc(32, 7) }],
    clock: t.clock,
    ...(codecTtl ? { ttlMs: codecTtl } : {}),
  });
  const logs = [];
  const hub = createEventStreamHub({
    events,
    codec,
    tenantId: TENANT,
    clock: t.clock,
    logger: (entry) => logs.push(entry),
    limits,
    timers: t.timers,
  });
  const decode = (actor, id) =>
    codec.decode(id, {
      purpose: EVENT_CURSOR_PURPOSE,
      context: cursorContextFromActor(actor, { tenantId: TENANT }),
      filters: {},
      limit: 100,
    }).position;
  const seal = (actor, position) =>
    codec.encode({
      purpose: EVENT_CURSOR_PURPOSE,
      context: {
        ...cursorContextFromActor(actor, { tenantId: TENANT }),
        policyVersion: "events",
      },
      filters: {},
      limit: 100,
      position,
    });
  return { t, events, codec, hub, logs, decode, seal };
}

const frames = (res) =>
  res.frames
    .split("\n\n")
    .filter(Boolean)
    .map((block) => {
      const frame = { comments: [] };
      for (const line of block.split("\n")) {
        if (line.startsWith(":")) frame.comments.push(line.slice(1).trim());
        else {
          const at = line.indexOf(": ");
          frame[line.slice(0, at)] = line.slice(at + 2);
        }
      }
      return frame;
    });
const delivered = (res) =>
  frames(res)
    .filter((f) => f.event)
    .map((f) => ({ event: f.event, ...JSON.parse(f.data) }));

async function openStream(ctx, actor, options = {}) {
  const res = options.res ?? fakeRes();
  await ctx.hub.open({
    res,
    actor,
    lastEventId: options.lastEventId,
    requestId: "request-1",
    reauthenticate: options.reauthenticate ?? (async () => actor),
  });
  await settle();
  return res;
}

test("a stream opens with a sealed resume ID at the head and replays nothing", async () => {
  const ctx = setup();
  const alice = actorFor("alice", ctx.t.clock);
  ctx.events.add({ readers: ["alice"] });
  ctx.events.add({ readers: ["alice"] });
  const res = await openStream(ctx, alice);
  assert.equal(res.status, 200);
  assert.equal(res.headers["Content-Type"], "text/event-stream; charset=utf-8");
  const [first] = frames(res);
  assert.equal(first.retry, String(EVENT_STREAM_LIMITS.retryMs));
  assert.deepEqual(first.comments, ["open"]);
  assert.doesNotMatch(first.id, /^\d+$/, "a sequence is never sent in clear");
  assert.equal(ctx.decode(alice, first.id), "2");
  assert.deepEqual(delivered(res), []);
  ctx.hub.close();
});

test("the outbox tail wakes the stream; only events the reader may read arrive, each with its own resume ID", async () => {
  const ctx = setup();
  const alice = actorFor("alice", ctx.t.clock);
  const res = await openStream(ctx, alice);
  ctx.events.add({ readers: ["bob"], resourceId: "bob-private" });
  ctx.events.add({ readers: ["alice"], resourceId: "shared" });
  ctx.events.add({ type: "folder.policy.changed", readers: ["alice"] });
  ctx.events.add({ readers: ["alice", "bob"], resourceId: "shared-2" });
  await ctx.t.advance(EVENT_STREAM_LIMITS.tailMs);
  const got = delivered(res);
  assert.deepEqual(
    got.map((e) => [e.event, e.resourceId]),
    [
      ["document.changed", "shared"],
      ["document.changed", "shared-2"],
    ],
  );
  const ids = frames(res)
    .filter((f) => f.event)
    .map((f) => ctx.decode(alice, f.id));
  assert.deepEqual(ids, ["2", "4"]);
  ctx.hub.close();
});

test("DG-339: comment, design and catalog notices go out under their own event name", async () => {
  const ctx = setup();
  const alice = actorFor("alice", ctx.t.clock);
  const res = await openStream(ctx, alice);
  ctx.events.add({ type: "comment.changed", readers: ["alice"] });
  ctx.events.add({ type: "design.changed", readers: ["alice"] });
  ctx.events.add({
    type: "catalog.changed",
    readers: ["alice"],
    resourceId: null,
  });
  ctx.events.add({
    type: "inbox.changed",
    readers: ["alice"],
    resourceId: "alice",
  });
  await ctx.t.advance(EVENT_STREAM_LIMITS.tailMs);
  const got = delivered(res);
  assert.deepEqual(
    got.map((e) => [e.event, e.type, e.resourceId]),
    [
      ["comment.changed", "comment.changed", "doc-1"],
      ["design.changed", "design.changed", "doc-1"],
      ["catalog.changed", "catalog.changed", null],
      ["inbox.changed", "inbox.changed", "alice"],
    ],
  );
  assert.ok(!res.ended, "a ruled type keeps the stream open");
  ctx.hub.close();
});

test("DG-339: publication and release notices go out under their own event name", async () => {
  const ctx = setup();
  const alice = actorFor("alice", ctx.t.clock);
  const res = await openStream(ctx, alice);
  ctx.events.add({ type: "publication.created", readers: ["alice"] });
  ctx.events.add({
    type: "release.available",
    readers: ["alice"],
    resourceId: null,
  });
  await ctx.t.advance(EVENT_STREAM_LIMITS.tailMs);
  assert.deepEqual(
    delivered(res).map((e) => [e.event, e.type, e.resourceId]),
    [
      ["publication.created", "publication.created", "doc-1"],
      ["release.available", "release.available", null],
    ],
  );
  assert.ok(!res.ended, "a ruled type keeps the stream open");
  ctx.hub.close();
});

test("withheld types never reach the wire, even if the filter returned one", async () => {
  const ctx = setup();
  const alice = actorFor("alice", ctx.t.clock);
  const res = await openStream(ctx, alice);
  const list = ctx.events.listVisible;
  ctx.events.listVisible = async (input) => {
    const page = await list(input);
    return {
      ...page,
      items: page.items.map((item) => ({ ...item, type: "access.revoked" })),
    };
  };
  ctx.events.add({ readers: ["alice"] });
  await ctx.t.advance(EVENT_STREAM_LIMITS.tailMs);
  assert.deepEqual(delivered(res), []);
  assert.doesNotMatch(res.frames, /access\.revoked/);
  assert.ok(res.ended, "the stream fails closed");
  assert.deepEqual(ctx.hub.size(), { streams: 0, reserved: 0 });
});

test("Last-Event-ID resumes after the last delivered event (catch-up)", async () => {
  const ctx = setup();
  const alice = actorFor("alice", ctx.t.clock);
  ctx.events.add({ readers: ["alice"], resourceId: "before" });
  const cursor = ctx.seal(alice, "1");
  ctx.events.add({ readers: ["alice"], resourceId: "missed-1" });
  ctx.events.add({ readers: ["bob"], resourceId: "hidden" });
  ctx.events.add({ readers: ["alice"], resourceId: "missed-2" });
  const res = await openStream(ctx, alice, { lastEventId: cursor });
  assert.deepEqual(
    delivered(res).map((e) => e.resourceId),
    ["missed-1", "missed-2"],
  );
  ctx.hub.close();
});

test("a resume ID of another person, a tampered one, or one past the head is 400 before any byte", async () => {
  const ctx = setup();
  const alice = actorFor("alice", ctx.t.clock);
  const bob = actorFor("bob", ctx.t.clock);
  ctx.events.add({ readers: ["alice"] });
  for (const lastEventId of [
    ctx.seal(bob, "0"),
    "not-a-cursor",
    ctx.seal(alice, "5"),
    ctx.seal(alice, "-1"),
  ]) {
    const res = fakeRes();
    await assert.rejects(
      ctx.hub.open({
        res,
        actor: alice,
        lastEventId,
        requestId: "r",
        reauthenticate: async () => alice,
      }),
      (error) => error instanceof CursorError,
    );
    assert.equal(res.status, null);
    assert.equal(res.frames, "");
  }
  assert.deepEqual(ctx.hub.size(), { streams: 0, reserved: 0 });
});

test("streams are capped per person and per process (429), and a closed stream frees its slot", async () => {
  const ctx = setup({ limits: { perActor: 2, perProcess: 3 } });
  const alice = actorFor("alice", ctx.t.clock);
  const bob = actorFor("bob", ctx.t.clock);
  const carol = actorFor("carol", ctx.t.clock);
  const a1 = await openStream(ctx, alice);
  await openStream(ctx, alice);
  await assert.rejects(openStream(ctx, alice), { code: "capacity-exceeded" });
  await openStream(ctx, bob);
  await assert.rejects(openStream(ctx, carol), { code: "capacity-exceeded" });
  a1.emit("close");
  assert.deepEqual(ctx.hub.size(), { streams: 2, reserved: 2 });
  await openStream(ctx, carol);
  ctx.hub.close();
  assert.deepEqual(ctx.hub.size(), { streams: 0, reserved: 0 });
});

test("a heartbeat with a freshly sealed ID keeps the socket under its 15 s timeout", async () => {
  const ctx = setup();
  const alice = actorFor("alice", ctx.t.clock);
  const res = await openStream(ctx, alice);
  assert.ok(EVENT_STREAM_LIMITS.heartbeatMs < 15000);
  await ctx.t.advance(EVENT_STREAM_LIMITS.heartbeatMs);
  await ctx.t.advance(EVENT_STREAM_LIMITS.heartbeatMs);
  const beats = frames(res).filter((f) => f.comments.includes("heartbeat"));
  assert.equal(beats.length, 2);
  assert.notEqual(beats[0].id, beats[1].id, "the ID is resealed each time");
  assert.equal(ctx.decode(alice, beats[1].id), "0");
  assert.throws(
    () =>
      createEventStreamHub({
        events: ctx.events,
        codec: ctx.codec,
        tenantId: TENANT,
        limits: { heartbeatMs: 15000 },
      }),
    /socket timeout/,
  );
  ctx.hub.close();
});

test("a missed wake is caught by the fallback scan", async () => {
  const ctx = setup();
  const alice = actorFor("alice", ctx.t.clock);
  const res = await openStream(ctx, alice);
  ctx.events.failTail(true);
  ctx.events.add({ readers: ["alice"], resourceId: "late" });
  await ctx.t.advance(EVENT_STREAM_LIMITS.tailMs * 3);
  assert.deepEqual(delivered(res), []);
  await ctx.t.advance(EVENT_STREAM_LIMITS.fallbackMs);
  assert.deepEqual(
    delivered(res).map((e) => e.resourceId),
    ["late"],
  );
  assert.equal(
    ctx.logs.filter((l) => l.event === "event-tail-failed").length,
    1,
    "one log line per tail outage",
  );
  ctx.hub.close();
});

test("a revoked session stops the stream: the scan refuses and the recheck closes", async () => {
  const ctx = setup();
  const alice = actorFor("alice", ctx.t.clock);
  let valid = true;
  const res = await openStream(ctx, alice, {
    reauthenticate: async () => {
      if (!valid) throw new StoreError("authentication-required");
      return alice;
    },
  });
  ctx.events.revoke("alice");
  ctx.events.add({ readers: ["alice"], resourceId: "after-revocation" });
  await ctx.t.advance(EVENT_STREAM_LIMITS.tailMs);
  assert.deepEqual(delivered(res), []);
  assert.ok(res.ended);
  // The recheck alone also closes (scan not involved).
  const ctx2 = setup();
  const bob = actorFor("bob", ctx2.t.clock);
  const res2 = await openStream(ctx2, bob, {
    reauthenticate: async () => {
      if (!valid) throw new StoreError("authentication-required");
      return bob;
    },
  });
  valid = false;
  await ctx2.t.advance(EVENT_STREAM_LIMITS.recheckMs);
  assert.ok(res2.ended);
  assert.ok(
    ctx2.logs.some(
      (l) => l.event === "event-stream-closed" && l.reason === "session",
    ),
  );
});

test("a recheck that returns another person or session closes the stream", async () => {
  const ctx = setup();
  const alice = actorFor("alice", ctx.t.clock);
  const res = await openStream(ctx, alice, {
    reauthenticate: async () => ({ ...alice, sessionId: "other" }),
  });
  await ctx.t.advance(EVENT_STREAM_LIMITS.recheckMs);
  assert.ok(res.ended);
});

test("the stream closes when the session evidence expires", async () => {
  // A heartbeat after the expiry would also refuse to seal; the expiry
  // timer must close the stream before the next one is due.
  const ctx = setup({ limits: { heartbeatMs: 14_000 } });
  const alice = actorFor("alice", ctx.t.clock, {
    expiresAt: ctx.t.clock() + 20_000,
  });
  let rechecks = 0;
  const res = await openStream(ctx, alice, {
    // The recheck succeeds but never extends the evidence.
    reauthenticate: async () => {
      rechecks++;
      return alice;
    },
  });
  await ctx.t.advance(19_000);
  assert.ok(!res.ended);
  await ctx.t.advance(1_000);
  assert.ok(res.ended);
  // One recheck 5 s before the expiry, not a burst of them as it nears.
  assert.equal(rechecks, 1);
  assert.ok(
    ctx.logs.some(
      (l) =>
        l.event === "event-stream-closed" && l.reason === "session-expired",
    ),
  );
});

test("a consumer that stops reading is closed after drainMs; an over-full buffer at once", async () => {
  const ctx = setup({ limits: { maxBufferedBytes: 4096 } });
  const alice = actorFor("alice", ctx.t.clock);
  let accept = true;
  const res = await openStream(ctx, alice, {
    res: fakeRes({ accept: () => accept }),
  });
  accept = false;
  await ctx.t.advance(EVENT_STREAM_LIMITS.heartbeatMs);
  assert.ok(!res.ended);
  await ctx.t.advance(EVENT_STREAM_LIMITS.drainMs);
  assert.ok(res.ended);
  assert.ok(
    ctx.logs.some(
      (l) => l.event === "event-stream-closed" && l.reason === "slow-consumer",
    ),
  );

  // A blocked stream is not scanned (nothing more is queued for it) ...
  const blocked = await openStream(ctx, alice, {
    res: fakeRes({ accept: () => false }),
  });
  const before = blocked.frames.length;
  ctx.events.add({ readers: ["alice"] });
  await ctx.t.advance(EVENT_STREAM_LIMITS.tailMs);
  assert.equal(blocked.frames.length, before, "nothing queued while blocked");
  // ... and a socket buffer past the bound (one large page) closes at once.
  const full = await openStream(ctx, alice);
  full.writableLength = 5000;
  ctx.events.add({ readers: ["alice"] });
  await ctx.t.advance(EVENT_STREAM_LIMITS.tailMs);
  assert.ok(full.ended, "closed once the buffer passed the bound");
  ctx.hub.close();
});

test("a stream ends after its lifetime, and the hub's close ends every stream and the tail", async () => {
  const ctx = setup({ limits: { lifetimeMs: 60_000 } });
  const alice = actorFor("alice", ctx.t.clock);
  const res = await openStream(ctx, alice);
  await ctx.t.advance(60_000);
  assert.ok(res.ended);
  const again = await openStream(ctx, alice);
  ctx.hub.close();
  assert.ok(again.ended);
  assert.equal(ctx.t.pending(), 0, "no timer outlives the hub");
  await assert.rejects(openStream(ctx, alice), { code: "store-unavailable" });
});

// ---- the route ----

function routeRequest({ cookie, url = "/api/v1/events", headers = {} } = {}) {
  const distinct = {};
  if (cookie) distinct.cookie = [`${COOKIE_NAMES.session}=${cookie}`];
  for (const [name, value] of Object.entries(headers))
    distinct[name] = Array.isArray(value) ? value : [value];
  return { url, method: "GET", headersDistinct: distinct, headers: {} };
}
const subscribe = eventRoutes.find((r) => r.path === "/api/v1/events").handler;

test("route: off by setting is 503 events-disabled before any credential is read", async () => {
  let read = false;
  const identity = {
    authenticate: async () => {
      read = true;
    },
  };
  await assert.rejects(
    subscribe({
      req: routeRequest({ cookie: "token" }),
      res: fakeRes(),
      requestId: "r",
      dependencies: { identity },
    }),
    { status: 503, code: "events-disabled" },
  );
  // Off is checked first: a request without any cookie is 503 too, not 401.
  const anonymousRes = fakeRes();
  await assert.rejects(
    subscribe({
      req: routeRequest(),
      res: anonymousRes,
      requestId: "r",
      dependencies: { identity },
    }),
    { status: 503, code: "events-disabled" },
  );
  assert.equal(anonymousRes.headers?.["Set-Cookie"], undefined);
  assert.equal(read, false);
});

test("route: no session is 401; a refused session clears the cookie; a query or two Last-Event-IDs are 400", async () => {
  const ctx = setup();
  const alice = actorFor("alice", ctx.t.clock);
  const identity = {
    authenticate: async ({ sessionToken }) => {
      if (sessionToken !== "good")
        throw new StoreError("authentication-required");
      return alice;
    },
  };
  const deps = { identity, events: ctx.hub };
  const call = (req) => {
    const res = fakeRes();
    return {
      res,
      done: subscribe({ req, res, requestId: "r", dependencies: deps }),
    };
  };
  await assert.rejects(call(routeRequest()).done, { status: 401 });
  const refused = call(routeRequest({ cookie: "bad" }));
  await assert.rejects(refused.done, { status: 401 });
  assert.match(String(refused.res.headers?.["Set-Cookie"]), /atlas_session=;/);
  await assert.rejects(
    call(routeRequest({ cookie: "good", url: "/api/v1/events?x=1" })).done,
    { status: 400, code: "invalid-request" },
  );
  await assert.rejects(
    call(
      routeRequest({
        cookie: "good",
        headers: { "last-event-id": ["a", "b"] },
      }),
    ).done,
    { status: 400 },
  );
  await assert.rejects(
    call(routeRequest({ cookie: "good", headers: { "last-event-id": "x" } }))
      .done,
    { status: 400, code: "invalid-cursor" },
  );
  const ok = call(routeRequest({ cookie: "good" }));
  await ok.done;
  assert.equal(ok.res.status, 200);
  ctx.hub.close();
});

test("route: only the codec refusing the session evidence is 401; any other error while opening is 503 and keeps the cookie", async () => {
  const ctx = setup();
  const alice = actorFor("alice", ctx.t.clock);
  let actor = alice;
  const deps = {
    identity: { authenticate: async () => actor },
    events: ctx.hub,
  };
  const call = async () => {
    const res = fakeRes();
    let error = null;
    try {
      await subscribe({
        req: routeRequest({ cookie: "good" }),
        res,
        requestId: "r",
        dependencies: deps,
      });
    } catch (caught) {
      error = caught;
    }
    return { res, error };
  };
  // Session evidence the cursor codec refuses to seal (cursor-context-*):
  // a definitive denial, 401 and the cookie cleared.
  actor = { ...alice, expiresAt: ctx.t.clock() };
  const expired = await call();
  assert.equal(expired.error?.status, 401);
  assert.match(String(expired.res.headers?.["Set-Cookie"]), /atlas_session=;/);
  // A programming error (a TypeError of any other kind) while opening is an
  // outage: 503, and the person stays signed in.
  actor = alice;
  const head = ctx.events.head;
  ctx.events.head = async () => {
    throw new TypeError("Cannot read properties of undefined");
  };
  const broken = await call();
  assert.notEqual(broken.error?.status, 401);
  assert.equal(broken.error?.status, 503);
  assert.equal(broken.error?.code, "service-unavailable");
  assert.equal(broken.res.headers?.["Set-Cookie"], undefined);
  // The refused opens freed their slots: a healthy open still succeeds.
  ctx.events.head = head;
  const ok = await call();
  assert.equal(ok.error, null);
  assert.equal(ok.res.status, 200);
  ctx.hub.close();
});

test("the change stream lifetime setting is bounded whole milliseconds, absent by default", () => {
  assert.equal(
    EVENT_STREAM_LIFETIME_ENVIRONMENT,
    "ATLAS_EVENT_STREAM_LIFETIME_MS",
  );
  for (const value of [undefined, ""])
    assert.equal(
      Object.hasOwn(
        loadManagedConfig(
          value === undefined
            ? {}
            : { [EVENT_STREAM_LIFETIME_ENVIRONMENT]: value },
        ).services,
        "eventStreamLifetimeMs",
      ),
      false,
      JSON.stringify(value),
    );
  for (const [value, expected] of [
    ["60000", 60_000],
    ["600000", 600_000],
    ["1800000", 1_800_000],
  ])
    assert.equal(
      loadManagedConfig({ [EVENT_STREAM_LIFETIME_ENVIRONMENT]: value }).services
        .eventStreamLifetimeMs,
      expected,
    );
  for (const value of [
    "59999",
    "1800001",
    "0",
    "-60000",
    "600000.5",
    "6e5",
    " 600000",
    "600000\n",
    "ten minutes",
  ])
    assert.throws(
      () => loadManagedConfig({ [EVENT_STREAM_LIFETIME_ENVIRONMENT]: value }),
      (error) =>
        error instanceof ManagedConfigError &&
        error.setting === EVENT_STREAM_LIFETIME_ENVIRONMENT &&
        error.value === value,
      JSON.stringify(value),
    );
});

test("the change stream setting is off unless exactly true", () => {
  assert.equal(EVENT_STREAM_ENVIRONMENT, "ATLAS_EVENT_STREAM_ENABLED");
  for (const value of [undefined, "", "false", "1", "TRUE", " true", "true\n"])
    assert.equal(
      loadManagedConfig(
        value === undefined ? {} : { [EVENT_STREAM_ENVIRONMENT]: value },
      ).services.eventStreamEnabled,
      false,
      JSON.stringify(value),
    );
  assert.equal(
    loadManagedConfig({ [EVENT_STREAM_ENVIRONMENT]: "true" }).services
      .eventStreamEnabled,
    true,
  );
});
