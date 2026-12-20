-- rollback: add-only
-- DG-611 (RS-50 output 2026-12-19 "Design system as an asset kind", §3; lead
-- decision 2026-12-19, A/A/A): a folder's design system. A folder names at
-- most one design system (a `design-package` document) for everything below
-- it; an asset that makes no choice of its own is drawn with the nearest
-- folder's design system, else the workspace default
-- (server/managed/design-resolution.mjs, the "folder" step).
--
-- One row per folder that names one. Setting it again rewrites the row
-- (package_id, set_by, set_at); clearing it deletes the row. Every set and
-- clear writes an audit row in the same transaction
-- (server/managed/folder-design-system-services.mjs), so the history of a
-- folder's setting is its audit rows. The folders table, which trash, move
-- and folder publication read, stays unchanged.
--
-- The database holds the guarantees whatever code path writes:
-- - the named document is a live design-package document;
-- - the folder is live (not in the Trash) when the row is written.
-- A setting whose package later goes to the Trash stays, and resolution
-- passes over it (the package is no longer live), so a restore brings the
-- setting back with the package. The Trash purge deletes a setting with its
-- folder and with its package (trash-purge.mjs `PURGE_FOREIGN_KEYS`).
--
-- Rollback: additive. Older code never reads the table; deploy the previous
-- release and nothing else. Assets in folders that name a design system are
-- then drawn with the workspace default again.
CREATE TABLE public.folder_design_systems (
  folder_id uuid NOT NULL,
  package_id uuid NOT NULL,
  set_by uuid NOT NULL,
  set_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT folder_design_systems_pkey PRIMARY KEY (folder_id),
  CONSTRAINT folder_design_systems_folder_fk FOREIGN KEY (folder_id) REFERENCES public.folders(id),
  CONSTRAINT folder_design_systems_package_fk FOREIGN KEY (package_id) REFERENCES public.documents(id),
  CONSTRAINT folder_design_systems_set_by_fk FOREIGN KEY (set_by) REFERENCES public.subjects(id)
);
-- The setting of one package, for "which folders use this design system".
CREATE INDEX folder_design_systems_package ON public.folder_design_systems(package_id);
CREATE FUNCTION public.guard_folder_design_system() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.documents d WHERE d.id=NEW.package_id AND d.kind='design-package' AND d.deleted_at IS NULL) THEN RAISE EXCEPTION 'folder design system names a live design package' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.folders f WHERE f.id=NEW.folder_id AND f.deleted_at IS NULL) THEN RAISE EXCEPTION 'folder design system names a live folder' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER folder_design_system_guard BEFORE INSERT OR UPDATE ON public.folder_design_systems FOR EACH ROW EXECUTE FUNCTION public.guard_folder_design_system();
REVOKE ALL ON public.folder_design_systems FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_folder_design_system() FROM PUBLIC;
