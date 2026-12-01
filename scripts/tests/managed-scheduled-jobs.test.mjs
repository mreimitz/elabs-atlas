import test from "node:test";
import assert from "node:assert/strict";
import { createDatabaseJobLedger } from "../../server/managed/daily-jobs.mjs";
import { createScheduler } from "../../server/managed/scheduler.mjs";
import { scheduledJobRepositories } from "../../server/managed/repositories/scheduled-jobs.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { jobLedgerConformance } from "./helpers/job-ledger-conformance.mjs";
import { schedulerConformance } from "./helpers/scheduler-conformance.mjs";

/**
 * DG-403 (contract E2): the database job ledger (createDatabaseJobLedger and
 * repositories/scheduled-jobs.mjs) over a model of the store, so the unit
 * run proves its contract without PostgreSQL. The model answers exactly the
 * repository's two statements, keeps the later day only when the statement
 * says GREATEST, and refuses a write in a read. The same suites run on real
 * PostgreSQL in scripts/integration/managed-scheduled-jobs.test.mjs.
 */
const SELECT =
  "SELECT job, to_char(last_day,'YYYY-MM-DD') AS day FROM scheduled_job_days WHERE job = ANY($1::text[])";
const UPSERT_PREFIX =
  "INSERT INTO scheduled_job_days(job,last_day) VALUES($1,$2::date) ON CONFLICT (job) DO UPDATE SET last_day = ";

function modelStore() {
  const rows = new Map();
  const statements = [];
  let down = false;
  const tx = (readOnly) => {
    const t = {
      canWrite() {
        return !readOnly;
      },
      write() {
        if (readOnly) throw new StoreError("read-only-transaction");
      },
      async query(sql, params) {
        statements.push({ sql, readOnly });
        if (down) throw new StoreError("unavailable");
        if (sql === SELECT)
          return {
            rows: params[0]
              .filter((job) => rows.has(job))
              .map((job) => ({ job, day: rows.get(job) })),
          };
        if (sql.startsWith(UPSERT_PREFIX)) {
          const [job, day] = params;
          const keep =
            sql.slice(UPSERT_PREFIX.length) ===
            "GREATEST(scheduled_job_days.last_day, EXCLUDED.last_day)";
          if (!rows.has(job) || !keep || rows.get(job) < day)
            rows.set(job, day);
          return { rowCount: 1 };
        }
        throw new Error(`unexpected statement: ${sql}`);
      },
    };
    return Object.assign(t, scheduledJobRepositories(t));
  };
  return {
    rows,
    statements,
    goDown() {
      down = true;
    },
    // As on PostgreSQL, a transaction runs only after more than one turn of
    // the event loop (a pooled connection, then BEGIN's round trip), so a
    // job body never starts within one turn of the runDue call.
    read: async (fn) => {
      await connection();
      return fn(tx(true));
    },
    transaction: async (fn) => {
      await connection();
      return fn(tx(false));
    },
  };
}

const connection = () =>
  new Promise((resolve) => setImmediate(() => setImmediate(resolve)));

jobLedgerConformance({
  test,
  name: "database ledger (model store)",
  makeLedger: () => createDatabaseJobLedger({ store: modelStore() }),
  makePair: () => {
    const store = modelStore();
    return [
      createDatabaseJobLedger({ store }),
      createDatabaseJobLedger({ store }),
    ];
  },
});

const ledgerStore = new WeakMap();
schedulerConformance({
  test,
  name: "external over the database ledger (model store)",
  makeLedger: () => {
    const store = modelStore();
    const ledger = createDatabaseJobLedger({ store });
    ledgerStore.set(ledger, store);
    return ledger;
  },
  // The second process: its own ledger over the same model store.
  makeSecondLedger: (ledger) =>
    createDatabaseJobLedger({ store: ledgerStore.get(ledger) }),
  make: ({ clock, logger, ledger }) =>
    createScheduler({
      config: {
        adapter: "external",
        token: "job-token-0123456789abcdefghijklmnopqrstuv",
      },
      clock,
      logger,
      ledger,
    }),
});

test("the database ledger reads in a read transaction and records in a write one", async () => {
  const store = modelStore();
  const ledger = createDatabaseJobLedger({ store });
  await ledger.record("stats-rollup", "2026-11-29");
  await ledger.lastDays(["stats-rollup"]);
  assert.deepEqual(
    store.statements.map(({ sql, readOnly }) => [sql.slice(0, 6), readOnly]),
    [
      ["INSERT", false],
      ["SELECT", true],
    ],
  );
  // A refused entry never reaches the store.
  await assert.rejects(ledger.record("Stats", "2026-11-29"), TypeError);
  await assert.rejects(ledger.lastDays(["Stats"]), TypeError);
  assert.equal(store.statements.length, 2);
});

test("the database ledger needs a store, and a store that is down rejects", async () => {
  for (const input of [undefined, {}, { store: null }, { store: {} }])
    assert.throws(() => createDatabaseJobLedger(input), TypeError);
  const store = modelStore();
  const ledger = createDatabaseJobLedger({ store });
  store.goDown();
  await assert.rejects(ledger.lastDays(["job"]), { code: "unavailable" });
  await assert.rejects(ledger.record("job", "2026-11-29"), {
    code: "unavailable",
  });
  // The scheduler reports the unreadable ledger as unavailable and runs nothing.
  let ran = false;
  const scheduler = createScheduler({
    config: {
      adapter: "external",
      token: "job-token-0123456789abcdefghijklmnopqrstuv",
    },
    ledger,
  });
  scheduler.register("never", async () => {
    ran = true;
  });
  await assert.rejects(scheduler.runDue({ now: Date.UTC(2026, 10, 29, 12) }), {
    code: "scheduler-unavailable",
  });
  assert.equal(ran, false);
});

test("the scheduled job repository refuses malformed input with invalid-input and a write in a read", async () => {
  const store = modelStore();
  await store.read(async (tx) => {
    for (const names of [null, "job", ["Job"], [1], Array(65).fill("job")])
      await assert.rejects(tx.scheduledJobs.lastDays(names), {
        name: "StoreError",
        code: "invalid-input",
      });
    await assert.rejects(tx.scheduledJobs.record("job", "2026-11-29"), {
      code: "read-only-transaction",
    });
  });
  await store.transaction(async (tx) => {
    for (const [job, day] of [
      ["Job", "2026-11-29"],
      ["job", "2026-02-30"],
      ["job", "29.11.2026"],
      ["job", null],
    ])
      await assert.rejects(tx.scheduledJobs.record(job, day), {
        code: "invalid-input",
      });
    assert.equal((await tx.scheduledJobs.lastDays([])).size, 0);
  });
  assert.equal(store.statements.length, 0, "nothing reached the database");
});
