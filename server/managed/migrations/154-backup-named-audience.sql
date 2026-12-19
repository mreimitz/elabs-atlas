-- rollback: add-only
-- The nightly backup records whether a folder request was for named people
-- only (DG-572), without naming them: folder_publications.named_audience, the
-- column migration 143 derives from the reader list. A restore brings back
-- only a request that was open to everyone, so it never widens who can read.
-- The reader list itself stays closed to the backup. The same grant is in
-- infra/azure/sql/30-backup-role.sql; a database without the atlas_backup
-- role skips it.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='atlas_backup') THEN
  GRANT SELECT (named_audience) ON public.folder_publications TO atlas_backup;
 END IF;
END $$;
