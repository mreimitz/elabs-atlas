-- The nightly backup exports the images that the head revision of every live document links
-- (DG-151 milestone 1, owner decision 2026-11-02), so the backup role reads which revision links
-- which image. Exactly this column-level SELECT, nothing wider. infra/azure/sql/30-backup-role.sql
-- carries the same line and re-applies the whole backup grant set after every migration; a
-- database without the atlas_backup role (local development and most test databases) skips it.
-- No table, column, function or trigger changes.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='atlas_backup') THEN
  GRANT SELECT (revision_id, asset_id) ON public.revision_assets TO atlas_backup;
 END IF;
END $$;
