-- rollback: add-only
-- DG-488 step 4: Home's "Changed since your last visit" reads what changed
-- after a per-person mark. One row per person: the time their Home last told
-- the server it was seen (POST /api/v1/me/home/seen). Only that route writes
-- it, never backwards; the since read and the MCP read never write it.
--
-- Also DG-488 step 3: "What needs you" finds the draft locks a person holds
-- with an open takeover request. editing_locks has no index on holder_id;
-- the partial index covers exactly the rows that read asks for.
--
-- Additive: one new table and one new index. Every existing table and
-- checksum is unchanged, and an older release never reads either, so it
-- keeps running on the migrated database.
--
-- Rollback: deploy the previous release; then, as the migrator, DROP TABLE
-- public.home_visits and DROP INDEX public.editing_locks_takeover_holder and
-- delete the schema_migrations row of version 114. The marks are lost by
-- that: each person's next Home read starts again from 7 days back.
CREATE TABLE public.home_visits (
  subject_id uuid PRIMARY KEY REFERENCES public.subjects(id),
  seen_at timestamptz NOT NULL
);

CREATE INDEX editing_locks_takeover_holder
  ON public.editing_locks (holder_id)
  WHERE takeover_requested_by IS NOT NULL;
