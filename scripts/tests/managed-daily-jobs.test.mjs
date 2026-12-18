import test from "node:test";
import assert from "node:assert/strict";
import {
  DAILY_JOB_DELAY_MS,
  createDailyJobs,
  msUntilNextRun,
} from "../../server/managed/daily-jobs.mjs";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { SUPPORTED_SCHEMA_VERSION } from "../../server/managed/schema-version.mjs";

/**
 * DG-217 shared daily scheduler with a fake clock and fake timers: a run at
 * start, then once per UTC day shortly after midnight, never overlapping, a
 * failing job only logged, the timer unref'd, and stop() final.
 */
const DAY = 86400000;
const midnight = Date.UTC(2026, 9, 27);

test("the next run is the next 00:00Z plus the delay", () => {
  assert.equal(DAILY_JOB_DELAY_MS, 5 * 60 * 1000);
  assert.equal(msUntilNextRun(midnight), DAILY_JOB_DELAY_MS);
  assert.equal(
    msUntilNextRun(midnight + DAILY_JOB_DELAY_MS),
    DAY,
    "exactly at the run time: the next day",
  );
  assert.equal(
    msUntilNextRun(midnight + 12 * 3600000),
    12 * 3600000 + DAILY_JOB_DELAY_MS,
  );
  assert.equal(msUntilNextRun(midnight + 1000, 0), DAY - 1000);
  assert.throws(() => msUntilNextRun(Number.NaN), TypeError);
});

function harness(start = midnight + 3600000) {
  let now = start;
  const pending = [];
  const timers = {
    setTimeout(fn, ms) {
      const timer = {
        fn,
        due: now + ms,
        unrefed: false,
        unref() {
          this.unrefed = true;
          return this;
        },
      };
      pending.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      const i = pending.indexOf(timer);
      if (i >= 0) pending.splice(i, 1);
    },
  };
  const logs = [];
  return {
    pending,
    logs,
    clock: () => now,
    timers,
    logger: (entry) => logs.push(entry),
    /** Moves the clock to the next timer and fires it. */
    async fire() {
      const timer = pending.shift();
      assert.ok(timer, "a timer is pending");
      now = timer.due;
      timer.fn();
      // Let the run and its rescheduling settle.
      for (let i = 0; i < 10; i++) await Promise.resolve();
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

test("jobs run at start, then once per UTC day; the timer never holds the process", async () => {
  const h = harness();
  const jobs = createDailyJobs(h);
  const runs = [];
  jobs.register("stats-rollup", async () => {
    runs.push(["stats", h.clock()]);
    return { rolled: 3 };
  });
  jobs.register("other-job", async () => {
    runs.push(["other", h.clock()]);
  });
  assert.deepEqual(jobs.names(), ["stats-rollup", "other-job"]);
  await jobs.start();
  assert.deepEqual(
    runs.map(([name]) => name),
    ["stats", "other"],
  );
  assert.equal(h.pending.length, 1);
  assert.equal(h.pending[0].unrefed, true);
  assert.equal(h.pending[0].due, midnight + DAY + DAILY_JOB_DELAY_MS);
  assert.deepEqual(h.logs[0], {
    event: "daily-job",
    job: "stats-rollup",
    reason: "start",
    ms: 0,
    rolled: 3,
  });
  assert.deepEqual(h.logs[1], {
    event: "daily-job",
    job: "other-job",
    reason: "start",
    ms: 0,
  });
  await h.fire();
  assert.equal(runs.length, 4);
  assert.equal(runs[2][1], midnight + DAY + DAILY_JOB_DELAY_MS);
  assert.equal(h.logs[2].reason, "daily");
  // The next day is scheduled again.
  assert.equal(h.pending.length, 1);
  assert.equal(h.pending[0].due, midnight + 2 * DAY + DAILY_JOB_DELAY_MS);
  // start() twice does not start a second schedule.
  await jobs.start();
  assert.equal(runs.length, 4);
  assert.equal(h.pending.length, 1);
  await jobs.stop();
  assert.equal(h.pending.length, 0);
});

test("a failing job logs only its code and the next job still runs", async () => {
  const h = harness();
  const jobs = createDailyJobs(h);
  let ran = false;
  jobs.register("broken", async () => {
    const error = new Error("secret detail");
    error.code = "unavailable";
    throw error;
  });
  jobs.register("plain", async () => {
    throw new Error("no code");
  });
  jobs.register("after", async () => {
    ran = true;
  });
  await jobs.start();
  assert.equal(ran, true);
  assert.deepEqual(h.logs.slice(0, 2), [
    {
      event: "daily-job-failed",
      job: "broken",
      reason: "start",
      code: "unavailable",
    },
    {
      event: "daily-job-failed",
      job: "plain",
      reason: "start",
      code: "job-failed",
    },
  ]);
  assert.ok(!JSON.stringify(h.logs).includes("secret detail"));
  // A logger that throws never breaks the scheduler.
  const quiet = createDailyJobs({
    ...harness(),
    logger: () => {
      throw new Error("log down");
    },
  });
  quiet.register("ok", async () => {});
  await quiet.start();
  await quiet.stop();
  await jobs.stop();
});

test("runs never overlap and stop() waits for the run in progress", async () => {
  const h = harness();
  const jobs = createDailyJobs(h);
  let release,
    active = 0,
    most = 0;
  jobs.register("slow", async () => {
    active++;
    most = Math.max(most, active);
    await new Promise((resolve) => {
      release = resolve;
    });
    active--;
  });
  const started = jobs.start();
  const again = jobs.start();
  assert.equal(most, 1);
  // No daily timer while the start-up run is still busy.
  assert.equal(h.pending.length, 0);
  const stopped = jobs.stop();
  let done = false;
  void stopped.then(() => {
    done = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(done, false, "stop waits for the run");
  release();
  await stopped;
  await started;
  await again;
  assert.equal(done, true);
  assert.equal(most, 1);
  // Stopped is final: no timer and no further start.
  assert.equal(h.pending.length, 0);
  await jobs.start();
  assert.equal(h.pending.length, 0);
});

test("jobs are registered only before start, once, with a plain name", async () => {
  const h = harness();
  const jobs = createDailyJobs(h);
  const job = async () => {};
  for (const bad of ["", "Stats", "1st", "a b", "x".repeat(65), null])
    assert.throws(() => jobs.register(bad, job), /registration/, String(bad));
  assert.throws(() => jobs.register("ok", "not a function"), /registration/);
  jobs.register("ok", job);
  assert.throws(() => jobs.register("ok", job), /registration/);
  await jobs.start();
  assert.throws(() => jobs.register("late", job), /registration/);
  await jobs.stop();
  // A scheduler with no jobs starts and stops cleanly.
  const empty = createDailyJobs(harness());
  await empty.start();
  await empty.stop();
});

test("no job runs while the schema is not servable, on any trigger (DG-531)", async () => {
  const h = harness();
  let ready = false;
  const jobs = createDailyJobs({ ...h, ready: async () => ready });
  const runs = [];
  jobs.register("stats-rollup", async () => {
    runs.push("stats");
  });
  // The start-up catch-up writes nothing and says why.
  await jobs.start();
  assert.deepEqual(runs, []);
  assert.deepEqual(h.logs, [
    {
      event: "daily-jobs-skipped",
      reason: "start",
      code: "schema-not-servable",
    },
  ]);
  // The daily timer is still armed, and its run is skipped as well.
  await h.fire();
  assert.deepEqual(runs, []);
  assert.equal(h.logs.at(-1).event, "daily-jobs-skipped");
  // A run-due trigger is refused as the ledger being unreachable.
  await assert.rejects(jobs.runDue(), { code: "scheduler-unavailable" });
  assert.deepEqual(runs, []);
  // A ready check that throws counts as not ready.
  const throwing = createDailyJobs({
    ...harness(),
    ready: async () => {
      throw new Error("down");
    },
  });
  throwing.register("stats-rollup", async () => runs.push("throwing"));
  await throwing.start();
  assert.deepEqual(runs, []);
  await throwing.stop();
  // Once ready, the next run does the work.
  ready = true;
  await h.fire();
  assert.deepEqual(runs, ["stats"]);
  await jobs.stop();
});

test("an old build on a newer schema that is not add-only runs no daily job (DG-531)", async (t) => {
  let schema = {
    known: SUPPORTED_SCHEMA_VERSION,
    newest: SUPPORTED_SCHEMA_VERSION + 2,
    unsafe: 1,
  };
  t.mock.method(pg.Pool.prototype, "query", async () => ({
    rows: [schema],
    rowCount: 1,
  }));
  const postgres = createPostgresStore({
    connectionString: "postgres://atlas@127.0.0.1:1/atlas",
    ssl: false,
  });
  t.after(() => postgres.close?.());
  const h = harness();
  const jobs = createDailyJobs({ ...h, ready: postgres.schemaServableNow });
  const runs = [];
  jobs.register("stats-rollup", async () => {
    runs.push("stats");
  });
  await jobs.start();
  assert.deepEqual(runs, []);
  assert.equal(h.logs[0].code, "schema-not-servable");
  // An older schema is not servable either.
  schema = {
    known: SUPPORTED_SCHEMA_VERSION - 1,
    newest: SUPPORTED_SCHEMA_VERSION - 1,
    unsafe: 0,
  };
  await h.fire();
  assert.deepEqual(runs, []);
  // Exactly this build's schema: the next run does the work.
  schema = {
    known: SUPPORTED_SCHEMA_VERSION,
    newest: SUPPORTED_SCHEMA_VERSION,
    unsafe: 0,
  };
  await h.fire();
  assert.deepEqual(runs, ["stats"]);
  await jobs.stop();
});
