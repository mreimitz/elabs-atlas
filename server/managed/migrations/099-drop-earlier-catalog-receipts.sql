-- DG-355 (open-source split, hosted vocabulary): the three catalog receipts
-- that migrations 014, 015 and 061 added under an organization's name leave
-- the database, with the trigger and function of migration 093 that kept
-- each equal to its neutral twin. Those migrations, and 093, stay
-- byte-identical (the runner compares checksums).
--
-- Migration 093 kept the earlier columns so that a previous revision could
-- take traffic back after a release. That cannot happen: the readiness check
-- (server/managed/postgres.mjs) requires the database's schema version to
-- equal the revision's exactly, so once a release migrates, a revision built
-- for an earlier schema reports not ready, and a release with a database
-- change is fixed forward, never rolled back (docs/deploy-to-azure.md). The
-- revision that still serves while this release migrates is at schema 98;
-- since schema 93 the server reads and writes only the neutral columns
-- (official_icons_v1_at, official_collection_v1_at,
-- official_cloud_entry_v1_at), so the drop breaks none of its statements.
--
-- The neutral columns keep every value: the trigger goes first, so nothing
-- is copied while the columns go. No index, constraint or view names the
-- dropped columns, and no grant changes (atlas_runtime holds table-level
-- SELECT, INSERT, UPDATE on hosted_catalog_versions; the function was
-- revoked from PUBLIC and granted to no one).
DROP TRIGGER mirror_catalog_receipts ON public.hosted_catalog_versions;
DROP FUNCTION public.mirror_catalog_receipts();

ALTER TABLE public.hosted_catalog_versions
  DROP COLUMN official_qlik_icons_v1_at,
  DROP COLUMN official_qlik_collection_v1_at,
  DROP COLUMN qlik_cloud_entry_v1_at;
