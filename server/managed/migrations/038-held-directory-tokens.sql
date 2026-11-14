-- Durable custody of each signed-in person's delegated Microsoft Graph
-- refresh token (owner decision 2026-10-21, "keep directory link"), so a
-- release, a restart or another replica no longer loses the directory access
-- a sign-in gave. Additive: checksums 001-037 and every existing row are
-- unchanged.
--
-- One row per person (tenant and Entra object ID). `sealed` is the refresh
-- token as the server encrypted it (server/managed/token-seal.mjs: AES-256-GCM
-- under a key derived from ATLAS_CURSOR_KEYS, bound to this tenant and object
-- ID); the database never holds the token in plain text, and no access token
-- is stored. `hold_until` is the end of the absolute session of the sign-in
-- that stored the row; a row past it is never used and is deleted when read
-- or by a later sign-in's sweep. Rows are not permanent: sign-out, a sign-in
-- that fails after the token exchange and Entra's refusal of the token delete
-- them, and the triggers below delete them when a suspension, a recorded loss
-- of eligibility or a forced sign-out is recorded, whichever code path
-- records it. A suspended person's row can never be written.
CREATE TABLE public.held_directory_tokens (
  tenant_id uuid NOT NULL,
  object_id uuid NOT NULL,
  sealed text NOT NULL CHECK (length(sealed) BETWEEN 64 AND 22000 AND sealed ~ '^[A-Za-z0-9_-]+$'),
  hold_until timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, object_id),
  -- One absolute session is at most 7 days (identity-config.mjs); a day of
  -- margin covers clock differences between the servers and the database.
  CHECK (hold_until <= updated_at + interval '8 days')
);
CREATE INDEX held_directory_tokens_expiry ON public.held_directory_tokens(tenant_id, hold_until);
-- The person of a row never changes, and no row is written for a suspended
-- person. The subject row is locked FOR SHARE first, so a write and a
-- concurrent suspension serialize: either the suspension's trigger deletes
-- the committed row, or the write sees the suspension and is refused.
CREATE FUNCTION public.guard_held_directory_token() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE suspended timestamptz; BEGIN
 IF TG_OP='UPDATE' AND (NEW.tenant_id,NEW.object_id) IS DISTINCT FROM (OLD.tenant_id,OLD.object_id) THEN RAISE EXCEPTION 'held directory token person is fixed' USING ERRCODE='23514'; END IF;
 SELECT s.suspended_at INTO suspended FROM public.subjects s WHERE s.tenant_id=NEW.tenant_id AND s.object_id=NEW.object_id FOR SHARE;
 IF suspended IS NOT NULL THEN RAISE EXCEPTION 'held directory token subject suspended' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER held_directory_token_guard BEFORE INSERT OR UPDATE ON public.held_directory_tokens FOR EACH ROW EXECUTE FUNCTION public.guard_held_directory_token();
-- A suspension or a recorded loss of eligibility (administration, session
-- authentication, sign-in) deletes the person's row in the same transaction.
CREATE FUNCTION public.end_subject_directory_tokens() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF (OLD.suspended_at IS NULL AND NEW.suspended_at IS NOT NULL) OR (NEW.eligibility_revoked_at IS NOT NULL AND NEW.eligibility_revoked_at IS DISTINCT FROM OLD.eligibility_revoked_at) THEN
  DELETE FROM public.held_directory_tokens WHERE tenant_id=NEW.tenant_id AND object_id=NEW.object_id;
 END IF;
 RETURN NULL; END $$;
CREATE TRIGGER subject_directory_tokens AFTER UPDATE OF suspended_at,eligibility_revoked_at ON public.subjects FOR EACH ROW EXECUTE FUNCTION public.end_subject_directory_tokens();
-- A forced sign-out (recorded only as its audit row, admin.user.sign-out on
-- the person) deletes the person's row in the same transaction.
CREATE FUNCTION public.end_signed_out_directory_tokens() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 DELETE FROM public.held_directory_tokens h USING public.subjects s WHERE s.id=NEW.resource_id AND h.tenant_id=s.tenant_id AND h.object_id=s.object_id;
 RETURN NULL; END $$;
CREATE TRIGGER audit_sign_out_directory_tokens AFTER INSERT ON public.audit FOR EACH ROW WHEN (NEW.action='admin.user.sign-out') EXECUTE FUNCTION public.end_signed_out_directory_tokens();
REVOKE ALL ON public.held_directory_tokens FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_held_directory_token(),public.end_subject_directory_tokens(),public.end_signed_out_directory_tokens() FROM PUBLIC;
