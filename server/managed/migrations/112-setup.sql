-- rollback: add-only
-- DG-401 (setup wizard on an empty database, slice A): the one-time setup
-- token, the setup session it opens, and the deployment settings the wizard
-- stores. Additive: two new tables and one guard; every existing table,
-- row and checksum is unchanged, and older code never reads either table.
--
-- setup_state: one row (singleton). While setup is open (never completed,
-- no subject and no owner account exist) every server start issues a new
-- token: it stores only the token's SHA-256 (token_hash), clears any earlier
-- use and session, and prints the token once. Exchanging the token marks it
-- used (token_used_at) and stores the SHA-256 of a fresh setup session
-- secret with its expiry; the secret itself lives only in the person's
-- `__Host-atlas_setup` cookie. completed_at, once set, is permanent: the
-- row is then never changed again and never deleted.
--
-- deployment_settings: one row per stored setting the wizard wrote (a dotted
-- key such as `organization.name`). A secret's value is sealed under the
-- ATLAS_CURSOR_KEYS keyring (token-seal.mjs, createDeploymentSettingSeal;
-- sealed = true); the plain value of a secret is never stored. An
-- environment key always wins over a stored value (contract D, D5).
--
-- Rollback: add-only. To undo 112 as the migrator: DROP TABLE
-- public.deployment_settings, public.setup_state and DROP FUNCTION
-- public.guard_setup_state(), then delete the schema_migrations row of 112.
-- Stored settings are lost by that; a deployment configured by environment
-- keys only is unchanged.
CREATE TABLE public.setup_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  token_hash bytea CHECK (token_hash IS NULL OR octet_length(token_hash) = 32),
  token_issued_at timestamptz,
  token_used_at timestamptz,
  session_hash bytea CHECK (session_hash IS NULL OR octet_length(session_hash) = 32),
  session_expires_at timestamptz,
  completed_at timestamptz,
  CHECK ((token_hash IS NULL) = (token_issued_at IS NULL)),
  CHECK (token_used_at IS NULL OR (token_issued_at IS NOT NULL AND token_used_at >= token_issued_at)),
  CHECK ((session_hash IS NULL) = (session_expires_at IS NULL)),
  CHECK (session_hash IS NULL OR token_used_at IS NOT NULL)
);
-- Never deleted; a completed row never changes again.
CREATE FUNCTION public.guard_setup_state() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'setup state is permanent' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' AND OLD.completed_at IS NOT NULL THEN RAISE EXCEPTION 'setup is complete' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER setup_state_guard BEFORE UPDATE OR DELETE ON public.setup_state FOR EACH ROW EXECUTE FUNCTION public.guard_setup_state();
CREATE TABLE public.deployment_settings (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9-]{0,31}(\.[a-z][a-z0-9-]{0,31}){1,3}$'),
  value text NOT NULL CHECK (octet_length(value) <= 22000),
  sealed boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON public.setup_state FROM PUBLIC;
REVOKE ALL ON public.deployment_settings FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_setup_state() FROM PUBLIC;
