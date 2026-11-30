-- DG-397 (walk regression of 2026-11-30): the development seed of
-- scripts/dev-managed.mjs named Chris and Dana in its grants before either
-- signed in, through folder services that did not know the deployment's
-- identity kind, so their rows were created with the repository default
-- 'entra' after migration 104 had relabelled the earlier ones. The
-- development sign-in issues them as 'development' and refuses a row whose
-- provider differs, and subjects_key_immutable (schema 104) blocks every
-- repair through the runtime, so both stayed locked out. The seed now
-- records the development kind; this relabels the rows a development
-- database already holds, as migration 104 did, and nothing else.
--
-- de000000-0000-4000-8000-000000000000 is DEVELOPMENT_TENANT_ID of
-- server/managed/dev-identity.mjs: an Atlas-reserved value no real Entra
-- tenant holds (see migration 104), so no row of a production database
-- matches and no production key changes. The development sign-in passes no
-- external subject, so the relabelled key is (development, NULL).
--
-- The immutable-key trigger is disabled for this one statement only, inside
-- the migration's own transaction (scripts/migrate-managed.mjs), and enabled
-- again before it commits; no other statement runs while it is off.
ALTER TABLE public.subjects DISABLE TRIGGER subjects_key_immutable;
UPDATE public.subjects SET identity_provider = 'development'
  WHERE tenant_id = 'de000000-0000-4000-8000-000000000000'
    AND identity_provider = 'entra';
ALTER TABLE public.subjects ENABLE TRIGGER subjects_key_immutable;
