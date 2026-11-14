-- Catalog as its own top-level area (DG-299, owner decision 2026-11-01):
-- the former Public section Catalog (slot public-catalog, migration 019)
-- becomes the Catalog root beside Public. It keeps its id, name, owners,
-- grants, contents and revisions, so no catalog reference, link, embed,
-- comment or publication moves; only its slot becomes catalog-root, its
-- parent becomes none and it becomes a restricted root like Public. The
-- checks admit the Catalog root (one per database, a restricted root) and no
-- longer public-catalog, so the old section cannot come back. A database
-- without a Catalog section changes nothing but the checks; the runtime then
-- creates the Catalog root on an administrator's first visit
-- (folder-services.mjs ensureCatalogArea). Checksums 001-063 are unchanged.
LOCK TABLE public.folders, public.folder_owners, public.folder_grants, public.audit IN SHARE ROW EXCLUSIVE MODE;
-- First admit the new slot beside the old one, so the section can change
-- slot while the checks still name it.
ALTER TABLE public.folders
  DROP CONSTRAINT folders_slot_check,
  ADD CONSTRAINT folders_slot_check CHECK (slot IS NULL OR slot IN ('public-root','public-assets','public-templates','public-examples','public-catalog','public-projects','public-products','catalog-root')),
  DROP CONSTRAINT folders_slot_name,
  ADD CONSTRAINT folders_slot_name CHECK (slot IS NULL OR name=CASE slot WHEN 'public-root' THEN 'Public' WHEN 'public-assets' THEN 'Assets' WHEN 'public-templates' THEN 'Templates' WHEN 'public-examples' THEN 'Examples' WHEN 'public-catalog' THEN 'Catalog' WHEN 'public-projects' THEN 'Projects' WHEN 'public-products' THEN 'Products' WHEN 'catalog-root' THEN 'Catalog' END),
  DROP CONSTRAINT folders_slot_child_shape,
  ADD CONSTRAINT folders_slot_child_shape CHECK (slot IS NULL OR slot IN ('public-root','catalog-root') OR (parent_id IS NOT NULL AND access_mode='inherited'));
-- The section was inherited below the Public root and so read through the
-- Public root's grants. As a root it reads through its own, so nothing
-- narrows: it takes the Public root's owners (with their matching user
-- folder-owner grants, the shape the runtime and migrations 036, 047, 056 and
-- 063 give owners) and every other grant of the Public root it does not hold
-- yet, which includes the everyone-signed-in reader grant the runtime gives
-- every curated root (folder-services.mjs ensureCatalogArea). Those people
-- held that access below the Public root already, so nothing widens either.
-- Its own owners and grants stay.
--
-- The change is one audited folder change, as the runtime makes a move: the
-- version advances by one (folder_version) with one 'folder.area.promote'
-- audit row at that version (folder_audit), acted by the folder's first owner
-- by id, its details naming the old and new slot and the former parent. The
-- access mode changes, so the folder takes a new policy revision. The
-- area-slot guard keeps a slot permanent for the runtime; it is suspended for
-- this one block only, inside the migration's transaction. The parent
-- changes, so folder_times stamps updated_at as for any move. The change
-- alters who may do what to the folder, so it emits one
-- 'folder.policy.changed' event and the policy epoch advances once.
ALTER TABLE public.folders DISABLE TRIGGER area_slot_guard;
DO $$
DECLARE
  section record;
  actor uuid;
  request constant text := 'migration-064-catalog-area';
  sequence_now bigint;
BEGIN
  IF (SELECT count(*) FROM public.folders WHERE slot='public-catalog') > 1 THEN
    RAISE EXCEPTION 'more than one Catalog section' USING ERRCODE='23514';
  END IF;
  SELECT f.id, f.parent_id, f.version INTO section FROM public.folders f WHERE f.slot='public-catalog';
  IF section.id IS NULL THEN RETURN; END IF;
  IF EXISTS(SELECT 1 FROM public.folders WHERE slot='catalog-root') THEN
    RAISE EXCEPTION 'a Catalog root already exists beside the Catalog section' USING ERRCODE='23514';
  END IF;
  INSERT INTO public.folder_owners(folder_id,subject_id)
    SELECT section.id, o.subject_id FROM public.folder_owners o
    WHERE o.folder_id=section.parent_id
      AND NOT EXISTS(SELECT 1 FROM public.folder_owners x WHERE x.folder_id=section.id AND x.subject_id=o.subject_id);
  INSERT INTO public.folder_grants(id,folder_id,tenant_id,principal_type,object_id,role)
    SELECT gen_random_uuid(), section.id, s.tenant_id, 'user', s.object_id, 'folder-owner'
    FROM public.folder_owners o JOIN public.subjects s ON s.id=o.subject_id
    WHERE o.folder_id=section.id
      AND NOT EXISTS(SELECT 1 FROM public.folder_grants g WHERE g.folder_id=section.id AND g.tenant_id=s.tenant_id
        AND g.principal_type='user' AND g.object_id=s.object_id AND g.role='folder-owner');
  INSERT INTO public.folder_grants(id,folder_id,tenant_id,principal_type,object_id,role)
    SELECT gen_random_uuid(), section.id, p.tenant_id, p.principal_type, p.object_id, p.role
    FROM public.folder_grants p
    WHERE p.folder_id=section.parent_id AND p.role<>'folder-owner'
      AND NOT EXISTS(SELECT 1 FROM public.folder_grants g WHERE g.folder_id=section.id AND g.tenant_id=p.tenant_id
        AND g.principal_type=p.principal_type AND g.object_id=p.object_id AND g.role=p.role);
  SELECT o.subject_id INTO actor FROM public.folder_owners o WHERE o.folder_id=section.id ORDER BY o.subject_id LIMIT 1;
  IF actor IS NULL THEN RAISE EXCEPTION 'area folder needs an owner' USING ERRCODE='23514'; END IF;
  INSERT INTO public.audit(id,actor_id,action,resource_id,resource_version,request_id,details)
    VALUES(gen_random_uuid(), actor, 'folder.area.promote', section.id, section.version+1, request,
      jsonb_build_object('slot', 'public-catalog', 'newSlot', 'catalog-root', 'from', 'migration-064', 'parentId', section.parent_id));
  UPDATE public.folders SET slot='catalog-root', parent_id=NULL, access_mode='restricted',
      policy_revision=gen_random_uuid(), version=section.version+1
    WHERE id=section.id;
  UPDATE public.policy_state SET epoch=epoch+1 WHERE singleton=true;
  UPDATE public.event_clock SET sequence=sequence+1 WHERE singleton=true RETURNING sequence INTO sequence_now;
  INSERT INTO public.event_outbox(sequence,id,type,resource_id,request_id)
    VALUES(sequence_now, gen_random_uuid(), 'folder.policy.changed', section.id, request);
END $$;
-- The block wrote folder rows, so the deferred folder checks have events
-- pending, and ALTER TABLE refuses a table with pending trigger events
-- (55006). Run those checks now; this transaction is this migration's own.
SET CONSTRAINTS public.folder_audit, public.folder_integrity, public.personal_root_owner IMMEDIATE;
ALTER TABLE public.folders ENABLE TRIGGER area_slot_guard;
-- The Catalog root is a root like the Public root: no parent, restricted,
-- one per database (the runtime serves one tenant).
CREATE UNIQUE INDEX folders_catalog_root ON public.folders(slot) WHERE slot='catalog-root';
ALTER TABLE public.folders
  ADD CONSTRAINT folders_catalog_root_shape CHECK (slot IS DISTINCT FROM 'catalog-root' OR (parent_id IS NULL AND access_mode='restricted')),
  DROP CONSTRAINT folders_slot_check,
  ADD CONSTRAINT folders_slot_check CHECK (slot IS NULL OR slot IN ('public-root','public-assets','public-templates','public-examples','public-projects','public-products','catalog-root')),
  DROP CONSTRAINT folders_slot_name,
  ADD CONSTRAINT folders_slot_name CHECK (slot IS NULL OR name=CASE slot WHEN 'public-root' THEN 'Public' WHEN 'public-assets' THEN 'Assets' WHEN 'public-templates' THEN 'Templates' WHEN 'public-examples' THEN 'Examples' WHEN 'public-projects' THEN 'Projects' WHEN 'public-products' THEN 'Products' WHEN 'catalog-root' THEN 'Catalog' END);
-- The area-slot guard as in migration 019, with the Catalog root a root like
-- the Public root: it needs no parent. Every other rule is unchanged.
CREATE OR REPLACE FUNCTION public.guard_area_slot() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE parent record; BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.slot IS NOT NULL THEN RAISE EXCEPTION 'area folder is permanent' USING ERRCODE='23514'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND OLD.slot IS NOT NULL AND (NEW.slot,NEW.name,NEW.parent_id) IS DISTINCT FROM (OLD.slot,OLD.name,OLD.parent_id) THEN
  RAISE EXCEPTION 'area folder identity immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.slot IS NOT NULL AND NEW.slot NOT IN ('public-root','catalog-root') AND (TG_OP='INSERT' OR OLD.slot IS NULL) THEN
  SELECT f.slot,f.personal_owner_id INTO parent FROM public.folders f WHERE f.id=NEW.parent_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'area folder parent missing' USING ERRCODE='23514'; END IF;
  IF NEW.slot LIKE 'public-%' AND parent.slot IS DISTINCT FROM 'public-root' THEN
   RAISE EXCEPTION 'public child needs the Public root' USING ERRCODE='23514';
  END IF;
  IF NEW.slot LIKE 'personal-%' AND parent.personal_owner_id IS NULL THEN
   RAISE EXCEPTION 'personal child needs a Personal root' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.guard_area_slot() FROM PUBLIC;
-- A catalog registration (migration 022) names a live shared catalog-entry
-- document anywhere in the Catalog area: in the Catalog root or any folder
-- below it, found by walking up at most 64 folders. A registered document
-- may move between folders of the Catalog area; it still never leaves the
-- area or goes to the trash while it holds its slot (the runtime releases the
-- slot first, in the same transaction). Existing registrations all name
-- documents in the former section, now the root, so none is touched.
-- The walk is written into both functions rather than shared, so neither
-- needs an EXECUTE grant beyond what migrations 003 and 022 set up.
CREATE OR REPLACE FUNCTION public.check_catalog_registration() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM documents d JOIN catalog_source_descriptors c ON c.document_id=d.id WHERE d.id=NEW.document_id AND d.visibility='shared' AND d.deleted_at IS NULL AND EXISTS(WITH RECURSIVE up AS (SELECT x.id, x.parent_id, x.slot, 1 AS depth FROM public.folders x WHERE x.id=d.folder_id UNION ALL SELECT p.id, p.parent_id, p.slot, u.depth+1 FROM public.folders p JOIN up u ON p.id=u.parent_id WHERE u.depth < 64) SELECT 1 FROM up WHERE up.slot='catalog-root') AND c.role=NEW.role AND c.vendor IS NOT DISTINCT FROM NEW.vendor) THEN RAISE EXCEPTION 'registration requires a live shared catalog descriptor in the Catalog' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.guard_registered_catalog_place() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF ((NEW.folder_id IS DISTINCT FROM OLD.folder_id AND NOT EXISTS(WITH RECURSIVE up AS (SELECT x.id, x.parent_id, x.slot, 1 AS depth FROM public.folders x WHERE x.id=NEW.folder_id UNION ALL SELECT p.id, p.parent_id, p.slot, u.depth+1 FROM public.folders p JOIN up u ON p.id=u.parent_id WHERE u.depth < 64) SELECT 1 FROM up WHERE up.slot='catalog-root')) OR (NEW.deleted_at IS NULL) IS DISTINCT FROM (OLD.deleted_at IS NULL)) AND EXISTS(SELECT 1 FROM public.catalog_registrations WHERE document_id=OLD.id) THEN
  RAISE EXCEPTION 'registered catalog entry stays in the Catalog' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
