-- rollback: add-only
-- DG-502: when a folder grant was given and by whom, so Home's "Changed
-- since your last visit" can list a folder shared with the caller.
--
-- `created_at` is added without a default first, so every grant that exists
-- before this migration keeps NULL and never reads as a fresh share; only
-- then does the column get its default, which every later insert takes
-- (older releases' inserts too, which do not name it). The runtime's
-- UPDATE stays on `role` alone, so a role change keeps the time.
--
-- `granted_by` is the person whose request wrote the grant, when the writing
-- service knows one (giving access to a folder, creating a folder with its
-- access); NULL for every other write (provisioning, starter content,
-- profile saves, recovery) and for every grant before this migration.
--
-- The partial index serves the since read: one person's user grants newer
-- than their mark. Built inside the migration's transaction (no
-- CONCURRENTLY here), so grant writes wait while it builds: an empty index
-- at upgrade, since every existing row has NULL.
ALTER TABLE public.folder_grants
  ADD COLUMN created_at timestamptz,
  ADD COLUMN granted_by uuid REFERENCES public.subjects(id);
ALTER TABLE public.folder_grants ALTER COLUMN created_at SET DEFAULT now();
CREATE INDEX folder_grants_principal_created
  ON public.folder_grants(tenant_id, principal_type, object_id, created_at)
  WHERE created_at IS NOT NULL;
