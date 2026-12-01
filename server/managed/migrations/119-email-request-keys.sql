-- rollback: add-only
-- DG-504 milestone 1: an optional Idempotency-Key on the three email writes
-- (sendShareEmail, sendDocumentShareEmail, sendInvitationEmail). A request
-- with a key claims it here before any email is sent; a repeat with the same
-- key answers the stored result and sends nothing.
--
-- One row per (tenant, person, operation, key):
-- - state 'sending': claimed, the send is running (or the server stopped
--   mid-send). A repeat answers 409 idempotency-in-progress.
-- - state 'done': the send finished; result holds its answer for replay.
-- A claim whose send sent nothing is deleted, so the key is free again.
-- Every row expires 24 hours after its claim: the next claim deletes expired
-- rows and ignores any it could not delete. Unlike idempotency_results these
-- rows are not permanent, because a result may hold an email address.
--
-- Additive: one new table. Every existing table and checksum is unchanged,
-- and an older release never reads it, so it keeps running on the migrated
-- database (its email writes then refuse the header as before).
--
-- Rollback: deploy the previous release; then, as the migrator, DROP TABLE
-- public.email_request_keys and delete the schema_migrations row of version
-- 119. Only claims younger than 24 hours are lost.
CREATE TABLE public.email_request_keys (
  tenant_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.subjects(id),
  operation text NOT NULL CHECK (operation IN ('sendShareEmail','sendDocumentShareEmail','sendInvitationEmail')),
  key uuid NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^sha256:[a-f0-9]{64}$'),
  state text NOT NULL CHECK (state IN ('sending','done')),
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, actor_id, operation, key),
  CHECK ((state = 'done') = (result IS NOT NULL))
);

CREATE INDEX email_request_keys_expiry
  ON public.email_request_keys (created_at);
