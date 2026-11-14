import { logSafely } from "./http.mjs";

/**
 * DG-217: one scheduler for the managed server's daily jobs. Each registered
 * job runs once when the scheduler starts (its own catch-up, such as the
 * statistics rollup of every missing day of the last 365) and then once per
 * UTC day, shortly after midnight (`DAILY_JOB_DELAY_MS` past 00:00Z).
 *
 * - Jobs run one after another, never overlapping: a run that is still busy
 *   at the next due time is not started twice.
 * - A failing job only logs its code (`daily-job-failed`) and the next job
 *   still runs; the next day tries again.
 * - The timer is unref'd, so it never keeps the process alive, and `stop()`
 *   clears it and waits for a run in progress. A stopped scheduler does not
 *   start again.
 * - `clock` and `timers` are injectable: tests drive the schedule without
 *   real timers or waiting.
 *
 * Composition registers the jobs (composition.mjs) and the entry points call
 * `start()` after the server composed (start.mjs, dev-managed.mjs); closing
 * the composition stops it.
 */
export const DAILY_JOB_DELAY_MS = 5 * 60 * 1000;
const DAY_MS = 86400000;
const NAME = /^[a-z][a-z0-9-]{0,63}$/;

/** Milliseconds from `now` to the next daily run (00:00Z plus `delayMs`). */
export function msUntilNextRun(now, delayMs = DAILY_JOB_DELAY_MS) {
  if (!Number.isFinite(now)) throw new TypeError("Invalid clock value.");
  const midnight = Math.floor(now / DAY_MS) * DAY_MS;
  let next = midnight + delayMs;
  if (next <= now) next += DAY_MS;
  return next - now;
}

export function createDailyJobs({
  clock = Date.now,
  logger,
  timers = { setTimeout, clearTimeout },
  delayMs = DAILY_JOB_DELAY_MS,
} = {}) {
  const jobs = new Map();
  let state = "idle",
    timer = null,
    running = null;
  const log = (entry) => logSafely(logger ?? (() => {}), entry);

  async function runAll(reason) {
    for (const [job, run] of jobs) {
      if (state === "stopped") return;
      const startedAt = clock();
      try {
        const result = await run();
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
      }
    }
  }

  function run(reason) {
    if (running) return running;
    running = runAll(reason).finally(() => {
      running = null;
      schedule();
    });
    return running;
  }

  function schedule() {
    if (state !== "started" || timer) return;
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
    /** Adds a job (`run` returns a promise); only before `start()`. */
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
    /** Runs every job now (start-up catch-up), then once per UTC day. */
    start() {
      if (state !== "idle") return running ?? Promise.resolve();
      state = "started";
      return run("start");
    },
    /** Clears the timer and waits for a run in progress. */
    stop() {
      state = "stopped";
      if (timer) timers.clearTimeout(timer);
      timer = null;
      return (running ?? Promise.resolve()).catch(() => {});
    },
    /** For tests and status: the registered job names. */
    names: () => [...jobs.keys()],
  });
}
