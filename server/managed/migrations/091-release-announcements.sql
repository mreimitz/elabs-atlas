-- DG-339 "Withheld types" (owner decision 2026-11-12): a new release tells
-- every signed-in page once, with a payload-free `release.available` change
-- notice (no resource; the "signed-in" rule of
-- server/managed/event-services.mjs, docs/managed-policy.md "Per-reader event
-- filter"). The outbox type check already allows the type (migration 001).
--
-- release_announcements records each release version that was announced.
-- A server start of a named release (server/managed/release-announcement.mjs)
-- inserts its version with ON CONFLICT DO NOTHING and writes the notice only
-- when its own insert added the row, in the same transaction: a concurrent
-- replica's insert of the same version waits for the first to commit and
-- then adds nothing, and a restart of the same version adds nothing, so each
-- version is announced exactly once. A version announced before (a rollback
-- to it) is not announced again. Append-only: a version is never changed or
-- removed. Creates one table; changes no existing row.
CREATE TABLE public.release_announcements (
  version text PRIMARY KEY CONSTRAINT release_announcements_version CHECK (version ~ '^[a-zA-Z0-9._+-]{1,128}$'),
  announced_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.release_announcements FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.release_announcements FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.release_announcements FROM PUBLIC;
