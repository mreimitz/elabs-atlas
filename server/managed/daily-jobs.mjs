import { logSafely } from "./http.mjs";

/**
 * DG-217: one scheduler for the managed server's daily jobs. DG-403 makes it
 * the core of the scheduler port (scheduler.mjs picks the adapter):
 *
 * - `in-process` (the default): each registered job runs once when the
 *   scheduler starts (its own catch-up, such as the statistics rollup of
 *   every missing day of the last 365) and then once per UTC day, shortly
 *   after midnight (`DAILY_JOB_DELAY_MS` past 00:00Z).
 * - `external`: `start()` arms nothing; an outside trigger calls `runDue`.
 *
 * Either way:
 *
 * - `runDue({ now })` runs every job whose last successful UTC day (in the
 *   job ledger) is before `now`'s, records the day after each success, and
 *   resolves `{ ran, failed }` (job names). A second call on the same day
 *   finds nothing due. A ledger that cannot be read rejects with code
 *   `scheduler-unavailable`; nothing ran.
 * - Every successful run records its day in the ledger, so a `runDue` later
 *   that day finds the job done. The default ledger lives in this process
 *   (`createMemoryJobLedger`); with a store, composition passes the
 *   database one (`createDatabaseJobLedger`), which every process shares.
 * - Runs (start, daily, due) happen one after another, never overlapping: a
 *   run that is still busy at the next due time is not started twice.
 * - A failing job only logs its code (`daily-job-failed`) and the next job
 *   still runs; the next day tries again.
 * - The timer is unref'd, so it never keeps the process alive, and `stop()`
 *   clears it and waits for a run in progress. A stopped scheduler does not
 *   start or run again.
 * - `clock` and `timers` are injectable: tests drive the schedule without
 *   real timers or waiting.
 * - A job is `run({ now })` and must be safe to repeat for the same day:
 *   several processes may run it (docs/managed-platform-contract.md,
 *   "Daily jobs and the scheduler port").
 *
 * Composition registers the jobs (composition.mjs) and the entry points call
 * `start()` after the server composed (start.mjs, dev-managed.mjs); closing
 * the composition stops it.
 */
export const DAILY_JOB_DELAY_MS = 5 * 60 * 1000;
const DAY_MS = 86400000;
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const SCHEDULER_ADAPTERS = Object.freeze(["in-process", "external"]);

/** Milliseconds from `now` to the next daily run (00:00Z plus `delayMs`). */
export function msUntilNextRun(now, delayMs = DAILY_JOB_DELAY_MS) {
  if (!Number.isFinite(now)) throw new TypeError("Invalid clock value.");
  const midnight = Math.floor(now / DAY_MS) * DAY_MS;
  let next = midnight + delayMs;
  if (next <= now) next += DAY_MS;
  return next - now;
}

/** The UTC day (`YYYY-MM-DD`) of a clock value. */
export function utcDay(now) {
  if (!Number.isFinite(now)) throw new TypeError("Invalid clock value.");
  return new Date(Math.floor(now / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The job ledger interface: `lastDays(names)` resolves a Map from job name to
 * its last successful UTC day (`YYYY-MM-DD`; absent when it never ran) and
 * `record(name, day)` keeps the later of the stored day and `day`, so two
 * processes recording the same day leave one value and a day never moves
 * back. Both refuse a malformed name, day or list with a TypeError before
 * reading or writing anything. Two ledgers implement it:
 * `createMemoryJobLedger` (in this process: it serves one server, and a
 * restart forgets it) and `createDatabaseJobLedger` (the
 * scheduled_job_days table, migration 102, shared by every process).
 */
const MAX_LEDGER_NAMES = 64;
function checkNames(names) {
  if (
    !Array.isArray(names) ||
    names.length > MAX_LEDGER_NAMES ||
    !names.every((name) => typeof name === "string" && NAME.test(name))
  )
    throw new TypeError("Invalid job ledger names.");
}
/** Whether `day` (`YYYY-MM-DD`) names a day of the calendar. */
function realDay(day) {
  const at = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === day;
}
function checkEntry(name, day) {
  if (
    typeof name !== "string" ||
    !NAME.test(name) ||
    typeof day !== "string" ||
    !DAY.test(day) ||
    !realDay(day)
  )
    throw new TypeError("Invalid job ledger entry.");
}

export function createMemoryJobLedger() {
  const days = new Map();
  return Object.freeze({
    async lastDays(names) {
      checkNames(names);
      return new Map(
        names.filter((name) => days.has(name)).map((n) => [n, days.get(n)]),
      );
    },
    async record(name, day) {
      checkEntry(name, day);
      if (!days.has(name) || days.get(name) < day) days.set(name, day);
    },
  });
}

/**
 * The job ledger in the database (scheduled_job_days, migration 102;
 * repositories/scheduled-jobs.mjs): every process of one deployment shares
 * it, so a job one process ran today is not due in another, and a restart
 * remembers it. A read is one read-only transaction, a record one write
 * transaction (an upsert keeping the later day). A store that cannot be
 * reached rejects, which the scheduler reports as `scheduler-unavailable`
 * (a read) or `daily-job-unrecorded` (a record).
 */
export function createDatabaseJobLedger({ store } = {}) {
  if (
    typeof store?.read !== "function" ||
    typeof store?.transaction !== "function"
  )
    throw new TypeError("The database job ledger needs a store.");
  return Object.freeze({
    async lastDays(names) {
      checkNames(names);
      const list = [...names];
      return store.read((tx) => tx.scheduledJobs.lastDays(list));
    },
    async record(name, day) {
      checkEntry(name, day);
      await store.transaction((tx) => tx.scheduledJobs.record(name, day));
    },
  });
}

const unavailable = (cause) =>
  Object.assign(new Error("scheduler-unavailable", { cause }), {
    code: "scheduler-unavailable",
  });

export function createDailyJobs({
  clock = Date.now,
  logger,
  timers = { setTimeout, clearTimeout },
  delayMs = DAILY_JOB_DELAY_MS,
  adapter = "in-process",
  ledger = createMemoryJobLedger(),
  ready = null,
} = {}) {
  if (!SCHEDULER_ADAPTERS.includes(adapter))
    throw new Error("Invalid scheduler adapter.");
  if (
    typeof ledger?.lastDays !== "function" ||
    typeof ledger?.record !== "function"
  )
    throw new Error("Invalid job ledger.");
  const jobs = new Map();
  let state = "idle",
    timer = null,
    running = null,
    busy = null;
  const log = (entry) => logSafely(logger ?? (() => {}), entry);

  // One run at a time: the first starts at once (synchronously), later ones
  // wait for the one before.
  function exclusive(work) {
    const next = busy ? busy.then(work) : work();
    const settled = next.then(
      () => {},
      () => {},
    );
    busy = settled;
    void settled.then(() => {
      if (busy === settled) busy = null;
    });
    return next;
  }

  /** Runs one job; true when it succeeded (and its day is recorded). */
  async function runJob(job, run, reason, now) {
    const startedAt = clock();
    try {
      const result = await run({ now });
      log({
        event: "daily-job",
        job,
        reason,
        ms: Math.max(0, clock() - startedAt),
        ...(Number.isSafeInteger(result?.rolled)
          ? { rolled: result.rolled }
          : {}),
      });
    } catch (error) {
      log({
        event: "daily-job-failed",
        job,
        reason,
        code: typeof error?.code === "string" ? error.code : "job-failed",
      });
      return false;
    }
    try {
      await ledger.record(job, utcDay(now));
    } catch (error) {
      // The work is done; the next due run repeats it (jobs are repeat-safe).
      log({
        event: "daily-job-unrecorded",
        job,
        code: typeof error?.code === "string" ? error.code : "ledger-failed",
      });
    }
    return true;
  }

  // DG-531: `ready` (composition passes store.schemaServableNow, the schema
  // part of /health/ready) runs before every run. A replica that an
  // upgrade's fence missed, on a schema this build cannot serve, runs no job
  // and writes nothing.
  // Without `ready` nothing is awaited, so a run still starts synchronously.
  const notReady = async () =>
    (await Promise.resolve()
      .then(ready)
      .catch(() => false)) !== true;

  async function runAll(reason) {
    if (typeof ready === "function" && (await notReady())) {
      log({ event: "daily-jobs-skipped", reason, code: "schema-not-servable" });
      return;
    }
    for (const [job, run] of jobs) {
      if (state === "stopped") return;
      await runJob(job, run, reason, clock());
    }
  }

  async function runDueJobs(now) {
    const ran = [],
      failed = [];
    if (state === "stopped" || !jobs.size) return { ran, failed };
    if (typeof ready === "function" && (await notReady()))
      throw unavailable(new Error("schema-not-servable"));
    let last;
    try {
      last = await ledger.lastDays([...jobs.keys()]);
    } catch (error) {
      throw unavailable(error);
    }
    const day = utcDay(now);
    for (const [job, run] of jobs) {
      if (state === "stopped") break;
      const done = last.get(job);
      if (typeof done === "string" && done >= day) continue;
      ((await runJob(job, run, "due", now)) ? ran : failed).push(job);
    }
    return { ran, failed };
  }

  function run(reason) {
    if (running) return running;
    running = exclusive(() => runAll(reason)).finally(() => {
      running = null;
      schedule();
    });
    return running;
  }

  function schedule() {
    if (state !== "started" || timer || adapter !== "in-process") return;
    timer = timers.setTimeout(
      () => {
        timer = null;
        void run("daily");
      },
      msUntilNextRun(clock(), delayMs),
    );
    timer?.unref?.();
  }

  return Object.freeze({
    /** `in-process` or `external`. */
    adapter,
    /** Adds a job (`run({ now })` returns a promise); only before `start()`. */
    register(name, job) {
      if (
        typeof name !== "string" ||
        !NAME.test(name) ||
        jobs.has(name) ||
        typeof job !== "function" ||
        state !== "idle"
      )
        throw new Error("Invalid daily job registration.");
      jobs.set(name, job);
    },
    /**
     * In-process: runs every job now (start-up catch-up), then once per UTC
     * day. External: only ends registration; `runDue` does the work.
     */
    start() {
      if (state !== "idle") return running ?? Promise.resolve();
      state = "started";
      if (adapter !== "in-process") return Promise.resolve();
      return run("start");
    },
    /** Runs every job not yet done on `now`'s UTC day: `{ ran, failed }`. */
    runDue({ now = clock() } = {}) {
      if (!Number.isFinite(now))
        return Promise.reject(new TypeError("Invalid clock value."));
      return exclusive(() => runDueJobs(now));
    },
    /** Clears the timer and waits for a run in progress. */
    stop() {
      state = "stopped";
      if (timer) timers.clearTimeout(timer);
      timer = null;
      return busy ?? Promise.resolve();
    },
    /** For tests and status: the registered job names. */
    names: () => [...jobs.keys()],
  });
}
