/**
 * DG-190 milestones 1 and 3: a read with no answer after 8 seconds turns into "Could not load"
 * with Retry, and Retry issues a new request. Before the fix the history pager waited for an
 * answer forever, so a request the server never answered kept "Loading versions…" on screen
 * (finding C6, [57]). Driven with a fake clock: no test waits 8 real seconds.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/timed-loader-entry.ts`, {
    root,
  })
).module;

/** Timers that run only when the test moves time on. */
function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map();
  return {
    setTimeout(run, ms) {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    async advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= until)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].run();
        await flush();
      }
      now = until;
      await flush();
    },
    pending: () => timers.size,
  };
}

async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

/** A request the server never answers; it records its signal and every call. */
function heldRequests() {
  const calls = [];
  return {
    calls,
    fetch: (signal) => {
      calls.push(signal);
      // Never settles, not even on abort: the deadline alone must end the wait.
      return new Promise(() => {});
    },
  };
}

test("the deadline is 8 seconds and the words are Could not load and Retry", () => {
  assert.equal(ui.LOADER_TIMEOUT_MS, 8000);
  assert.equal(ui.LOADER_LABELS.failed, "Could not load");
  assert.equal(ui.LOADER_LABELS.retry, "Retry");
});

test("withDeadline rejects with a timeout at 8 s and aborts the request", async () => {
  const clock = fakeClock();
  const held = heldRequests();
  let outcome = "pending";
  ui.withDeadline(held.fetch, { clock }).then(
    () => (outcome = "resolved"),
    (error) => (outcome = error),
  );
  await clock.advance(7999);
  assert.equal(outcome, "pending", "still waiting just before 8 s");
  assert.equal(held.calls[0].aborted, false);
  await clock.advance(1);
  assert.ok(ui.isLoaderTimeout(outcome), "a LoaderTimeoutError at 8 s");
  assert.equal(held.calls[0].aborted, true, "the request is abandoned");
});

test("withDeadline passes an answer through and clears its timer", async () => {
  const clock = fakeClock();
  const value = await ui.withDeadline(async () => 42, { clock });
  assert.equal(value, 42);
  assert.equal(clock.pending(), 0);
});

test("withDeadline: an outer abort rejects with AbortError, not a timeout", async () => {
  const clock = fakeClock();
  const held = heldRequests();
  const outer = new AbortController();
  const settled = ui.withDeadline(held.fetch, { clock, signal: outer.signal });
  outer.abort();
  await assert.rejects(settled, (error) => error.name === "AbortError");
  assert.equal(held.calls[0].aborted, true);
  assert.equal(clock.pending(), 0);
});

test("a held history page turns into an error with timedOut at 8 s; Retry issues a new request", async () => {
  const clock = fakeClock();
  const calls = [];
  let answer = null;
  const pager = ui.createPager(
    (cursor, signal) => {
      calls.push({ cursor, signal });
      return answer ? Promise.resolve(answer) : new Promise(() => {}); // held open, never answered
    },
    { timeoutMs: ui.LOADER_TIMEOUT_MS, clock },
  );
  void pager.load();
  await flush();
  assert.equal(pager.store.get().status, "loading");
  await clock.advance(7000);
  assert.equal(pager.store.get().status, "loading", "loading before 8 s");
  await clock.advance(1000);
  const failed = pager.store.get();
  assert.equal(failed.status, "error", "an error at 8 s, not endless loading");
  assert.equal(failed.timedOut, true);
  assert.equal(failed.error, ui.LOADER_LABELS.timedOut);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].signal.aborted, true, "the held request is abandoned");

  answer = { items: [{ id: "r1" }], nextCursor: null };
  await pager.retry();
  assert.equal(calls.length, 2, "Retry issued a new request");
  assert.equal(calls[1].cursor, null, "from the first page");
  const ready = pager.store.get();
  assert.equal(ready.status, "ready");
  assert.equal(ready.timedOut, false);
  assert.deepEqual(
    ready.items.map((item) => item.id),
    ["r1"],
  );
});

test("a pager without a deadline keeps its old behaviour (Trash, Reviews, Inbox)", async () => {
  const clock = fakeClock();
  const pager = ui.createPager(() => new Promise(() => {}));
  void pager.load();
  await clock.advance(60_000);
  assert.equal(pager.store.get().status, "loading");
  pager.abort();
});

test("a closed panel's abort stays silent; the deadline does not fire after it", async () => {
  const clock = fakeClock();
  const pager = ui.createPager(() => new Promise(() => {}), {
    timeoutMs: ui.LOADER_TIMEOUT_MS,
    clock,
  });
  void pager.load();
  await flush();
  pager.abort();
  await clock.advance(10_000);
  assert.notEqual(pager.store.get().status, "error");
  assert.equal(clock.pending(), 0);
});

test("createTimedLoader: Could not load at 8 s, Retry issues a new request and shows the answer", async () => {
  const clock = fakeClock();
  const calls = [];
  let answer;
  const loader = ui.createTimedLoader(
    (signal) => {
      calls.push(signal);
      return answer === undefined
        ? new Promise(() => {})
        : Promise.resolve(answer);
    },
    { clock },
  );
  void loader.load();
  await clock.advance(8000);
  assert.equal(loader.store.get().status, "error");
  assert.equal(loader.store.get().timedOut, true);
  assert.equal(loader.store.get().errorStatus, 0);
  answer = { configured: true };
  await loader.retry();
  assert.equal(calls.length, 2);
  assert.deepEqual(loader.store.get().value, { configured: true });
  assert.equal(loader.store.get().status, "ready");
});

test("createTimedLoader: a server refusal shows the server's sentence, not the timeout", async () => {
  const clock = fakeClock();
  const loader = ui.createTimedLoader(
    async () => {
      throw new Error("boom");
    },
    { clock },
  );
  await loader.load();
  const state = loader.store.get();
  assert.equal(state.status, "error");
  assert.equal(state.timedOut, false);
  assert.notEqual(state.error, ui.LOADER_LABELS.timedOut);
});
