-- Personal catalog and the governed Public catalog (DG-129, owner decisions
-- 2026-10-11). A catalog entry claims its tenant-wide (role, vendor) slot
-- only inside Public/Catalog: a registration needs a live shared document
-- directly in that folder, and a registered document neither leaves the
-- folder nor goes to the trash while it holds its slot (the runtime releases
-- the slot first). Registrations held by documents elsewhere are released;
-- revision manifests keep their own snapshots. A Personal root gains a
-- permanent Catalog child. The hosted catalog tables become a projection of
-- the published Public/Catalog documents; a source the projection drops is
-- recorded as history action 'remove', which has no new revision.
-- Checksums 001-021 are unchanged.
LOCK TABLE public.folders, public.documents, public.catalog_registrations, public.hosted_catalog_history IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.folders
  DROP CONSTRAINT folders_slot_check,
  ADD CONSTRAINT folders_slot_check CHECK (slot IS NULL OR slot IN ('public-root','public-diagrams','public-components','public-templates','public-examples','public-catalog','personal-diagrams','personal-components','personal-catalog')),
  DROP CONSTRAINT folders_slot_name,
  ADD CONSTRAINT folders_slot_name CHECK (slot IS NULL OR name=CASE slot WHEN 'public-root' THEN 'Public' WHEN 'public-diagrams' THEN 'Diagrams' WHEN 'personal-diagrams' THEN 'Diagrams' WHEN 'public-components' THEN 'Components' WHEN 'personal-components' THEN 'Components' WHEN 'public-templates' THEN 'Templates' WHEN 'public-examples' THEN 'Examples' WHEN 'public-catalog' THEN 'Catalog' WHEN 'personal-catalog' THEN 'Catalog' END);
-- A registration names a live shared document directly in Public/Catalog
-- with the exact descriptor.
CREATE OR REPLACE FUNCTION public.check_catalog_registration() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM documents d JOIN catalog_source_descriptors c ON c.document_id=d.id JOIN folders f ON f.id=d.folder_id WHERE d.id=NEW.document_id AND d.visibility='shared' AND d.deleted_at IS NULL AND f.slot='public-catalog' AND c.role=NEW.role AND c.vendor IS NOT DISTINCT FROM NEW.vendor) THEN RAISE EXCEPTION 'registration requires a live shared catalog descriptor in Public/Catalog' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
DELETE FROM public.catalog_registrations r WHERE NOT EXISTS(SELECT 1 FROM public.documents d JOIN public.folders f ON f.id=d.folder_id WHERE d.id=r.document_id AND d.deleted_at IS NULL AND f.slot='public-catalog');
-- A registered document stays live in Public/Catalog until its slot is
-- released.
CREATE FUNCTION public.guard_registered_catalog_place() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF (NEW.folder_id IS DISTINCT FROM OLD.folder_id OR (NEW.deleted_at IS NULL) IS DISTINCT FROM (OLD.deleted_at IS NULL)) AND EXISTS(SELECT 1 FROM public.catalog_registrations WHERE document_id=OLD.id) THEN
  RAISE EXCEPTION 'registered catalog entry stays in Public/Catalog' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
CREATE TRIGGER registered_catalog_place BEFORE UPDATE OF folder_id, deleted_at ON public.documents FOR EACH ROW EXECUTE FUNCTION public.guard_registered_catalog_place();
REVOKE ALL ON FUNCTION public.guard_registered_catalog_place() FROM PUBLIC;
ALTER TABLE public.hosted_catalog_history
  DROP CONSTRAINT hosted_catalog_history_action,
  ADD CONSTRAINT hosted_catalog_history_action CHECK (action IN ('seed', 'write', 'image', 'upgrade', 'remove')),
  ALTER COLUMN new_revision DROP NOT NULL,
  ADD CONSTRAINT hosted_catalog_history_removal CHECK ((action = 'remove') = (new_revision IS NULL));
