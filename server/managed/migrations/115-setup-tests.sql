-- rollback: add-only
-- DG-401 (setup wizard on an empty database, slice B): the test sign-in and
-- the test message. Additive: seven nullable columns on setup_state and two
-- checks that hold for every existing row (all new columns are NULL); older
-- code never reads them.
--
-- A test sign-in (POST /api/setup/sign-in/test) holds one pending attempt:
-- the SHA-256 of its OAuth state (probe_state_hash) and of the binding
-- cookie the browser carries back (probe_binding_hash), the attempt itself
-- sealed under ATLAS_CURSOR_KEYS (probe_draft: the connection values, nonce
-- and PKCE verifier; createDeploymentSettingSeal, key
-- `setup.sign-in-probe`), and its expiry. The provider's callback spends it
-- once. sign_in_result is the last outcome the wizard shows (a JSON
-- ProbeResult, plain words only). sign_in_tested and mail_tested are the
-- SHA-256 digests of the connection values that last passed a test: the
-- wizard saves sign-in or mail settings only when their digest matches.
--
-- Rollback: add-only. To undo 115 as the migrator: ALTER TABLE
-- public.setup_state DROP each column added here (the two checks go with
-- them), then delete the schema_migrations row of 115. Only test outcomes
-- are lost; stored settings are unchanged.
ALTER TABLE public.setup_state
  ADD COLUMN probe_state_hash bytea CHECK (probe_state_hash IS NULL OR octet_length(probe_state_hash) = 32),
  ADD COLUMN probe_binding_hash bytea CHECK (probe_binding_hash IS NULL OR octet_length(probe_binding_hash) = 32),
  ADD COLUMN probe_draft text CHECK (probe_draft IS NULL OR octet_length(probe_draft) <= 22000),
  ADD COLUMN probe_expires_at timestamptz,
  ADD COLUMN sign_in_result text CHECK (sign_in_result IS NULL OR octet_length(sign_in_result) <= 2000),
  ADD COLUMN sign_in_tested bytea CHECK (sign_in_tested IS NULL OR octet_length(sign_in_tested) = 32),
  ADD COLUMN mail_tested bytea CHECK (mail_tested IS NULL OR octet_length(mail_tested) = 32),
  -- A pending attempt is whole or absent.
  ADD CONSTRAINT setup_state_probe_whole CHECK (
    (probe_state_hash IS NULL) = (probe_binding_hash IS NULL)
    AND (probe_state_hash IS NULL) = (probe_draft IS NULL)
    AND (probe_state_hash IS NULL) = (probe_expires_at IS NULL)),
  -- Only a setup session starts one.
  ADD CONSTRAINT setup_state_probe_session CHECK (probe_state_hash IS NULL OR session_hash IS NOT NULL);
