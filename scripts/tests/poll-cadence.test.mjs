/**
 * DG-338: the shared poll cadence. Fake timers and a fake page: tasks run every 30 s while the
 * page is visible, none while hidden, each once at once when it shows again, never overlapping.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { SHARED_POLL_MS, createPollCadence } = (
  await runnerImport(`${root}/src/state/poll-cadence.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

function harness(visibility = "visible", onError = () => {}) {
  const listeners = new Set();
  const page = {
    visibilityState: visibility,
    addEventListener: (_t, l) => listeners.add(l),
    removeEventListener: (_t, l) => listeners.delete(l),
  };
  const intervals = new Map();
  let n = 0;
  const timers = {
    setInterval: (run, ms) => {
      intervals.set(++n, { run, ms });
      return n;
    },
    clearInterval: (h) => intervals.delete(h),
  };
  return {
    cadence: createPollCadence({ page: () => page, timers, onError }),
    intervals,
    listeners,
    tick: () => [...intervals.values()].forEach(({ run }) => run()),
    setVisibility(value) {
      page.visibilityState = value;
      for (const l of [...listeners]) l();
    },
  };
}
const settle = () => new Promise((done) => setImmediate(done));

test("the cadence is 30 seconds and one timer serves every task", () => {
  assert.equal(SHARED_POLL_MS, 30_000);
  const h = harness();
  const a = [];
  h.cadence.register(() => a.push("a"));
  h.cadence.register(() => a.push("b"));
  assert.equal(h.intervals.size, 1);
  assert.equal([...h.intervals.values()][0].ms, 30_000);
  h.tick();
  assert.deepEqual(a, ["a", "b"]);
});

test("a hidden page runs nothing and holds no timer; showing it runs each task once at once", () => {
  const h = harness();
  let a = 0;
  let b = 0;
  h.cadence.register(() => a++);
  h.cadence.register(() => b++);
  h.setVisibility("hidden");
  assert.equal(h.intervals.size, 0);
  h.tick();
  assert.deepEqual([a, b], [0, 0]);
  h.setVisibility("visible");
  assert.deepEqual([a, b], [1, 1], "one immediate run each");
  assert.equal(h.intervals.size, 1, "and the cadence resumed");
  h.tick();
  assert.deepEqual([a, b], [2, 2]);
});

test("a page that starts hidden waits for it to show", () => {
  const h = harness("hidden");
  let a = 0;
  h.cadence.register(() => a++);
  assert.equal(h.intervals.size, 0);
  h.setVisibility("visible");
  assert.equal(a, 1);
  assert.equal(h.intervals.size, 1);
});

test("a task never overlaps itself; a failed round does not block the next", async () => {
  const h = harness();
  let started = 0;
  let finish = () => {};
  h.cadence.register(
    () =>
      new Promise((resolve) => {
        started++;
        finish = resolve;
      }),
  );
  h.tick();
  h.tick();
  h.setVisibility("hidden");
  h.setVisibility("visible");
  assert.equal(started, 1, "still reading: no second round");
  finish();
  await settle();
  h.tick();
  assert.equal(started, 2);

  const g = harness();
  let calls = 0;
  g.cadence.register(async () => {
    calls++;
    throw new Error("down");
  });
  g.tick();
  await settle();
  g.tick();
  assert.equal(calls, 2);
});

test("releasing the last task stops the timer and the page listener", () => {
  const h = harness();
  const stopA = h.cadence.register(() => {});
  const stopB = h.cadence.register(() => {});
  stopA();
  assert.equal(h.intervals.size, 1);
  stopB();
  stopB();
  assert.equal(h.intervals.size, 0);
  assert.equal(h.listeners.size, 0);
});

test("no page (server rendering) runs nothing", () => {
  const cadence = createPollCadence({
    page: () => null,
    timers: {
      setInterval: () => assert.fail("no timer"),
      clearInterval() {},
    },
  });
  cadence.register(() => assert.fail("no run"))();
});

test("a task that rejects or throws is reported, and the cadence goes on", async () => {
  const reported = [];
  const h = harness("visible", (error) => reported.push(error.message));
  let rejected = 0;
  let thrown = 0;
  let fine = 0;
  h.cadence.register(async () => {
    rejected++;
    throw new Error("rejected");
  });
  h.cadence.register(() => {
    thrown++;
    throw new Error("thrown");
  });
  h.cadence.register(() => fine++);
  h.tick();
  await settle();
  assert.deepEqual(reported.toSorted(), ["rejected", "thrown"]);
  assert.equal(h.intervals.size, 1, "the timer stays");
  h.tick();
  await settle();
  assert.deepEqual([rejected, thrown, fine], [2, 2, 2]);
  assert.equal(reported.length, 4);
});

test("a report that fails itself does not stop the next round", async () => {
  const h = harness("visible", () => {
    throw new Error("the report failed");
  });
  let calls = 0;
  h.cadence.register(async () => {
    calls++;
    throw new Error("down");
  });
  h.tick();
  await settle();
  h.tick();
  await settle();
  assert.equal(calls, 2);
});
