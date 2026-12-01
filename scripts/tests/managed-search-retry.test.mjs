/**
 * DG-501: a search row stored without the content engine is rebuilt without
 * a restart. A write that stores one asks, once per transaction and only
 * after it commits, for one bounded repair pass on the store that wrote
 * (`backfillSearchText` with SEARCH_RETRY_BATCHES batches); at most one pass
 * waits and one runs per store; a pass that stops at its budget logs the
 * overflow with counts only, and the daily `search-index-repair` job does
 * the rest. Only a store composition enabled retries. The PostgreSQL
 * behaviour is scripts/integration/managed-search-part-index.test.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { createScheduler } from "../../server/managed/scheduler.mjs";
import {
  refreshHeadTitle,
  retrySearchRepair,
  SEARCH_REPAIR_DAILY_BATCHES,
  SEARCH_RETRY_BATCHES,
  SEARCH_RETRY_DELAY_MS,
  useSearchRetryTimer as setRetryTimer,
  useSearchTextEngine as setSearchEngine,
  useSearchTextLogger as setSearchLogger,
} from "../../server/managed/search-text.mjs";
import { configInput } from "./helpers/identity-harness.mjs";

const cursorKeys = `k1:${"A".repeat(43)}`;

/** A schema-111 write transaction whose rename finds no engine. */
function renameTx() {
  const commits = [];
  const tx = {
    async query(sql) {
      if (/pg_attribute/.test(sql))
        return { rows: [{ search_text: true, search_parts: true }] };
      if (/head_revision_id/.test(sql))
        return {
          rows: [
            {
              head_revision_id: "r1",
              kind: "diagram",
              source_bytes: Buffer.from("title: Secret plan\n"),
            },
          ],
        };
      return { rows: [] };
    },
    searchText: { unbuild: async () => 1 },
    afterCommit(callback) {
      commits.push(callback);
    },
  };
  return { tx, commits };
}

/** Runs the after-commit callbacks as the store does: each gets the store. */
const commit = async (commits, store) => {
  for (const callback of commits) await callback(store);
};

/**
 * A store whose repair passes are counted. `state` is what the pass's first
 * read returns (null: no index, `skipped: "schema"`); `step` each batch.
 */
function passStore({ state = null, step, readError } = {}) {
  const calls = { read: 0, transaction: 0 };
  let release;
  const store = {
    calls,
    hold() {
      return new Promise((resolve) => (release = resolve));
    },
    release: () => release?.(),
    async read() {
      calls.read++;
      if (readError) throw readError;
      return state;
    },
    async transaction() {
      calls.transaction++;
      return step();
    },
  };
  return store;
}

function setup(t) {
  const timers = [];
  const logged = [];
  setRetryTimer((run, ms) => timers.push({ run, ms }));
  setSearchEngine(() => Promise.reject(new Error("no engine")));
  setSearchLogger((entry) => logged.push(entry));
  t.after(() => {
    setRetryTimer((run, ms) => setTimeout(run, ms).unref?.());
    setSearchEngine(() => import("../../.managed/content-engine.mjs"));
    setSearchLogger((entry) => console.log(JSON.stringify(entry)));
  });
  return { timers, logged };
}

test("a write stored without the engine asks for one repair pass after commit, once per transaction", async (t) => {
  const { timers } = setup(t);
  const store = passStore();
  const log = [];
  const retry = retrySearchRepair(store, { log: (e) => log.push(e) });
  t.after(() => retry.stop());
  const { tx, commits } = renameTx();
  await refreshHeadTitle(tx, "d1", "Secret plan");
  await refreshHeadTitle(tx, "d1", "Secret plan two");
  // Nothing before the commit, one callback for the transaction.
  assert.equal(timers.length, 0);
  assert.equal(commits.length, 1);
  await commit(commits, store);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, SEARCH_RETRY_DELAY_MS);
  assert.equal(store.calls.read, 0);
  await timers[0].run();
  assert.equal(store.calls.read, 1);
  assert.deepEqual(log, [
    {
      level: "info",
      event: "search-index-retry",
      backfilled: 0,
      repaired: 0,
      done: false,
      skipped: "schema",
    },
  ]);
});

test("a store composition did not enable never runs a retry", async (t) => {
  const { timers } = setup(t);
  const store = passStore();
  const { tx, commits } = renameTx();
  await refreshHeadTitle(tx, "d1", "Secret plan");
  await commit(commits, store);
  await commit(commits, undefined);
  assert.equal(timers.length, 0);
  assert.equal(store.calls.read, 0);
});

test("per store at most one pass waits and one runs; a write during a pass asks for one more after it", async (t) => {
  const { timers } = setup(t);
  let hold = null;
  const store = passStore();
  const read = store.read;
  store.read = async () => {
    const state = await read();
    if (hold) await hold;
    return state;
  };
  const retry = retrySearchRepair(store, { log: () => {} });
  t.after(() => retry.stop());
  const write = async () => {
    const { tx, commits } = renameTx();
    await refreshHeadTitle(tx, "d1", "Secret plan");
    await commit(commits, store);
  };
  // Three writes while one pass waits: one timer.
  await write();
  await write();
  await write();
  assert.equal(timers.length, 1);
  // The pass runs and is held; two more writes wait as one timer.
  hold = store.hold();
  const first = timers[0].run();
  await write();
  await write();
  assert.equal(timers.length, 2);
  const second = timers[1].run();
  assert.equal(store.calls.read, 1);
  hold = null;
  store.release();
  await first;
  await second;
  // The held pass, then exactly one more.
  assert.equal(store.calls.read, 2);
  await write();
  assert.equal(timers.length, 3);
});

test("a pass that stops at its budget logs the overflow with counts only, and a failure logs a code", async (t) => {
  const { timers } = setup(t);
  const store = passStore({
    state: { backfilled_at: "2026-11-30T00:00:00Z", parts: true },
    step: () => ({ fixed: 50, more: true, rows: 50 }),
  });
  const log = [];
  const retry = retrySearchRepair(store, { log: (e) => log.push(e) });
  t.after(() => retry.stop());
  const { tx, commits } = renameTx();
  await refreshHeadTitle(tx, "d1", "Secret plan");
  await commit(commits, store);
  await timers[0].run();
  assert.equal(store.calls.transaction, SEARCH_RETRY_BATCHES);
  assert.deepEqual(log, [
    {
      level: "warn",
      event: "search-index-retry-overflow",
      backfilled: 0,
      repaired: 50 * SEARCH_RETRY_BATCHES,
      done: false,
      skipped: "budget",
    },
  ]);
  assert.ok(!JSON.stringify(log).includes("Secret"));

  const failing = passStore({
    readError: Object.assign(new Error("gone"), { code: "store-closed" }),
  });
  const failed = [];
  const stopFailing = retrySearchRepair(failing, {
    log: (e) => failed.push(e),
  });
  t.after(() => stopFailing.stop());
  const again = renameTx();
  await refreshHeadTitle(again.tx, "d1", "Secret plan");
  await commit(again.commits, failing);
  await timers[1].run();
  assert.deepEqual(failed, [
    {
      level: "warn",
      event: "search-index-retry-failed",
      code: "store-closed",
    },
  ]);
});

test("after stop no pass starts, even one already waiting", async (t) => {
  const { timers } = setup(t);
  const store = passStore();
  const retry = retrySearchRepair(store, { log: () => {} });
  const { tx, commits } = renameTx();
  await refreshHeadTitle(tx, "d1", "Secret plan");
  await commit(commits, store);
  assert.equal(timers.length, 1);
  await retry.stop();
  await timers[0].run();
  assert.equal(store.calls.read, 0);
  const later = renameTx();
  await refreshHeadTitle(later.tx, "d1", "Secret plan");
  await commit(later.commits, store);
  assert.equal(timers.length, 1);
});

test("composition registers search-index-repair right after db-telemetry and runs the bounded repair", async () => {
  const schedulers = [];
  const logged = [];
  const ledger = {
    lastDays: async (names) =>
      new Map(
        names
          .filter((n) => n !== "search-index-repair")
          .map((n) => [n, "2999-01-01"]),
      ),
    record: async () => {},
  };
  // A database without the search index: the pass reports `schema`.
  const tx = {
    scheduledJobs: ledger,
    query: async () => ({ rows: [{ search_text: false }] }),
  };
  const store = {
    ready: async () => true,
    read: async (work) => work(tx),
    transaction: async (work) => work(tx),
    close: async () => {},
  };
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    logger: (event) => logged.push(event),
    seams: {
      store,
      createDailyJobs: (options) => {
        const scheduler = createScheduler(options);
        schedulers.push(scheduler);
        return scheduler;
      },
    },
  });
  assert.equal(schedulers.length, 1);
  const names = schedulers[0].names();
  assert.equal(
    names.indexOf("search-index-repair"),
    names.indexOf("db-telemetry") + 1,
  );
  const result = await schedulers[0].runDue({
    now: Date.parse("2026-11-30T12:00:00Z"),
  });
  assert.deepEqual(result, { ran: ["search-index-repair"], failed: [] });
  assert.deepEqual(
    logged.filter((e) => e.event === "search-index-repair"),
    [
      {
        event: "search-index-repair",
        backfilled: 0,
        repaired: 0,
        done: false,
        skipped: "schema",
      },
    ],
  );
  assert.ok(SEARCH_REPAIR_DAILY_BATCHES > SEARCH_RETRY_BATCHES);
  await composed.close();
});
