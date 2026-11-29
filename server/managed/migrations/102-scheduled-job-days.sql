-- DG-403 (contract E2, the scheduler port): the daily jobs record their last
-- successful day in the database, so "due" is decided there and not in
-- process memory. Additive: checksums 001-101 and every existing row are
-- unchanged.
--
-- scheduled_job_days: one row per daily job (its registered name), holding
-- the last UTC day it ran without failing. The scheduler (daily-jobs.mjs)
-- runs a job only when that day is before today and records the day after
-- the run; the record keeps the later of the stored and the new day
-- (GREATEST), so two processes recording the same day, or a late process
-- recording an earlier one, leave one value that never moves back. The jobs
-- are safe to repeat for a day, so a run whose record was lost only runs
-- again. No history and no person: a row is a job name and a date.
CREATE TABLE public.scheduled_job_days (
  job text PRIMARY KEY CHECK (job ~ '^[a-z][a-z0-9-]{0,63}$'),
  last_day date NOT NULL
);
REVOKE ALL ON public.scheduled_job_days FROM PUBLIC;
