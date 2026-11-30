-- rollback: add-only
-- DG-401 (setup wizard on an empty database, slice C): the first
-- administrator. Additive: six nullable columns on setup_state, two checks
-- that hold for every existing row (all new columns are NULL), and a
-- stricter guard_setup_state for the one change older code never makes
-- (setting completed_at); older code never reads the new columns. One
-- relaxation: 020's CHECK refusing a self-invitation is replaced by a
-- guard rule that allows exactly one, the tested first administrator's
-- (see "Self-invitation" below).
--
-- A passed test sign-in records who signed in (lead decision 2026-11-30):
-- the provider's issuer and subject (tested_issuer, tested_subject), for
-- Microsoft Entra also the tenant and object IDs (tested_tenant_id,
-- tested_object_id), and the name and email address the provider gave,
-- shown to the person and never used to match (tested_name,
-- tested_email). That identity belongs to the test whose keyed digest is
-- sign_in_tested: it is written and cleared with it, so it exists only
-- while a passed test does. Completing setup makes exactly this identity
-- the first administrator and clears these columns in the same update that
-- sets completed_at.
--
-- The runtime may now set completed_at (20-runtime-grants.sql), and the
-- guard accepts that only as the whole completion: the session, the
-- pending test, both tested digests and the tested identity cleared in the
-- same update, and an administrator already present (a subject with an
-- Atlas administrator grant, or the identity engine's owner user). So no
-- write can close setup and leave a deployment nobody can administer.
--
-- Rollback: add-only. To undo 117 as the migrator: ALTER TABLE
-- public.setup_state DROP each column added here (the two checks go with
-- them), then delete the schema_migrations row of 117. Only an open
-- setup's tested identity is lost; the wizard asks for a new test. The
-- guard's slice A body (112) is restored with CREATE OR REPLACE FUNCTION.
-- Slices B and C1 ship in one release, so the older code is slice A,
-- which never writes the tested columns; slice B's code alone, which can
-- clear sign_in_tested while a tested identity stands, would trip
-- setup_state_tested_identity_test on this schema.
--
-- Self-invitation (020 refused it with a CHECK): for Microsoft Entra the
-- first administrator also needs an active invitation, or a person outside
-- every eligibility group could not sign in (DG-130), and nobody else
-- exists to invite them. The CHECK is replaced by a rule in
-- guard_subject_invitation: a person may be their own inviter only while
-- setup is open and in progress (an unexpired session and a passed test)
-- and they are
-- that test's tested identity (tenant and object ID); every other
-- self-invitation is refused as before. Older code never self-invites, so
-- it is unaffected. To undo: restore 020's guard body with CREATE OR
-- REPLACE FUNCTION and add the CHECK back as NOT VALID (the setup's one
-- self-invitation stays as history).
ALTER TABLE public.setup_state
  ADD COLUMN tested_issuer text CHECK (tested_issuer IS NULL OR octet_length(tested_issuer) BETWEEN 1 AND 512),
  ADD COLUMN tested_subject text CHECK (tested_subject IS NULL OR octet_length(tested_subject) BETWEEN 1 AND 255),
  ADD COLUMN tested_tenant_id uuid,
  ADD COLUMN tested_object_id uuid,
  ADD COLUMN tested_name text CHECK (tested_name IS NULL OR octet_length(tested_name) <= 1024),
  ADD COLUMN tested_email text CHECK (tested_email IS NULL OR octet_length(tested_email) <= 1280),
  -- An identity is whole (issuer and subject; tenant and object IDs
  -- together) and exists only with a passed test.
  ADD CONSTRAINT setup_state_tested_identity CHECK (
    (tested_issuer IS NULL) = (tested_subject IS NULL)
    AND (tested_tenant_id IS NULL) = (tested_object_id IS NULL)
    AND (tested_tenant_id IS NULL OR tested_issuer IS NOT NULL)
    AND (tested_name IS NULL OR tested_issuer IS NOT NULL)
    AND (tested_email IS NULL OR tested_issuer IS NOT NULL)),
  ADD CONSTRAINT setup_state_tested_identity_test CHECK (tested_issuer IS NULL OR sign_in_tested IS NOT NULL);
CREATE OR REPLACE FUNCTION public.guard_setup_state() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'setup state is permanent' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' AND OLD.completed_at IS NOT NULL THEN RAISE EXCEPTION 'setup is complete' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' AND NEW.completed_at IS NOT NULL THEN
  IF NEW.session_hash IS NOT NULL OR NEW.probe_state_hash IS NOT NULL OR NEW.sign_in_tested IS NOT NULL
     OR NEW.mail_tested IS NOT NULL OR NEW.tested_issuer IS NOT NULL THEN
   RAISE EXCEPTION 'setup completes with its session and tests cleared' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.subjects WHERE atlas_administrator AND suspended_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM auth."user" WHERE "atlasOwner") THEN
   RAISE EXCEPTION 'setup completes only with an administrator' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW; END $$;
DO $$ DECLARE self_check text; BEGIN
 SELECT conname INTO STRICT self_check FROM pg_catalog.pg_constraint
  WHERE conrelid='public.subject_invitations'::regclass AND contype='c'
    AND pg_catalog.pg_get_constraintdef(oid)='CHECK ((invited_by <> subject_id))';
 EXECUTE format('ALTER TABLE public.subject_invitations DROP CONSTRAINT %I', self_check);
END $$;
CREATE OR REPLACE FUNCTION public.guard_subject_invitation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'invitation history is permanent' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.cancelled_at IS NOT NULL OR NEW.creation_xid<>pg_current_xact_id() OR NOT EXISTS(SELECT 1 FROM public.subjects s JOIN public.subjects b ON b.tenant_id=s.tenant_id WHERE s.id=NEW.subject_id AND b.id=NEW.invited_by AND s.suspended_at IS NULL) THEN RAISE EXCEPTION 'invitation must start active for an active person of the tenant' USING ERRCODE='23514'; END IF;
  -- Nobody invites themselves, except setup's tested first administrator.
  IF NEW.invited_by=NEW.subject_id AND NOT EXISTS(SELECT 1 FROM public.setup_state st JOIN public.subjects s ON s.tenant_id=st.tested_tenant_id AND s.object_id=st.tested_object_id WHERE s.id=NEW.subject_id AND st.completed_at IS NULL AND st.session_hash IS NOT NULL AND st.session_expires_at > now() AND st.sign_in_tested IS NOT NULL) THEN RAISE EXCEPTION 'nobody invites themselves' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF (NEW.id,NEW.subject_id,NEW.invited_by,NEW.invited_at,NEW.creation_xid) IS DISTINCT FROM (OLD.id,OLD.subject_id,OLD.invited_by,OLD.invited_at,OLD.creation_xid) OR OLD.cancelled_at IS NOT NULL OR NEW.cancelled_at IS NULL OR NOT EXISTS(SELECT 1 FROM public.subjects s JOIN public.subjects b ON b.tenant_id=s.tenant_id WHERE s.id=NEW.subject_id AND b.id=NEW.cancelled_by) THEN
  RAISE EXCEPTION 'invitation can only be cancelled once' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
