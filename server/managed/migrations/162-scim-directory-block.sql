-- rollback: add-only
-- DG-400 slice S2 (SCIM deactivation): the identity provider's directory
-- block. When the provider's SCIM client sets a person to active:false,
-- Atlas records one row here, in the same transaction that revokes the
-- person's sessions and API keys; active:true deletes the row. The block is
-- kept apart from an administrator's suspension (subjects.suspended_at): a
-- reactivation lifts only the directory's block, never the administrator's
-- (lead recommendation, owner 2026-12-02).
--
-- token_id names the provisioning token whose request set the block. Rows
-- are inserted and deleted, never updated. Like sessions and api_keys, the
-- table stays out of the content backup.
--
-- The database holds the guarantees whatever code path writes:
-- - a blocked person gets no new session and no new API key;
-- - a block commits only after every one of the person's sessions is
--   revoked, and inserting it revokes every active API key (reason
--   'suspension', as an administrator's suspension);
-- - inserting a block, a session or an API key for one person takes the
--   per-person advisory lock the API key guard takes (010), so they
--   serialize.
--
-- Rollback: additive. Older code never reads the table; its triggers keep
-- refusing sessions and keys for a blocked person, which older code reports
-- as a failed sign-in. Deploy the previous release and nothing else.
CREATE TABLE public.subject_directory_blocks (
  subject_id uuid PRIMARY KEY REFERENCES public.subjects(id),
  tenant_id uuid NOT NULL,
  token_id uuid NOT NULL REFERENCES public.provisioning_tokens(id),
  blocked_at timestamptz NOT NULL
);
-- A block names its person's tenant, is never rewritten, and serializes
-- with that person's new sessions and keys.
CREATE FUNCTION public.guard_subject_directory_block() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'directory block is never rewritten' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(742913010, hashtext(NEW.subject_id::text));
 IF NOT EXISTS(SELECT 1 FROM public.subjects s WHERE s.id=NEW.subject_id AND s.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'directory block tenant' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.provisioning_tokens t WHERE t.id=NEW.token_id AND t.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'directory block token tenant' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER subject_directory_block_guard BEFORE INSERT OR UPDATE ON public.subject_directory_blocks FOR EACH ROW EXECUTE FUNCTION public.guard_subject_directory_block();
-- The block ends every active key of the person in its transaction.
CREATE FUNCTION public.end_directory_blocked_api_keys() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 UPDATE public.api_keys SET revoked_at=GREATEST(NEW.blocked_at,created_at),revoke_reason='suspension',version=version+1 WHERE subject_id=NEW.subject_id AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>NEW.blocked_at);
 RETURN NULL; END $$;
CREATE TRIGGER subject_directory_block_keys AFTER INSERT ON public.subject_directory_blocks FOR EACH ROW EXECUTE FUNCTION public.end_directory_blocked_api_keys();
-- At commit no session of a blocked person is still unrevoked.
CREATE FUNCTION public.check_directory_block_sessions() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.subject_directory_blocks b WHERE b.subject_id=NEW.subject_id) AND EXISTS(SELECT 1 FROM public.sessions x WHERE x.subject_id=NEW.subject_id AND x.revoked_at IS NULL) THEN RAISE EXCEPTION 'directory block must revoke every session' USING ERRCODE='23514'; END IF;
 RETURN NULL; END $$;
CREATE CONSTRAINT TRIGGER subject_directory_block_sessions AFTER INSERT ON public.subject_directory_blocks DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_directory_block_sessions();
-- A blocked person gets no new session and no new key. Both take the
-- per-person lock first, so a concurrent block either commits before the
-- insert (refused) or waits for it (and then revokes it).
CREATE FUNCTION public.guard_directory_unblocked() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 PERFORM pg_advisory_xact_lock(742913010, hashtext(NEW.subject_id::text));
 IF EXISTS(SELECT 1 FROM public.subject_directory_blocks b WHERE b.subject_id=NEW.subject_id) THEN RAISE EXCEPTION 'subject blocked by the directory' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER session_directory_unblocked BEFORE INSERT ON public.sessions FOR EACH ROW EXECUTE FUNCTION public.guard_directory_unblocked();
CREATE TRIGGER api_key_directory_unblocked BEFORE INSERT ON public.api_keys FOR EACH ROW EXECUTE FUNCTION public.guard_directory_unblocked();
REVOKE ALL ON public.subject_directory_blocks FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_subject_directory_block(),public.end_directory_blocked_api_keys(),public.check_directory_block_sessions(),public.guard_directory_unblocked() FROM PUBLIC;
