import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  loadManagedConfig,
  ManagedConfigError,
} from "../../server/managed/config.mjs";
import { createScheduler } from "../../server/managed/scheduler.mjs";
import {
  pruneTableChanges,
  TABLE_CHANGES_DAYS,
  TABLE_CHANGES_PRUNE,
} from "../../server/managed/table-changes-prune.mjs";
import { configInput } from "./helpers/identity-harness.mjs";

// DG-594: the daily prune of a table's changes against a fake store, and its
// operator setting. That PostgreSQL deletes only changes older than the kept
// days, in batches, refuses fewer than 90 days, and that atlas_runtime has
// no DELETE of its own, is proven in scripts/integration/
// managed-table-changes-prune.test.mjs.

function fakeStore(counts) {
  const calls = [];
  return {
    calls,
    async transaction(fn) {
      let wrote = false;
      return fn({
        write() {
          wrote = true;
        },
        async query(sql, values) {
          calls.push({ sql, values, wrote });
          return {
            rows: [
              {
                deleted:
                  calls.length <= counts.length ? counts[calls.length - 1] : 0,
              },
            ],
          };
        },
      });
    },
  };
}

test("prunes in bounded batches, one write transaction each, until a short batch", async () => {
  const store = fakeStore([1000, 1000, 7]);
  const lines = [];
  assert.deepEqual(
    await pruneTableChanges({ store, log: (line) => lines.push(line) }),
    { pruned: 2007 },
  );
  // One line a run; the last batch was short, so nothing is left behind.
  assert.deepEqual(lines, [
    { event: "table-changes-pruned", pruned: 2007, more: false },
  ]);
  assert.equal(store.calls.length, 3);
  for (const call of store.calls) {
    assert.equal(call.wrote, true);
    assert.match(call.sql, /^SELECT public\.prune_table_row_changes\(/);
    assert.deepEqual(call.values, [90, 1000]);
  }
});

test("one run stops after its batch count; the kept days reach the database", async () => {
  const store = fakeStore([2, 2, 2, 2]);
  const lines = [];
  assert.deepEqual(
    await pruneTableChanges({
      store,
      keepDays: 120,
      batch: 2,
      batches: 3,
      log: (line) => lines.push(line),
    }),
    { pruned: 6 },
  );
  // The run hit its batch cap with a full last batch: more is waiting.
  assert.deepEqual(lines, [
    { event: "table-changes-pruned", pruned: 6, more: true },
  ]);
  assert.equal(store.calls.length, 3);
  // A short batch at the cap leaves nothing behind.
  const done = [];
  await pruneTableChanges({
    store: fakeStore([2, 2, 1]),
    batch: 2,
    batches: 3,
    log: (line) => done.push(line),
  });
  assert.deepEqual(done, [
    { event: "table-changes-pruned", pruned: 5, more: false },
  ]);
  assert.deepEqual(store.calls[0].values, [120, 2]);
  assert.deepEqual(TABLE_CHANGES_PRUNE, { batch: 1000, batches: 100 });
  assert.deepEqual(TABLE_CHANGES_DAYS, { default: 90, min: 90, max: 3650 });
});

test("refuses fewer than 90 days, an invalid bound or an impossible answer", async () => {
  for (const input of [
    { keepDays: 89 },
    { keepDays: 0 },
    { keepDays: 3651 },
    { keepDays: 90.5 },
    { keepDays: "90" },
    { batch: 0 },
    { batch: 1001 },
    { batches: 0 },
    { log: "not a function" },
  ])
    await assert.rejects(
      pruneTableChanges({ store: fakeStore([]), ...input }),
      TypeError,
      JSON.stringify(input),
    );
  await assert.rejects(pruneTableChanges({}), TypeError);
  for (const bad of [-1, 1001, 1.5, "3", null, undefined])
    await assert.rejects(
      pruneTableChanges({ store: fakeStore([bad]) }),
      /Invalid table change pruning result/,
    );
});

test("ATLAS_TABLE_CHANGES_DAYS: 90 to 3650, unset is the default, anything else stops the start", () => {
  const daysOf = (value) =>
    loadManagedConfig(
      value === undefined ? {} : { ATLAS_TABLE_CHANGES_DAYS: value },
      { requireDist: false },
    ).services.tableChangesDays;
  assert.equal(daysOf(undefined), undefined);
  assert.equal(daysOf(""), undefined);
  assert.equal(daysOf("90"), 90);
  assert.equal(daysOf("365"), 365);
  assert.equal(daysOf("3650"), 3650);
  for (const value of [
    "89",
    "30",
    "0",
    "3651",
    "-90",
    "90.5",
    "090",
    "90 days",
    "ninety",
  ])
    assert.throws(
      () => daysOf(value),
      (error) =>
        error instanceof ManagedConfigError &&
        error.setting === "ATLAS_TABLE_CHANGES_DAYS" &&
        error.message.includes(JSON.stringify(value)) &&
        error.message.includes("from 90 to 3650"),
      value,
    );
});

test("the floor and the batch clamp live in the database function", () => {
  const migration = readFileSync(
    new URL(
      "../../server/managed/migrations/160-table-change-prune.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    migration,
    /FUNCTION public\.prune_table_row_changes\(keep_days integer, batch integer\)[\s\S]*SECURITY DEFINER SET search_path=pg_catalog,public[\s\S]*keep_days < 90[\s\S]*least\(coalesce\(batch, 1\), 1000\)[\s\S]*FOR UPDATE SKIP LOCKED/,
  );
  assert.match(
    migration,
    /REVOKE ALL ON FUNCTION public\.prune_table_row_changes\(integer, integer\) FROM PUBLIC/,
  );
  assert.doesNotMatch(
    migration,
    /CREATE (OR REPLACE )?FUNCTION public\.forbid_immutable_change/,
  );
});

async function runJob(services) {
  const schedulers = [];
  const lines = [];
  const store = fakeStore([3]);
  const ledger = {
    lastDays: async (names) =>
      new Map(
        names.map((n) => [n, n === "table-changes" ? null : "2026-12-19"]),
      ),
    record: async () => {},
  };
  const work = async (run) =>
    run({
      scheduledJobs: ledger,
      write: () => {},
      query: async (sql, values) =>
        (await store.transaction((tx) => tx.query(sql, values))) ?? {
          rows: [],
        },
    });
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: `k1:${"A".repeat(43)}`,
      ...services,
    },
    clock: () => Date.parse("2026-12-19T12:00:00Z"),
    logger: (line) => lines.push(line),
    seams: {
      store: {
        ready: async () => true,
        read: work,
        transaction: work,
        close: async () => {},
      },
      createDailyJobs: (options) => {
        const scheduler = createScheduler(options);
        schedulers.push(scheduler);
        return scheduler;
      },
    },
  });
  const result = await schedulers[0].runDue({
    now: Date.parse("2026-12-19T12:00:00Z"),
  });
  await composed.close();
  return {
    result,
    calls: store.calls,
    pruned: lines.filter((line) => line.event === "table-changes-pruned"),
  };
}

test("composition runs the table-changes job daily with the configured days", async () => {
  const set = await runJob({ tableChangesDays: 180 });
  assert.deepEqual(set.result, { ran: ["table-changes"], failed: [] });
  assert.deepEqual(set.calls[0].values, [180, 1000]);
  assert.deepEqual(set.pruned, [
    { event: "table-changes-pruned", pruned: 3, more: false },
  ]);
  const unset = await runJob({});
  assert.deepEqual(unset.result, { ran: ["table-changes"], failed: [] });
  assert.deepEqual(unset.calls[0].values, [90, 1000]);
});
