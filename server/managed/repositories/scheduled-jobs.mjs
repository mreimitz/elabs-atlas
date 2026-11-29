import { StoreError } from "../store-errors.mjs";

/**
 * Scheduled job days (migration 102, DG-403 contract E2): the last UTC day
 * each daily job ran without failing. The scheduler (daily-jobs.mjs,
 * `createDatabaseJobLedger`) reads the days of its jobs and records a day
 * after a run; a record keeps the later of the stored and the new day, so
 * processes racing on one job leave one value that never moves back.
 */
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NAMES = 64;

const bad = () => {
  throw new StoreError("invalid-input");
};
const name = (value) =>
  typeof value === "string" && NAME.test(value) ? value : bad();
const day = (value) =>
  typeof value === "string" &&
  DAY.test(value) &&
  Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
    ? value
    : bad();

export function scheduledJobRepositories(tx) {
  return {
    scheduledJobs: Object.freeze({
      /** A Map from each named job that ran to its last day (`YYYY-MM-DD`). */
      async lastDays(names) {
        if (!Array.isArray(names) || names.length > MAX_NAMES) bad();
        names.forEach(name);
        if (names.length === 0) return new Map();
        const { rows } = await tx.query(
          "SELECT job, to_char(last_day,'YYYY-MM-DD') AS day FROM scheduled_job_days WHERE job = ANY($1::text[])",
          [names],
        );
        return new Map(rows.map((row) => [row.job, row.day]));
      },
      /** Records `last` as the job's day unless a later one is stored. */
      async record(job, last) {
        tx.write();
        await tx.query(
          "INSERT INTO scheduled_job_days(job,last_day) VALUES($1,$2::date) ON CONFLICT (job) DO UPDATE SET last_day = GREATEST(scheduled_job_days.last_day, EXCLUDED.last_day)",
          [name(job), day(last)],
        );
      },
    }),
  };
}
