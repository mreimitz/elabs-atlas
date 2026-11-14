/**
 * DG-339 (pollers retired): the shared poll cadence follows the tab's change stream. While it is
 * up a task runs on the change events it registered for (coalesced, once more after a read that
 * an event overlapped) and the timer only runs a 60 s fallback; while it is down the timer runs
 * every 30 s as before. A fake clock drives the cadence's interval and its coalescing waits; a
 * stand-in feed sets the stream's state and sends its events.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  SHARED_POLL_MS,
  STREAM_FALLBACK_POLL_MS,
  POLL_EVENT_COALESCE_MS,
  createPollCadence,
} = (
  await runnerImport(`${root}/src/state/poll-cadence.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
};

/** A fake clock for intervals and timeouts, a fake page and a stand-in change stream. */
function harness() {
  let clock = 0;
  let n = 0;
  const jobs = new Map();
  const timers = {
    setInterval: (run, ms) => {
      jobs.set(++n, { run, at: clock + ms, every: ms });
      return n;
    },
    clearInterval: (h) => jobs.delete(h),
    setTimeout: (run, ms) => {
      jobs.set(++n, { run, at: clock + ms, every: 0 });
      return n;
    },
    clearTimeout: (h) => jobs.delete(h),
  };
  const pageListeners = new Set();
  const page = {
    visibilityState: "visible",
    addEventListener: (_t, l) => pageListeners.add(l),
    removeEventListener: (_t, l) => pageListeners.delete(l),
  };
  let up = false;
  const status = new Set();
  const events = new Map();
  const feed = {
    up: () => up,
    onStatus: (l) => (status.add(l), () => status.delete(l)),
    on: (type, l) => {
      if (!events.has(type)) events.set(type, new Set());
      events.get(type).add(l);
      return () => events.get(type).delete(l);
    },
  };
  const cadence = createPollCadence({ page: () => page, timers });
  return {
    cadence,
    feed,
    jobs,
    /** The interval timers that are running, by their period. */
    intervals: () =>
      [...jobs.values()].filter((j) => j.every > 0).map((j) => j.every),
    setUp(next, extra = {}) {
      up = next;
      for (const l of [...status])
        l({ up: next, resumed: false, reopened: false, ...extra });
    },
    emit(type, resourceId = null) {
      for (const l of [...(events.get(type) ?? [])])
        l({ id: "e", type, resourceId, occurredAt: "", requestId: "r" });
    },
    listeners: () =>
      status.size + [...events.values()].reduce((sum, s) => sum + s.size, 0),
    async advance(ms) {
      const until = clock + ms;
      for (;;) {
        const due = [...jobs.entries()]
          .filter(([, j]) => j.at <= until)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [handle, job] = due;
        clock = job.at;
        if (job.every > 0) job.at += job.every;
        else jobs.delete(handle);
        job.run();
        await settle();
      }
      clock = until;
      await settle();
    },
    setVisibility(value) {
      page.visibilityState = value;
      for (const l of [...pageListeners]) l();
    },
  };
}

test("while the stream is up the timer runs every 60 s; down, every 30 s", async () => {
  assert.equal(SHARED_POLL_MS, 30_000);
  assert.equal(STREAM_FALLBACK_POLL_MS, 60_000);
  const h = harness();
  h.cadence.follow(h.feed);
  let runs = 0;
  h.cadence.register(() => runs++, { wake: [{ type: "inbox.changed" }] });
  assert.deepEqual(h.intervals(), [30_000], "down: today's cadence");
  await h.advance(30_000);
  assert.equal(runs, 1);

  h.setUp(true);
  assert.deepEqual(h.intervals(), [60_000], "up: the fallback only");
  await h.advance(59_999);
  assert.equal(runs, 1, "an idle page reads nothing for 59 s");
  await h.advance(1);
  assert.equal(runs, 2, "the 60 s fallback");

  h.setUp(false);
  assert.deepEqual(h.intervals(), [30_000], "down again: every 30 s");
  await h.advance(30_000);
  assert.equal(runs, 3);
});

test("a stream already up when a task registers starts it on the 60 s fallback", () => {
  const h = harness();
  h.cadence.follow(h.feed);
  h.setUp(true);
  h.cadence.register(() => {});
  assert.deepEqual(h.intervals(), [60_000]);
});

test("a change event runs the task it wakes, once per burst, and no other task", async () => {
  const h = harness();
  h.cadence.follow(h.feed);
  h.setUp(true);
  const runs = { inbox: 0, catalog: 0 };
  h.cadence.register(() => runs.inbox++, { wake: [{ type: "inbox.changed" }] });
  h.cadence.register(() => runs.catalog++, {
    wake: [{ type: "catalog.changed" }],
  });
  h.emit("inbox.changed", "me");
  h.emit("inbox.changed", "me");
  await h.advance(POLL_EVENT_COALESCE_MS - 1);
  assert.deepEqual(runs, { inbox: 0, catalog: 0 });
  await h.advance(1);
  assert.deepEqual(runs, { inbox: 1, catalog: 0 }, "a burst is one read");
  h.emit("catalog.changed");
  h.emit("comment.changed", "doc-1");
  await h.advance(POLL_EVENT_COALESCE_MS);
  assert.deepEqual(runs, { inbox: 1, catalog: 1 });
});

test("a task's filter decides which events of its type wake it", async () => {
  const h = harness();
  h.cadence.follow(h.feed);
  h.setUp(true);
  let runs = 0;
  h.cadence.register(() => runs++, {
    wake: [{ type: "comment.changed", when: (e) => e.resourceId === "doc-1" }],
  });
  h.emit("comment.changed", "doc-2");
  await h.advance(POLL_EVENT_COALESCE_MS);
  assert.equal(runs, 0, "another document's comments");
  h.emit("comment.changed", "doc-1");
  await h.advance(POLL_EVENT_COALESCE_MS);
  assert.equal(runs, 1);
});

test("an event arriving while the task reads runs it once more after the read", async () => {
  const h = harness();
  h.cadence.follow(h.feed);
  h.setUp(true);
  let started = 0;
  const finishes = [];
  h.cadence.register(
    () =>
      new Promise((resolve) => {
        started++;
        finishes.push(resolve);
      }),
    { wake: [{ type: "design.changed" }] },
  );
  h.emit("design.changed", "d-1");
  await h.advance(POLL_EVENT_COALESCE_MS);
  assert.equal(started, 1);
  h.emit("design.changed", "d-2");
  await h.advance(POLL_EVENT_COALESCE_MS);
  h.emit("design.changed", "d-3");
  await h.advance(POLL_EVENT_COALESCE_MS);
  assert.equal(started, 1, "never overlapping");
  finishes[0]();
  await settle();
  assert.equal(started, 2, "the change after the read began is read");
  finishes[1]();
  await settle();
  assert.equal(started, 2, "once, not once per event");
});

test("a hidden page reads nothing on events; showing it runs each task once", async () => {
  const h = harness();
  h.cadence.follow(h.feed);
  h.setUp(true);
  let runs = 0;
  h.cadence.register(() => runs++, { wake: [{ type: "inbox.changed" }] });
  h.setVisibility("hidden");
  h.emit("inbox.changed", "me");
  await h.advance(5 * STREAM_FALLBACK_POLL_MS);
  assert.equal(runs, 0);
  assert.deepEqual(h.intervals(), [], "no timer while hidden");
  h.setVisibility("visible");
  assert.equal(runs, 1, "one catch-up read");
  assert.deepEqual(h.intervals(), [60_000]);
});

test("a stream that reopened without resuming runs one round; a resumed one does not", async () => {
  const h = harness();
  h.cadence.follow(h.feed);
  let runs = 0;
  h.cadence.register(() => runs++);
  h.setUp(true);
  assert.equal(runs, 0, "the first open");
  h.setUp(false);
  h.setUp(true, { reopened: true, resumed: true });
  assert.equal(runs, 0, "resumed: every missed event was replayed");
  h.setUp(false);
  h.setUp(true, { reopened: true, resumed: false });
  assert.equal(runs, 1);
});

test("releasing a task or the stream lets go of every listener and waiting wake", async () => {
  const h = harness();
  const unfollow = h.cadence.follow(h.feed);
  h.setUp(true);
  let runs = 0;
  const release = h.cadence.register(() => runs++, {
    wake: [{ type: "inbox.changed" }, { type: "catalog.changed" }],
  });
  assert.equal(h.listeners(), 3);
  h.emit("inbox.changed", "me");
  release();
  await h.advance(POLL_EVENT_COALESCE_MS);
  assert.equal(runs, 0, "a released task is not woken");
  assert.equal(h.listeners(), 1, "the status listener stays while followed");
  assert.equal(h.jobs.size, 0);

  h.cadence.register(() => runs++, { wake: [{ type: "inbox.changed" }] });
  assert.deepEqual(h.intervals(), [60_000]);
  unfollow();
  assert.equal(h.listeners(), 0);
  assert.deepEqual(h.intervals(), [30_000], "unfollowed: polled as down");
});
