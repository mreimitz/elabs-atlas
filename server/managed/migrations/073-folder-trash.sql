-- Folders in the Trash (GitHub #16, owner decision 2026-11-06: "Whole folder
-- to Trash"). Deleting a folder moves it and everything inside it to the
-- Trash in one step, and restoring it brings all of that back.
--
-- A folder in the Trash keeps its row, its place, its owners and grants; it
-- carries `deleted_at`, the person who deleted it (`deleted_by`) and its Trash
-- entry (`deleted_root_id`: the folder that was deleted, itself for that
-- folder, the same for every folder below it). A fixed area folder and a
-- Personal root never go to the Trash (the runtime refuses both, and so do
-- these checks).
--
-- A document that was still live inside such a folder is soft-deleted with
-- it and names the Trash entry in `deleted_with_folder_id`; it is restored
-- with the folder, never on its own. A document deleted before its folder
-- keeps a null `deleted_with_folder_id` and is its own Trash entry again once
-- the folder is restored.
--
-- Nothing existing changes: every current folder is live and every current
-- tombstone its own Trash entry. Additive only.
LOCK TABLE public.folders,public.documents IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.folders
 ADD COLUMN deleted_at timestamptz,
 ADD COLUMN deleted_by uuid REFERENCES public.subjects(id),
 ADD COLUMN deleted_root_id uuid REFERENCES public.folders(id),
 ADD CONSTRAINT folder_trash_shape CHECK(
  (deleted_at IS NULL AND deleted_by IS NULL AND deleted_root_id IS NULL)
  OR (deleted_at IS NOT NULL AND deleted_by IS NOT NULL AND deleted_root_id IS NOT NULL AND slot IS NULL AND personal_owner_id IS NULL));
ALTER TABLE public.documents
 ADD COLUMN deleted_with_folder_id uuid REFERENCES public.folders(id),
 ADD CONSTRAINT document_trash_folder CHECK(deleted_with_folder_id IS NULL OR deleted_at IS NOT NULL);
-- The folders and documents of one Trash entry, read on restore; the Trash
-- list reads the entries (a root is its own entry).
CREATE INDEX folders_trash_entry ON public.folders(deleted_root_id,id) WHERE deleted_root_id IS NOT NULL;
CREATE INDEX documents_trash_folder ON public.documents(deleted_with_folder_id,id) WHERE deleted_with_folder_id IS NOT NULL;
-- The nightly backup leaves folders in the Trash out (it exports no deleted
-- document either), so the backup role reads `deleted_at` of a folder too.
-- Exactly this column-level SELECT; infra/azure/sql/30-backup-role.sql carries
-- the same column and re-applies the whole backup grant set after every
-- migration. A database without the atlas_backup role skips it.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='atlas_backup') THEN
  GRANT SELECT (deleted_at) ON public.folders TO atlas_backup;
 END IF;
END $$;
