-- Administration (owner decisions 2026-10-04; DG-72, DG-73). Additive: new
-- subject columns default to "active, not an Atlas administrator, version 1,
-- no recorded sign-in", one new history table, guards and indexes. Checksums
-- 001-008 and every permanent table are unchanged.
LOCK TABLE public.subjects, public.sessions IN SHARE ROW EXCLUSIVE MODE;
-- The administration aggregate of a person: suspension and the Atlas
-- administrator grant. admin_version is its ETag version; admin_changed_xid
-- records the transaction that last advanced it, so grant history and audit
-- can prove they belong to that change. atlas_administrator mirrors "has an
-- active row in administrator_grants" for the session/identity reads.
ALTER TABLE public.subjects
  ADD COLUMN admin_version bigint NOT NULL DEFAULT 1 CHECK (admin_version > 0),
  ADD COLUMN admin_changed_xid xid8,
  ADD COLUMN atlas_administrator boolean NOT NULL DEFAULT false,
  ADD COLUMN suspended_at timestamptz,
  ADD COLUMN suspended_by uuid REFERENCES public.subjects(id),
  ADD COLUMN suspension_reason text,
  ADD COLUMN last_sign_in_at timestamptz,
  ADD CONSTRAINT subjects_suspension_complete CHECK ((suspended_at IS NULL) = (suspended_by IS NULL) AND (suspended_at IS NULL) = (suspension_reason IS NULL)),
  ADD CONSTRAINT subjects_suspension_reason CHECK (suspension_reason IS NULL OR (length(suspension_reason) BETWEEN 1 AND 500 AND octet_length(suspension_reason) <= 2000 AND suspension_reason !~ '[[:cntrl:]]' AND suspension_reason ~ '[^[:space:]]')),
  ADD CONSTRAINT subjects_no_self_suspension CHECK (suspended_by IS DISTINCT FROM id);
-- History of Atlas administrator grants: one active grant per subject, rows
-- are never deleted and a grant is revoked at most once.
CREATE TABLE public.administrator_grants (
  id uuid PRIMARY KEY,
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  granted_by uuid NOT NULL REFERENCES public.subjects(id),
  granted_via text NOT NULL CHECK (granted_via IN ('administrator','operator')),
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_by uuid REFERENCES public.subjects(id),
  revoked_via text CHECK (revoked_via IS NULL OR revoked_via IN ('administrator','operator')),
  revoked_at timestamptz,
  creation_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_at IS NULL) = (revoked_via IS NULL)),
  CHECK (revoked_at IS NULL OR revoked_at >= granted_at),
  -- Administrators grant colleagues; only an operator may record a self-grant.
  CHECK (granted_via = 'operator' OR granted_by <> subject_id)
);
CREATE UNIQUE INDEX administrator_grants_active ON public.administrator_grants(subject_id) WHERE revoked_at IS NULL;
CREATE INDEX administrator_grants_history ON public.administrator_grants(subject_id,granted_at,id);
-- A new subject starts active, unprivileged and unsigned; afterwards every
-- suspension or grant change advances admin_version by exactly one, and
-- last_sign_in_at only moves forward.
CREATE FUNCTION public.guard_subject_administration() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.admin_version<>1 OR NEW.admin_changed_xid IS NOT NULL OR NEW.atlas_administrator OR NEW.suspended_at IS NOT NULL OR NEW.last_sign_in_at IS NOT NULL THEN RAISE EXCEPTION 'new subject administration state' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.admin_version IS DISTINCT FROM OLD.admin_version THEN
  IF NEW.admin_version<>OLD.admin_version+1 THEN RAISE EXCEPTION 'administration version must advance by one' USING ERRCODE='23514'; END IF;
  NEW.admin_changed_xid:=pg_current_xact_id();
 ELSIF (NEW.atlas_administrator,NEW.suspended_at,NEW.suspended_by,NEW.suspension_reason) IS DISTINCT FROM (OLD.atlas_administrator,OLD.suspended_at,OLD.suspended_by,OLD.suspension_reason) THEN
  RAISE EXCEPTION 'administration change must advance the version' USING ERRCODE='23514';
 ELSE
  NEW.admin_changed_xid:=OLD.admin_changed_xid;
 END IF;
 IF NEW.last_sign_in_at IS DISTINCT FROM OLD.last_sign_in_at AND (NEW.last_sign_in_at IS NULL OR NEW.last_sign_in_at<OLD.last_sign_in_at) THEN RAISE EXCEPTION 'last sign-in only advances' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER subject_administration BEFORE INSERT OR UPDATE ON public.subjects FOR EACH ROW EXECUTE FUNCTION public.guard_subject_administration();
-- At commit an administration change has advanced the version in this
-- transaction, the grant mirror matches the grant history, and an audit row
-- for the resulting version was written in the same transaction.
CREATE FUNCTION public.check_subject_administration() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE subject uuid; BEGIN
 IF TG_TABLE_NAME='subjects' THEN subject:=NEW.id; ELSE subject:=NEW.subject_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.subjects s WHERE s.id=subject AND s.admin_changed_xid=pg_current_xact_id()
   AND s.atlas_administrator=EXISTS(SELECT 1 FROM public.administrator_grants g WHERE g.subject_id=s.id AND g.revoked_at IS NULL)
   AND EXISTS(SELECT 1 FROM public.audit a WHERE a.resource_id=s.id AND a.resource_version=s.admin_version AND a.creation_xid=pg_current_xact_id()))
 THEN RAISE EXCEPTION 'administration change needs version, grant history and audit in one transaction' USING ERRCODE='23514'; END IF;
 RETURN NULL; END $$;
CREATE CONSTRAINT TRIGGER subject_administration_change AFTER UPDATE ON public.subjects DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.admin_version IS DISTINCT FROM OLD.admin_version) EXECUTE FUNCTION public.check_subject_administration();
CREATE CONSTRAINT TRIGGER administrator_grant_change AFTER INSERT OR UPDATE ON public.administrator_grants DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_subject_administration();
-- Grants are history: insert unrevoked for an unsuspended subject, revoke
-- once, never rewrite or delete.
CREATE FUNCTION public.guard_administrator_grant() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'administrator grant history is permanent' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.revoked_at IS NOT NULL OR NEW.creation_xid<>pg_current_xact_id() OR EXISTS(SELECT 1 FROM public.subjects WHERE id=NEW.subject_id AND suspended_at IS NOT NULL) THEN RAISE EXCEPTION 'administrator grant must start active for an active subject' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF (NEW.id,NEW.subject_id,NEW.granted_by,NEW.granted_via,NEW.granted_at,NEW.creation_xid) IS DISTINCT FROM (OLD.id,OLD.subject_id,OLD.granted_by,OLD.granted_via,OLD.granted_at,OLD.creation_xid) OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL THEN
  RAISE EXCEPTION 'administrator grant can only be revoked once' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
CREATE TRIGGER administrator_grant_guard BEFORE INSERT OR UPDATE OR DELETE ON public.administrator_grants FOR EACH ROW EXECUTE FUNCTION public.guard_administrator_grant();
-- A suspended person cannot get a session, and a suspension commits only
-- after every one of that person's sessions is revoked.
CREATE FUNCTION public.guard_session_subject() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.subjects WHERE id=NEW.subject_id AND suspended_at IS NOT NULL) THEN RAISE EXCEPTION 'subject suspended' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER session_subject_active BEFORE INSERT ON public.sessions FOR EACH ROW EXECUTE FUNCTION public.guard_session_subject();
CREATE FUNCTION public.check_subject_suspension() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.subjects s WHERE s.id=NEW.id AND s.suspended_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.sessions x WHERE x.subject_id=s.id AND x.revoked_at IS NULL)) THEN RAISE EXCEPTION 'suspension must revoke every session' USING ERRCODE='23514'; END IF;
 RETURN NULL; END $$;
CREATE CONSTRAINT TRIGGER subject_suspension_sessions AFTER UPDATE ON public.subjects DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.suspended_at IS NOT NULL AND OLD.suspended_at IS NULL) EXECUTE FUNCTION public.check_subject_suspension();
-- Every new session is a successful sign-in (identity creates sessions only
-- there); its creation time becomes the subject's last sign-in.
CREATE FUNCTION public.record_subject_sign_in() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 UPDATE public.subjects SET last_sign_in_at=NEW.created_at WHERE id=NEW.subject_id AND (last_sign_in_at IS NULL OR last_sign_in_at<NEW.created_at);
 RETURN NULL; END $$;
CREATE TRIGGER session_sign_in AFTER INSERT ON public.sessions FOR EACH ROW EXECUTE FUNCTION public.record_subject_sign_in();
-- Administration reads: tenant user pages, last successful eligibility
-- evidence per person.
CREATE INDEX subjects_tenant_scan ON public.subjects(tenant_id,id);
CREATE INDEX sessions_subject_evidence ON public.sessions(subject_id,eligibility_checked_at);
REVOKE ALL ON public.administrator_grants FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_subject_administration(),public.check_subject_administration(),public.guard_administrator_grant(),public.guard_session_subject(),public.check_subject_suspension(),public.record_subject_sign_in() FROM PUBLIC;
