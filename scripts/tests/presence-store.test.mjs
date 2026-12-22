import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  module: {
    ASKING_POLL_MS,
    HOLDER_BEAT_MS,
    LOCK_EVENT_COALESCE_MS,
    VIEW_POLL_MS,
    VIEW_STREAM_FALLBACK_MS,
    bannerKind,
    createPresence,
    presenceFaces,
    presenceStore,
  },
} = await runnerImport(`${root}/src/presence/presence-store.ts`, {
  root,
  configFile: false,
  logLevel: "error",
});
const {
  module: { LockError },
} = await runnerImport(`${root}/src/presence/lock-client.ts`, {
  root,
  configFile: false,
  logLevel: "error",
});

const ID = "doc-1";
const ADA = { id: "ada", displayName: "Ada", markerColor: 1 };
const BO = { id: "bo", displayName: "Bo", markerColor: 2 };
const lock = (extra = {}) => ({
  documentId: ID,
  holder: null,
  mine: false,
  expiresAt: null,
  takeoverRequest: null,
  viewers: [],
  heartbeatSeconds: 20,
  expirySeconds: 120,
  ...extra,
});
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** A stand-in for the tab's change stream: its state, its status listeners and its events. */
function fakeFeed() {
  let up = false;
  const status = new Set();
  const events = new Map();
  return {
    up: () => up,
    onStatus: (l) => (status.add(l), () => status.delete(l)),
    on: (type, l) => {
      if (!events.has(type)) events.set(type, new Set());
      events.get(type).add(l);
      return () => events.get(type).delete(l);
    },
    setUp(next, extra = {}) {
      up = next;
      for (const l of [...status])
        l({ up: next, resumed: false, reopened: false, ...extra });
    },
    emit(type, resourceId) {
      for (const l of [...(events.get(type) ?? [])])
        l({ id: "e", type, resourceId, occurredAt: "", requestId: "r" });
    },
    listeners: () =>
      status.size + [...events.values()].reduce((sum, s) => sum + s.size, 0),
  };
}

function setup({ editing = [], answers = {}, feed } = {}) {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  presenceStore.set({ locks: {}, asking: {}, notice: {} });
  const calls = [];
  const state = {
    editing: [...editing],
    listeners: new Set(),
    left: [],
    entered: [],
  };
  const answer =
    (name, fallback) =>
    async (...args) => {
      calls.push([name, ...args]);
      const next = answers[name];
      if (next instanceof Error) throw next;
      return typeof next === "function" ? next(...args) : (next ?? fallback);
    };
  const client = {
    read: answer("read", lock()),
    acquire: answer("acquire", lock({ holder: BO, mine: true })),
    release: answer("release", undefined),
    requestTakeover: answer("requestTakeover", lock({ holder: ADA })),
    answer: answer("answer", lock({ holder: BO })),
    takeover: answer("takeover", lock({ holder: BO, mine: true })),
    releaseOnPageHide: (id) => calls.push(["pagehide", id]),
  };
  const host = {
    editing: () => state.editing,
    subscribe: (l) => (state.listeners.add(l), () => state.listeners.delete(l)),
    leaveEdit: (id) => {
      state.left.push(id);
      state.editing = state.editing.filter((x) => x !== id);
      state.listeners.forEach((l) => l());
      return true;
    },
    enterEdit: (id) => {
      state.entered.push(id);
      state.editing = [...state.editing, id];
      state.listeners.forEach((l) => l());
    },
  };
  const presence = createPresence({ client, host, feed });
  const setEditing = (ids) => {
    state.editing = ids;
    state.listeners.forEach((l) => l());
  };
  const count = (name) => calls.filter((c) => c[0] === name).length;
  return { presence, calls, state, setEditing, count };
}

test("entering edit mode acquires; heartbeats renew; leaving releases", async () => {
  const t = setup();
  t.setEditing([ID]);
  await flush();
  assert.equal(t.count("acquire"), 1);
  mock.timers.tick(HOLDER_BEAT_MS);
  await flush();
  assert.equal(t.count("acquire"), 2);
  t.setEditing([]);
  await flush();
  assert.equal(t.count("release"), 1);
  mock.timers.tick(HOLDER_BEAT_MS * 3);
  await flush();
  assert.equal(t.count("acquire"), 2, "no heartbeat after leaving");
  t.presence.destroy();
  mock.timers.reset();
});

test("a heartbeat answer arriving after release is ignored", async () => {
  let resolveBeat;
  let calls = 0;
  const t = setup({
    answers: {
      acquire: () => {
        calls += 1;
        if (calls === 1) return lock({ holder: BO, mine: true });
        return new Promise((resolve) => (resolveBeat = resolve));
      },
    },
  });
  t.setEditing([ID]);
  await flush();
  mock.timers.tick(HOLDER_BEAT_MS);
  await flush();
  t.setEditing([]);
  await flush();
  const after = presenceStore.get().locks[ID];
  resolveBeat(lock({ holder: BO, mine: true }));
  await flush();
  assert.equal(
    presenceStore.get().locks[ID],
    after,
    "stale answer not written",
  );
  assert.notEqual(presenceStore.get().locks[ID]?.mine, true);
  t.presence.destroy();
  mock.timers.reset();
});

test("an open document that is not held is read at once and every 20 seconds", async () => {
  const t = setup();
  t.presence.open(ID);
  await flush();
  assert.equal(t.count("read"), 1);
  mock.timers.tick(VIEW_POLL_MS - 1);
  await flush();
  assert.equal(t.count("read"), 1);
  mock.timers.tick(1);
  await flush();
  assert.equal(t.count("read"), 2);
  t.presence.close(ID);
  mock.timers.tick(VIEW_POLL_MS * 2);
  await flush();
  assert.equal(t.count("read"), 2, "closed documents are not read");
  t.presence.destroy();
  mock.timers.reset();
});

test("stream up: an open document is read on lock.changed, once per burst, else every 60 s", async () => {
  assert.equal(VIEW_STREAM_FALLBACK_MS, 60_000);
  const feed = fakeFeed();
  const t = setup({ feed });
  feed.setUp(true);
  t.presence.open(ID);
  await flush();
  assert.equal(t.count("read"), 1, "read at once when opened");
  mock.timers.tick(VIEW_STREAM_FALLBACK_MS - 1);
  await flush();
  assert.equal(t.count("read"), 1, "an idle viewer reads nothing for 59 s");
  mock.timers.tick(1);
  await flush();
  assert.equal(t.count("read"), 2, "the 60 s fallback");

  feed.emit("lock.changed", ID);
  feed.emit("lock.changed", ID);
  feed.emit("lock.changed", "another-doc");
  mock.timers.tick(LOCK_EVENT_COALESCE_MS - 1);
  await flush();
  assert.equal(t.count("read"), 2);
  mock.timers.tick(1);
  await flush();
  assert.equal(t.count("read"), 3, "a burst is one read");
  mock.timers.tick(VIEW_STREAM_FALLBACK_MS - 1);
  await flush();
  assert.equal(t.count("read"), 3, "the event read restarts the fallback");
  mock.timers.tick(1);
  await flush();
  assert.equal(t.count("read"), 4);
  t.presence.destroy();
  assert.equal(feed.listeners(), 0, "destroy lets go of the stream");
  mock.timers.reset();
});

test("overlapping reads: an older read's late answer never overwrites a newer one", async () => {
  const pending = [];
  const feed = fakeFeed();
  const t = setup({
    feed,
    answers: {
      read: () =>
        new Promise((resolve) => {
          pending.push(resolve);
        }),
    },
  });
  feed.setUp(true);
  t.presence.open(ID);
  await flush();
  pending.shift()(lock());
  await flush();
  // The 60 s fallback read starts and stays unanswered...
  mock.timers.tick(VIEW_STREAM_FALLBACK_MS);
  await flush();
  assert.equal(pending.length, 1, "the fallback read is in flight");
  // ...while Ada takes the lock and its notice starts a newer read.
  feed.emit("lock.changed", ID);
  mock.timers.tick(LOCK_EVENT_COALESCE_MS);
  await flush();
  assert.equal(pending.length, 2, "the event read is in flight too");
  const [older, newer] = pending.splice(0);
  newer(lock({ holder: ADA }));
  await flush();
  assert.equal(presenceStore.get().locks[ID].holder, ADA);
  older(lock());
  await flush();
  assert.equal(
    presenceStore.get().locks[ID].holder,
    ADA,
    "the older answer (lock free) arrived last and was dropped",
  );
  t.presence.destroy();
  mock.timers.reset();
});

test("stream down: today's 20 s read; the stream going up and down switches it", async () => {
  const feed = fakeFeed();
  const t = setup({ feed });
  t.presence.open(ID);
  await flush();
  mock.timers.tick(VIEW_POLL_MS);
  await flush();
  assert.equal(t.count("read"), 2, "down: every 20 s");
  feed.setUp(true);
  mock.timers.tick(VIEW_POLL_MS * 2);
  await flush();
  assert.equal(t.count("read"), 2, "up: no 20 s read");
  feed.setUp(false);
  mock.timers.tick(VIEW_POLL_MS);
  await flush();
  assert.equal(t.count("read"), 3, "down again: every 20 s");
  t.presence.destroy();
  mock.timers.reset();
});

test("stream up: a document this tab holds or has closed is not read on lock.changed", async () => {
  const feed = fakeFeed();
  const t = setup({ feed });
  feed.setUp(true);
  t.presence.open(ID);
  t.setEditing([ID]);
  await flush();
  const reads = t.count("read");
  feed.emit("lock.changed", ID);
  mock.timers.tick(LOCK_EVENT_COALESCE_MS);
  await flush();
  assert.equal(t.count("read"), reads, "the holder learns from its heartbeat");
  t.setEditing([]);
  await flush();
  t.presence.close(ID);
  const closed = t.count("read");
  feed.emit("lock.changed", ID);
  mock.timers.tick(LOCK_EVENT_COALESCE_MS);
  await flush();
  assert.equal(t.count("read"), closed);
  t.presence.destroy();
  mock.timers.reset();
});

test("stream up: asking still reads every 5 s; a reopened stream that did not resume reads once", async () => {
  const feed = fakeFeed();
  const t = setup({
    feed,
    answers: {
      read: () =>
        lock({
          holder: ADA,
          takeoverRequest: { requestedBy: BO, requestedAt: "t" },
        }),
    },
  });
  feed.setUp(true);
  await t.presence.requestTakeover(ID);
  t.presence.open(ID);
  await flush();
  const asked = t.count("read");
  mock.timers.tick(ASKING_POLL_MS);
  await flush();
  assert.equal(t.count("read"), asked + 1, "the person waits on screen");
  const before = t.count("read");
  feed.setUp(false);
  feed.setUp(true, { reopened: true, resumed: true });
  await flush();
  assert.equal(t.count("read"), before, "resumed: nothing was missed");
  feed.setUp(false);
  feed.setUp(true, { reopened: true, resumed: false });
  await flush();
  assert.equal(t.count("read"), before + 1);
  t.presence.destroy();
  mock.timers.reset();
});

test("pagehide sends a keepalive release for every held lock", async () => {
  const t = setup({ editing: [ID] });
  await flush();
  t.presence.pageHide();
  assert.deepEqual(
    t.calls.filter((c) => c[0] === "pagehide"),
    [["pagehide", ID]],
  );
  t.presence.destroy();
  mock.timers.reset();
});

test("a holder's heartbeat shows the request; Hand over leaves editing then answers", async () => {
  const request = { requestedBy: ADA, requestedAt: "t" };
  const t = setup({
    answers: {
      acquire: lock({ holder: BO, mine: true, takeoverRequest: request }),
    },
  });
  t.setEditing([ID]);
  await flush();
  assert.equal(
    presenceStore.get().locks[ID].takeoverRequest.requestedBy.id,
    "ada",
  );
  await t.presence.handOver(ID);
  assert.deepEqual(t.state.left, [ID]);
  assert.deepEqual(
    t.calls.find((c) => c[0] === "answer"),
    ["answer", ID, "ada", true],
  );
  assert.equal(t.count("release"), 0, "handing over does not release first");
  mock.timers.tick(HOLDER_BEAT_MS * 2);
  await flush();
  assert.equal(t.count("acquire"), 1, "no heartbeat after handing over");
  t.presence.destroy();
  mock.timers.reset();
});

test("Keep editing answers no and keeps the lock", async () => {
  const request = { requestedBy: ADA, requestedAt: "t" };
  const t = setup({
    answers: {
      acquire: lock({ holder: BO, mine: true, takeoverRequest: request }),
    },
  });
  t.setEditing([ID]);
  await flush();
  await t.presence.keepEditing(ID);
  assert.deepEqual(
    t.calls.find((c) => c[0] === "answer"),
    ["answer", ID, "ada", false],
  );
  assert.deepEqual(t.state.left, []);
  t.presence.destroy();
  mock.timers.reset();
});

test("asking: polls every 5 s, and once the lock is mine takes over and enters edit mode", async () => {
  let handed = false;
  const t = setup({
    answers: {
      read: () =>
        lock({
          holder: handed ? BO : ADA,
          mine: handed,
          takeoverRequest: handed
            ? null
            : { requestedBy: BO, requestedAt: "t" },
        }),
    },
  });
  await t.presence.requestTakeover(ID);
  assert.equal(presenceStore.get().asking[ID], true);
  t.presence.open(ID);
  await flush();
  const before = t.count("read");
  mock.timers.tick(ASKING_POLL_MS);
  await flush();
  assert.equal(t.count("read"), before + 1);
  assert.equal(t.state.entered.length, 0);
  handed = true;
  mock.timers.tick(ASKING_POLL_MS);
  await flush();
  assert.equal(t.count("takeover"), 1);
  assert.deepEqual(t.state.entered, [ID]);
  assert.equal(presenceStore.get().asking[ID], undefined);
  t.presence.destroy();
  mock.timers.reset();
});

test("a declined request ends the asking", async () => {
  const t = setup({ answers: { read: lock({ holder: ADA }) } });
  await t.presence.requestTakeover(ID);
  t.presence.open(ID);
  await flush();
  assert.equal(presenceStore.get().asking[ID], undefined);
  assert.equal(t.state.entered.length, 0);
  t.presence.destroy();
  mock.timers.reset();
});

test("acquire refused as locked leaves edit mode and keeps the server's sentence", async () => {
  const t = setup({
    answers: {
      acquire: new LockError(409, "locked", "Ada is editing this."),
      read: lock({ holder: ADA }),
    },
  });
  t.setEditing([ID]);
  await flush();
  assert.deepEqual(t.state.left, [ID]);
  assert.equal(presenceStore.get().notice[ID], "Ada is editing this.");
  t.presence.destroy();
  mock.timers.reset();
});

test("a save refused as locked drops edit mode and names the holder", async () => {
  const t = setup({ editing: [ID], answers: { read: lock({ holder: ADA }) } });
  await flush();
  t.presence.noteLockedSave(ID, "Ada is editing this.");
  await flush();
  assert.deepEqual(t.state.left, [ID]);
  assert.equal(presenceStore.get().notice[ID], "Ada is editing this.");
  mock.timers.tick(HOLDER_BEAT_MS * 2);
  await flush();
  assert.equal(t.count("acquire"), 1, "the heartbeat stopped");
  t.presence.destroy();
  mock.timers.reset();
});

test("edit is blocked while another person holds the lock, not for the holder", async () => {
  const t = setup();
  presenceStore.set({ locks: { [ID]: lock({ holder: ADA }) } });
  assert.equal(t.presence.blocksEdit(ID), true);
  presenceStore.set({ locks: { [ID]: lock({ holder: BO, mine: true }) } });
  assert.equal(t.presence.blocksEdit(ID), false);
  presenceStore.set({ locks: { [ID]: lock() } });
  assert.equal(t.presence.blocksEdit(ID), false);
  t.presence.destroy();
  mock.timers.reset();
});

test("nothing is drawn when the holder is null and there are no viewers", () => {
  assert.deepEqual(presenceFaces(lock(), "bo"), []);
  assert.deepEqual(presenceFaces(undefined, "bo"), []);
  assert.equal(bannerKind(lock()), "none");
  assert.equal(bannerKind(undefined), "none");
});

test("faces: the editor first, other viewers after, never the caller", () => {
  const faces = presenceFaces(
    lock({
      holder: ADA,
      viewers: [
        { ...ADA, seenAt: "t" },
        { ...BO, seenAt: "t" },
        { id: "cy", displayName: "Cy", markerColor: null, seenAt: "t" },
      ],
    }),
    "bo",
  );
  assert.deepEqual(
    faces.map((f) => [f.person.id, f.editing]),
    [
      ["ada", true],
      ["cy", false],
    ],
  );
});

test("DG-589: while a table's stream says who is here the lock address is not asked; once the stream is gone it is", async () => {
  const t = setup();
  t.presence.open(ID);
  await flush();
  assert.equal(t.count("read"), 1);
  t.presence.live(ID, [{ ...ADA, seenAt: "t" }]);
  assert.deepEqual(
    presenceFaces(presenceStore.get().locks[ID], "bo").map((f) => f.person.id),
    ["ada"],
    "the bar's own avatars show the stream's people",
  );
  mock.timers.tick(VIEW_POLL_MS * 3);
  await flush();
  assert.equal(t.count("read"), 1, "not asked while the stream speaks");
  t.presence.live(ID, []);
  assert.deepEqual(presenceFaces(presenceStore.get().locks[ID], "bo"), []);
  t.presence.live(ID, null);
  await flush();
  assert.equal(t.count("read"), 2);
  mock.timers.tick(VIEW_POLL_MS);
  await flush();
  assert.equal(t.count("read"), 3);
  t.presence.destroy();
  mock.timers.reset();
});

test("banner kinds: other's lock, my request, my own quiet lock", () => {
  assert.equal(bannerKind(lock({ holder: ADA })), "held-by-other");
  assert.equal(
    bannerKind(
      lock({
        holder: BO,
        mine: true,
        takeoverRequest: { requestedBy: ADA, requestedAt: "t" },
      }),
    ),
    "takeover-request",
  );
  assert.equal(bannerKind(lock({ holder: BO, mine: true })), "none");
});
