-- The Design area and its kinds (DG-320, RS-27 concept §3.6 and §4):
-- additive. The document kind checks of migration 078 admit `theme` and
-- `document-design`; the folder checks admit the Design root (slot
-- design-root, one per database, a restricted root like the Public and
-- Catalog roots, migration 064) and its three fixed sections Themes
-- (design-themes), Story designs (design-stories) and Document designs
-- (design-documents), each directly below the Design root. No row changes:
-- the runtime creates the Design root and its sections on an
-- administrator's first visit (folder-services.mjs ensureDesignArea), as it
-- does the Public and Catalog areas, since a migration has no owner to name
-- for them. The dependency kind checks are unchanged: a design kind carries
-- no pins and is never pinned. Checksums 001-079 are unchanged.
LOCK TABLE public.folders, public.documents, public.proposal_display_metadata, public.publication_display_metadata IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.documents
  DROP CONSTRAINT documents_kind_check,
  ADD CONSTRAINT documents_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design'));
ALTER TABLE public.proposal_display_metadata
  DROP CONSTRAINT proposal_display_metadata_submitted_kind_check,
  ADD CONSTRAINT proposal_display_metadata_submitted_kind_check CHECK (submitted_kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design'));
ALTER TABLE public.publication_display_metadata
  DROP CONSTRAINT publication_display_metadata_kind_check,
  ADD CONSTRAINT publication_display_metadata_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design'));
ALTER TABLE public.folders
  DROP CONSTRAINT folders_slot_check,
  ADD CONSTRAINT folders_slot_check CHECK (slot IS NULL OR slot IN ('public-root','public-assets','public-templates','public-examples','public-projects','public-products','catalog-root','design-root','design-themes','design-stories','design-documents')),
  DROP CONSTRAINT folders_slot_name,
  ADD CONSTRAINT folders_slot_name CHECK (slot IS NULL OR name=CASE slot WHEN 'public-root' THEN 'Public' WHEN 'public-assets' THEN 'Assets' WHEN 'public-templates' THEN 'Templates' WHEN 'public-examples' THEN 'Examples' WHEN 'public-projects' THEN 'Projects' WHEN 'public-products' THEN 'Products' WHEN 'catalog-root' THEN 'Catalog' WHEN 'design-root' THEN 'Design' WHEN 'design-themes' THEN 'Themes' WHEN 'design-stories' THEN 'Story designs' WHEN 'design-documents' THEN 'Document designs' END),
  DROP CONSTRAINT folders_slot_child_shape,
  ADD CONSTRAINT folders_slot_child_shape CHECK (slot IS NULL OR slot IN ('public-root','catalog-root','design-root') OR (parent_id IS NOT NULL AND access_mode='inherited'));
CREATE UNIQUE INDEX folders_design_root ON public.folders(slot) WHERE slot='design-root';
-- One section of each Design slot, as each Public section is one per database.
CREATE UNIQUE INDEX folders_design_section ON public.folders(slot) WHERE slot IN ('design-themes','design-stories','design-documents');
ALTER TABLE public.folders
  ADD CONSTRAINT folders_design_root_shape CHECK (slot IS DISTINCT FROM 'design-root' OR (parent_id IS NULL AND access_mode='restricted'));
-- The area-slot guard as in migration 064, with the Design root a root like
-- the Public and Catalog roots, and a design-* section needing the Design
-- root as its parent. Every other rule is unchanged.
CREATE OR REPLACE FUNCTION public.guard_area_slot() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE parent record; BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.slot IS NOT NULL THEN RAISE EXCEPTION 'area folder is permanent' USING ERRCODE='23514'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND OLD.slot IS NOT NULL AND (NEW.slot,NEW.name,NEW.parent_id) IS DISTINCT FROM (OLD.slot,OLD.name,OLD.parent_id) THEN
  RAISE EXCEPTION 'area folder identity immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.slot IS NOT NULL AND NEW.slot NOT IN ('public-root','catalog-root','design-root') AND (TG_OP='INSERT' OR OLD.slot IS NULL) THEN
  SELECT f.slot,f.personal_owner_id INTO parent FROM public.folders f WHERE f.id=NEW.parent_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'area folder parent missing' USING ERRCODE='23514'; END IF;
  IF NEW.slot LIKE 'public-%' AND parent.slot IS DISTINCT FROM 'public-root' THEN
   RAISE EXCEPTION 'public child needs the Public root' USING ERRCODE='23514';
  END IF;
  IF NEW.slot LIKE 'design-%' AND parent.slot IS DISTINCT FROM 'design-root' THEN
   RAISE EXCEPTION 'design section needs the Design root' USING ERRCODE='23514';
  END IF;
  IF NEW.slot LIKE 'personal-%' AND parent.personal_owner_id IS NULL THEN
   RAISE EXCEPTION 'personal child needs a Personal root' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.guard_area_slot() FROM PUBLIC;
