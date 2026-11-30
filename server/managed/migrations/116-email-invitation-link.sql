-- rollback: add-only
-- DG-398 deliverable A (team sign-in by invitation): an email invitation
-- (schema 110) gets a secret link. The administrator's invitation answer or
-- email carries `<invitation id>.<token>`; Atlas keeps only the token's
-- SHA-256 hash here (64 lower-case hex characters) and compares it in
-- constant time when the invited person opens the link and chooses a
-- password (server/managed/identity-port/better-auth.mjs, the invitation
-- accept route). The token itself is never stored, logged or audited.
--
-- Additive: one nullable column, and the guard learns that the hash is set
-- at insert and never changes afterwards. Rows written before 116 (and rows
-- an older release inserts) have no hash: their link cannot be accepted, and
-- a Google sign-in with the invited address still admits the person as
-- before.
--
-- Rollback: deploy the previous release and nothing else. It never reads or
-- writes the column, its inserts leave it NULL (which the guard accepts), and
-- it keeps serving schema 116 because every migration past its own is
-- add-only (DG-457). No database step and no restore. Open invitations made
-- after 116 keep their hash; their links work again once 116's release is
-- back.
LOCK TABLE public.email_invitations IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.email_invitations
  ADD COLUMN token_hash text CHECK (token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$');
CREATE OR REPLACE FUNCTION public.guard_email_invitation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'email invitation history is permanent' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.cancelled_at IS NOT NULL OR NEW.consumed_at IS NOT NULL OR NEW.creation_xid<>pg_current_xact_id() OR NOT EXISTS(SELECT 1 FROM public.subjects b WHERE b.id=NEW.invited_by AND b.tenant_id=NEW.tenant_id AND b.suspended_at IS NULL) THEN RAISE EXCEPTION 'email invitation must start open, by an active person of the tenant' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF (NEW.id,NEW.tenant_id,NEW.email,NEW.invited_by,NEW.invited_at,NEW.creation_xid,NEW.token_hash) IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.email,OLD.invited_by,OLD.invited_at,OLD.creation_xid,OLD.token_hash)
   OR OLD.cancelled_at IS NOT NULL OR OLD.consumed_at IS NOT NULL
   OR (NEW.cancelled_at IS NULL) = (NEW.consumed_at IS NULL)
   OR NOT EXISTS(SELECT 1 FROM public.subjects s WHERE s.id=coalesce(NEW.cancelled_by,NEW.consumed_by) AND s.tenant_id=NEW.tenant_id) THEN
  RAISE EXCEPTION 'email invitation ends once' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.guard_email_invitation() FROM PUBLIC;
