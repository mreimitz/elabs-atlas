-- Administrator invitations (DG-130, owner decisions 2026-10-11). Additive:
-- one new history table, its guards and indexes. Checksums 001-019 and every
-- existing table are unchanged.
LOCK TABLE public.subjects IN SHARE ROW EXCLUSIVE MODE;
-- An active invitation is eligibility evidence next to the configured
-- eligibility groups: an enabled member of the tenant who holds one may sign
-- in although no eligibility group lists them. Rows are history: at most one
-- active invitation per person, cancelled at most once, never deleted.
CREATE TABLE public.subject_invitations (
  id uuid PRIMARY KEY,
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  invited_by uuid NOT NULL REFERENCES public.subjects(id),
  invited_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  cancelled_by uuid REFERENCES public.subjects(id),
  cancelled_at timestamptz,
  creation_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL)),
  CHECK (cancelled_at IS NULL OR cancelled_at >= invited_at),
  -- Nobody invites themselves.
  CHECK (invited_by <> subject_id)
);
CREATE UNIQUE INDEX subject_invitations_active ON public.subject_invitations(subject_id) WHERE cancelled_at IS NULL;
CREATE INDEX subject_invitations_history ON public.subject_invitations(subject_id,invited_at,id);
-- Insert active, in this transaction, for an unsuspended person of the
-- inviter's tenant; afterwards only the one cancellation.
CREATE FUNCTION public.guard_subject_invitation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'invitation history is permanent' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.cancelled_at IS NOT NULL OR NEW.creation_xid<>pg_current_xact_id() OR NOT EXISTS(SELECT 1 FROM public.subjects s JOIN public.subjects b ON b.tenant_id=s.tenant_id WHERE s.id=NEW.subject_id AND b.id=NEW.invited_by AND s.suspended_at IS NULL) THEN RAISE EXCEPTION 'invitation must start active for an active person of the tenant' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF (NEW.id,NEW.subject_id,NEW.invited_by,NEW.invited_at,NEW.creation_xid) IS DISTINCT FROM (OLD.id,OLD.subject_id,OLD.invited_by,OLD.invited_at,OLD.creation_xid) OR OLD.cancelled_at IS NOT NULL OR NEW.cancelled_at IS NULL OR NOT EXISTS(SELECT 1 FROM public.subjects s JOIN public.subjects b ON b.tenant_id=s.tenant_id WHERE s.id=NEW.subject_id AND b.id=NEW.cancelled_by) THEN
  RAISE EXCEPTION 'invitation can only be cancelled once' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
CREATE TRIGGER subject_invitation_guard BEFORE INSERT OR UPDATE OR DELETE ON public.subject_invitations FOR EACH ROW EXECUTE FUNCTION public.guard_subject_invitation();
-- Same commit rule as an administrator grant (schema 9): an invitation or
-- cancellation commits only with the person's administration version
-- advanced in this transaction and an audit row for that version.
CREATE CONSTRAINT TRIGGER subject_invitation_change AFTER INSERT OR UPDATE ON public.subject_invitations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_subject_administration();
REVOKE ALL ON public.subject_invitations FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_subject_invitation() FROM PUBLIC;
