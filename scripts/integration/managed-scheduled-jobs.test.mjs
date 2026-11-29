import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createDatabaseJobLedger } from "../../server/managed/daily-jobs.mjs";
import { createScheduler } from "../../server/managed/scheduler.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { jobLedgerConformance } from "../tests/helpers/job-ledger-conformance.mjs";
import { schedulerConformance } from "../tests/helpers/scheduler-conformance.mjs";

/**
 * DG-403 scheduler port (contract E2, criteria 2 and 3): the job ledger and
 * scheduler conformance suites against the database ledger
 * (scheduled_job_days, migration 102) on a real PostgreSQL store, in a
 * database of its own per case (a copy of one migrated template), so each
 * case starts from an empty table. "Two
 * processes" are two stores (two connection pools) on the one database, as
 * two server processes of one deployment; the table's CHECK and the
 * upsert's GREATEST are PostgreSQL's here, not a model's.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(
    process.env.ATLAS_DB_TEST_CONTAINER ?? "",
  ) ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const TOKEN = "job-token-0123456789abcdefghijklmnopqrstuv";
let shared;
const opened = [];
/** The migrated template database, created once; never connected after. */
function template() {
  shared ??= (async () => {
    const admin = new pg.Client({ connectionString });
    await admin.connect();
    const name = `atlas_scheduled_jobs_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE DATABASE ${name}`);
    const url = new URL(connectionString);
    url.pathname = `/${name}`;
    await migrateManaged({ connectionString: url.href, ssl: false });
    return { admin, name };
  })();
  return shared;
}
/**
 * A database of its own for one case (a copy of the migrated template, so
 * an empty scheduled_job_days), with two stores on it and an owner client
 * for direct statements.
 */
async function fresh() {
  // The copy's number is taken before the first await, so concurrent calls
  // never pick the same name.
  const opening = { index: opened.length, stores: [] };
  opened.push(opening);
  const { admin, name: base } = await template();
  opening.name = `${base}_${opening.index}`;
  await admin.query(`CREATE DATABASE ${opening.name} TEMPLATE ${base}`);
  const url = new URL(connectionString);
  url.pathname = `/${opening.name}`;
  opening.owner = new pg.Client({ connectionString: url.href });
  await opening.owner.connect();
  opening.stores = [
    createPostgresStore({ connectionString: url.href, ssl: false }),
    createPostgresStore({ connectionString: url.href, ssl: false }),
  ];
  return opening;
}
/** The database each ledger of `makeLedger` was built on. */
const ledgerOpening = new WeakMap();
async function freshLedger() {
  const opening = await fresh();
  const ledger = createDatabaseJobLedger({ store: opening.stores[0] });
  ledgerOpening.set(ledger, opening);
  return ledger;
}
after(async () => {
  if (!shared) return;
  const { admin, name } = await shared;
  for (const { name: copy, owner, stores } of opened) {
    for (const store of stores) await store.close();
    await owner?.end();
    if (copy) await admin.query(`DROP DATABASE IF EXISTS ${copy}`);
  }
  await admin.query(`DROP DATABASE IF EXISTS ${name}`);
  await admin.end();
});

jobLedgerConformance({
  test,
  name: "database ledger (PostgreSQL)",
  makeLedger: freshLedger,
  makePair: async () =>
    (await fresh()).stores.map((store) => createDatabaseJobLedger({ store })),
});

schedulerConformance({
  test,
  name: "external over the database ledger (PostgreSQL)",
  makeLedger: freshLedger,
  // The second process of the "two processes" case uses the second pool.
  makeSecondLedger: (ledger) =>
    createDatabaseJobLedger({ store: ledgerOpening.get(ledger).stores[1] }),
  make: ({ clock, logger, ledger }) =>
    createScheduler({
      config: { adapter: "external", token: TOKEN },
      clock,
      logger,
      ledger,
    }),
});

test("two processes on one database: a job one ran today is not due in the other", async () => {
  const {
    owner,
    stores: [first, second],
  } = await fresh();
  const runs = [];
  const scheduler = (store, label) => {
    const s = createScheduler({
      config: { adapter: "external", token: TOKEN },
      ledger: createDatabaseJobLedger({ store }),
    });
    s.register("stats-rollup", async ({ now }) => {
      runs.push([label, new Date(now).toISOString().slice(0, 10)]);
    });
    return s;
  };
  const a = scheduler(first, "a");
  const b = scheduler(second, "b");
  const noon = Date.UTC(2026, 10, 29, 12);
  assert.deepEqual(await a.runDue({ now: noon }), {
    ran: ["stats-rollup"],
    failed: [],
  });
  assert.deepEqual(await b.runDue({ now: noon + 60000 }), {
    ran: [],
    failed: [],
  });
  assert.deepEqual(await b.runDue({ now: noon + 86400000 }), {
    ran: ["stats-rollup"],
    failed: [],
  });
  assert.deepEqual(runs, [
    ["a", "2026-11-29"],
    ["b", "2026-11-30"],
  ]);
  assert.deepEqual(
    (
      await owner.query(
        "SELECT job, to_char(last_day,'YYYY-MM-DD') AS day FROM scheduled_job_days",
      )
    ).rows,
    [{ job: "stats-rollup", day: "2026-11-30" }],
  );
  await a.stop();
  await b.stop();
});

test("the table refuses a malformed job name and a missing day itself", async () => {
  const { owner } = await fresh();
  for (const [job, day] of [
    ["Stats", "2026-11-29"],
    ["", "2026-11-29"],
    [`j${"x".repeat(64)}`, "2026-11-29"],
    ["stats", null],
  ])
    await assert.rejects(
      owner.query(
        "INSERT INTO scheduled_job_days(job,last_day) VALUES($1,$2)",
        [job, day],
      ),
      /check constraint|not-null constraint|null value/,
    );
});
