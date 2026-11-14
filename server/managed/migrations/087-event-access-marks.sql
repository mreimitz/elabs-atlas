-- DG-339 "Event time" (owner decision 2026-11-12): a reader is shown only
-- the events written after their access to the document began.
--
-- An event's effective time is its outbox sequence: the event clock is
-- locked from its update to the commit of the events it numbered, so
-- sequences are commit order (server/managed/postgres.mjs). An access mark
-- records that access may have widened, at the clock value its own
-- transaction held: every event at or below `clock_sequence` committed
-- before the change, every later one after it. The change stream's filter
-- (server/managed/event-services.mjs, listVisible) withholds from a reader
-- every event at or below the newest mark that concerns that reader: a
-- tenant-wide mark (`subject_id` NULL) concerns everyone, a person's mark
-- that person only. It needs no history of who could read what: an event
-- older than a change that may have let the reader in is withheld, whether
-- or not that change did.
--
-- What writes a mark (fail closed: wider than needed, never narrower):
-- * every policy epoch advance (folder grants and access modes, document
--   moves, owner changes, deletion and restore, single-asset shares,
--   Public, projects, administration, sign-in): tenant-wide, by the
--   trigger below, so no code path can advance the epoch without one;
-- * a new publication (a folder reader reads a head only once it is
--   published): tenant-wide, by the transaction runner at the outbox step,
--   before the transaction's own events are numbered (publications.insert
--   asks for it);
-- * a session or personal API key whose directory group evidence changed
--   (group grants are resolved from it, outside the policy epoch), and a
--   new session: that person's mark.
--
-- Existing events: one tenant-wide mark at the clock's current value, so
-- every event written before this migration is withheld from every reader
-- (fail closed). Nothing presents them in production: the change stream is
-- off there, and a resume ID lives at most 15 minutes.
CREATE TABLE public.access_marks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clock_sequence bigint NOT NULL CONSTRAINT access_marks_clock CHECK (clock_sequence >= 0),
  subject_id uuid,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX access_marks_tenant_clock ON public.access_marks(clock_sequence) WHERE subject_id IS NULL;
CREATE INDEX access_marks_subject_clock ON public.access_marks(subject_id,clock_sequence) WHERE subject_id IS NOT NULL;
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.access_marks FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.access_marks FROM PUBLIC;

-- Each trigger records the clock value with the clock row locked by its
-- transaction until it commits: no other event can then commit with a
-- sequence at or below the recorded value, and this transaction's own
-- events (numbered later, at the outbox step) come after it. The functions
-- run with the caller's rights and are trigger functions only: the runtime
-- needs no EXECUTE on them (the same body is repeated rather than called,
-- since a nested call would need EXECUTE).
CREATE FUNCTION public.mark_policy_epoch() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
  WITH c AS (UPDATE public.event_clock SET sequence=sequence WHERE singleton=true RETURNING sequence) INSERT INTO public.access_marks(clock_sequence) SELECT c.sequence FROM c;
  IF NOT FOUND THEN RAISE EXCEPTION 'event clock missing' USING ERRCODE='23514'; END IF;
  RETURN NULL; END $$;
CREATE TRIGGER access_mark_epoch AFTER UPDATE OF epoch ON public.policy_state FOR EACH ROW WHEN (NEW.epoch IS DISTINCT FROM OLD.epoch) EXECUTE FUNCTION public.mark_policy_epoch();

CREATE FUNCTION public.mark_subject_evidence() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
  WITH c AS (UPDATE public.event_clock SET sequence=sequence WHERE singleton=true RETURNING sequence) INSERT INTO public.access_marks(clock_sequence,subject_id) SELECT c.sequence,NEW.subject_id FROM c;
  IF NOT FOUND THEN RAISE EXCEPTION 'event clock missing' USING ERRCODE='23514'; END IF;
  RETURN NULL; END $$;
CREATE TRIGGER access_mark_session AFTER INSERT ON public.sessions FOR EACH ROW EXECUTE FUNCTION public.mark_subject_evidence();
CREATE TRIGGER access_mark_session_groups AFTER UPDATE OF eligibility_group_ids ON public.sessions FOR EACH ROW WHEN (NEW.eligibility_group_ids IS DISTINCT FROM OLD.eligibility_group_ids) EXECUTE FUNCTION public.mark_subject_evidence();
CREATE TRIGGER access_mark_api_key_groups AFTER UPDATE OF eligibility_group_ids ON public.api_keys FOR EACH ROW WHEN (NEW.eligibility_group_ids IS DISTINCT FROM OLD.eligibility_group_ids) EXECUTE FUNCTION public.mark_subject_evidence();
REVOKE ALL ON FUNCTION public.mark_policy_epoch(),public.mark_subject_evidence() FROM PUBLIC;

INSERT INTO public.access_marks(clock_sequence) SELECT sequence FROM public.event_clock WHERE singleton=true;
