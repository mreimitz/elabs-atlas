-- Personal API keys (owner decisions 2026-10-04; DG-82). Additive: one new
-- table with its guards, triggers that end a person's keys together with
-- their access (suspension, loss of eligibility, forced sign-out), move
-- previews that may name an API key instead of a session as the credential
-- that made them, and a nullable audit column naming the key behind an
-- audited action. Checksums 001-009 and every existing row are unchanged.
LOCK TABLE public.subjects, public.move_previews, public.audit IN SHARE ROW EXCLUSIVE MODE;
-- One row per key, kept after revocation and never deleted. Only an
-- HMAC-SHA-256 of the secret under the server pepper is stored, never the
-- secret. created_at, expires_at and last_used_at come from the server clock
-- of the request; a key expires exactly 7, 30, 90, 180 or 365 days after its
-- creation, or never. eligibility_* is the evidence of the last SUCCESSFUL
-- directory eligibility check for the key's person, seeded from the creating
-- session and advanced only by later successful checks (as for sessions, 007).
CREATE TABLE public.api_keys (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  name text NOT NULL CONSTRAINT api_keys_name CHECK (length(name) BETWEEN 1 AND 64 AND octet_length(name) <= 256 AND name !~ '[[:cntrl:]]' AND name ~ '[^[:space:]]'),
  prefix text NOT NULL CONSTRAINT api_keys_prefix CHECK (prefix ~ '^atlas_[A-Za-z0-9_-]{6}$'),
  secret_hash text NOT NULL UNIQUE CONSTRAINT api_keys_secret_hash CHECK (secret_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL,
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES public.subjects(id),
  revoke_reason text CONSTRAINT api_keys_revoke_reason CHECK (revoke_reason IN ('owner','suspension','sign-out','eligibility-lost')),
  version bigint NOT NULL DEFAULT 1 CONSTRAINT api_keys_version CHECK (version > 0),
  eligibility_checked_at timestamptz NOT NULL,
  eligibility_identity_version text NOT NULL CONSTRAINT api_keys_identity_version CHECK (length(eligibility_identity_version) BETWEEN 1 AND 128),
  eligibility_group_ids jsonb NOT NULL CONSTRAINT api_keys_group_ids CHECK (jsonb_typeof(eligibility_group_ids) = 'array'),
  CONSTRAINT api_keys_validity CHECK (expires_at IS NULL OR extract(epoch FROM expires_at - created_at) IN (604800, 2592000, 7776000, 15552000, 31536000)),
  CONSTRAINT api_keys_revocation CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL)),
  -- Only the key's own person revokes a single key; administration and loss
  -- of eligibility revoke every key of a person and name no one here.
  CONSTRAINT api_keys_revoked_by CHECK ((revoked_by IS NOT NULL) = (revoke_reason IS NOT DISTINCT FROM 'owner')),
  CONSTRAINT api_keys_revoked_by_owner CHECK (revoked_by IS NULL OR revoked_by = subject_id),
  CONSTRAINT api_keys_revoked_after_creation CHECK (revoked_at IS NULL OR revoked_at >= created_at),
  CONSTRAINT api_keys_used_after_creation CHECK (last_used_at IS NULL OR last_used_at >= created_at)
);
CREATE INDEX api_keys_subject_live ON public.api_keys(subject_id, created_at, id) WHERE revoked_at IS NULL;
-- A new key starts unrevoked and unused for an active person whose evidence
-- postdates any recorded loss of eligibility, and a person holds at most five
-- active (unrevoked, unexpired) keys. Insertions for one person are
-- serialized by the same transaction-scoped advisory lock the services take
-- before counting. Afterwards the identity, secret hash and expiry never
-- change, last use and evidence only advance, and a revocation is final and
-- advances the version by one. Rows are never deleted.
CREATE FUNCTION public.guard_api_key() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'api key history is permanent' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  PERFORM pg_advisory_xact_lock(742913010, hashtext(NEW.subject_id::text));
  IF NEW.revoked_at IS NOT NULL OR NEW.revoked_by IS NOT NULL OR NEW.version<>1 OR NEW.last_used_at IS NOT NULL OR NEW.eligibility_checked_at>NEW.created_at THEN RAISE EXCEPTION 'new api key state' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.subjects s WHERE s.id=NEW.subject_id AND s.tenant_id=NEW.tenant_id AND s.suspended_at IS NULL AND (s.eligibility_revoked_at IS NULL OR s.eligibility_revoked_at<NEW.eligibility_checked_at)) THEN RAISE EXCEPTION 'api key subject not active' USING ERRCODE='23514'; END IF;
  IF (SELECT count(*) FROM public.api_keys k WHERE k.subject_id=NEW.subject_id AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at>NEW.created_at))>=5 THEN RAISE EXCEPTION 'api key limit' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF OLD.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'revoked api key is final' USING ERRCODE='23514'; END IF;
 IF (NEW.id,NEW.tenant_id,NEW.subject_id,NEW.name,NEW.prefix,NEW.secret_hash,NEW.created_at,NEW.expires_at) IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.subject_id,OLD.name,OLD.prefix,OLD.secret_hash,OLD.created_at,OLD.expires_at) THEN RAISE EXCEPTION 'api key identity immutable' USING ERRCODE='23514'; END IF;
 IF NEW.version<>OLD.version+(CASE WHEN NEW.revoked_at IS NULL THEN 0 ELSE 1 END) THEN RAISE EXCEPTION 'only revocation advances the api key version' USING ERRCODE='23514'; END IF;
 IF NEW.last_used_at IS DISTINCT FROM OLD.last_used_at AND (NEW.last_used_at IS NULL OR NEW.last_used_at<OLD.last_used_at) THEN RAISE EXCEPTION 'last use only advances' USING ERRCODE='23514'; END IF;
 IF NEW.eligibility_checked_at<OLD.eligibility_checked_at THEN RAISE EXCEPTION 'eligibility evidence only advances' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER api_key_guard BEFORE INSERT OR UPDATE OR DELETE ON public.api_keys FOR EACH ROW EXECUTE FUNCTION public.guard_api_key();
-- A suspension or a recorded positive loss of eligibility ends every active
-- key of the person in the same transaction, whichever code path records it
-- (administration, session authentication, sign-in or key authentication).
-- Administration revokes the keys itself first through the registered
-- credential hook, so this normally finds none; it guarantees that no active
-- key survives the person's access even without the hook.
CREATE FUNCTION public.end_subject_api_keys() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE ended timestamptz; why text; BEGIN
 IF OLD.suspended_at IS NULL AND NEW.suspended_at IS NOT NULL THEN ended:=NEW.suspended_at; why:='suspension';
 ELSIF NEW.eligibility_revoked_at IS NOT NULL AND NEW.eligibility_revoked_at IS DISTINCT FROM OLD.eligibility_revoked_at THEN ended:=NEW.eligibility_revoked_at; why:='eligibility-lost';
 ELSE RETURN NULL; END IF;
 UPDATE public.api_keys SET revoked_at=GREATEST(ended,created_at),revoke_reason=why,version=version+1 WHERE subject_id=NEW.id AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>ended);
 RETURN NULL; END $$;
CREATE TRIGGER subject_api_keys AFTER UPDATE OF suspended_at,eligibility_revoked_at ON public.subjects FOR EACH ROW EXECUTE FUNCTION public.end_subject_api_keys();
-- A move preview binds the credential that made it: a session as before or,
-- for a request authenticated with an API key, that key. Either must belong
-- to the preview's actor (stricter than the foreign key it replaces).
-- Sessions and keys are never deleted.
ALTER TABLE public.move_previews DROP CONSTRAINT move_previews_session_id_fkey;
CREATE FUNCTION public.guard_move_preview_credential() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.sessions s WHERE s.id=NEW.session_id AND s.subject_id=NEW.actor_id) AND NOT EXISTS(SELECT 1 FROM public.api_keys k WHERE k.id=NEW.session_id AND k.subject_id=NEW.actor_id) THEN RAISE EXCEPTION 'move preview credential' USING ERRCODE='23503'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER move_preview_credential BEFORE INSERT OR UPDATE OF session_id,actor_id ON public.move_previews FOR EACH ROW EXECUTE FUNCTION public.guard_move_preview_credential();
-- Audit attribution. An audit row written by an actor who authenticated with
-- an API key names that key in api_key_id. The key recheck that opens every
-- write transaction of such an actor binds the key to that transaction only
-- (the transaction-local setting atlas.api_key_id); the database copies it
-- into each audit row of the transaction and refuses a row for anyone but
-- the key's person. The application never writes the column. NULL means a
-- browser session, the operator or the system acted; rows from before
-- schema 10 are NULL, as no key existed then.
ALTER TABLE public.audit ADD COLUMN api_key_id uuid REFERENCES public.api_keys(id);
CREATE INDEX audit_api_key ON public.audit(api_key_id,created_at) WHERE api_key_id IS NOT NULL;
CREATE FUNCTION public.attribute_audit_api_key() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE bound text:=current_setting('atlas.api_key_id',true); BEGIN
 IF NEW.api_key_id IS NOT NULL THEN RAISE EXCEPTION 'audit api key is recorded by the database' USING ERRCODE='23514'; END IF;
 IF bound IS NULL OR bound='' THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.api_keys k WHERE k.id=bound::uuid AND k.subject_id=NEW.actor_id) THEN RAISE EXCEPTION 'audit api key actor' USING ERRCODE='23514'; END IF;
 NEW.api_key_id:=bound::uuid;
 RETURN NEW; END $$;
CREATE TRIGGER audit_api_key BEFORE INSERT ON public.audit FOR EACH ROW EXECUTE FUNCTION public.attribute_audit_api_key();
-- A forced sign-out (recorded only as its audit row, admin.user.sign-out on
-- the person) ends every active key of the person in the same transaction,
-- as a suspension does. Administration revokes the keys itself first through
-- the registered credential hook and reports how many; this guarantees the
-- revocation even without the hook (the reported number is then 0).
CREATE FUNCTION public.end_signed_out_api_keys() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 UPDATE public.api_keys SET revoked_at=GREATEST(NEW.created_at,created_at),revoke_reason='sign-out',version=version+1 WHERE subject_id=NEW.resource_id AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>NEW.created_at);
 RETURN NULL; END $$;
CREATE TRIGGER audit_sign_out_api_keys AFTER INSERT ON public.audit FOR EACH ROW WHEN (NEW.action='admin.user.sign-out') EXECUTE FUNCTION public.end_signed_out_api_keys();
REVOKE ALL ON public.api_keys FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_api_key(),public.end_subject_api_keys(),public.guard_move_preview_credential(),public.attribute_audit_api_key(),public.end_signed_out_api_keys() FROM PUBLIC;
