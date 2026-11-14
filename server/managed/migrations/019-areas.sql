-- Personal, Shared and Public areas (DG-126, owner decisions 2026-10-10).
-- Additive: one nullable folder column, its checks, two partial unique indexes
-- and one guard. Every existing row keeps slot NULL and stays an ordinary
-- folder; checksums 001-018 and every other table are unchanged.
LOCK TABLE public.folders IN SHARE ROW EXCLUSIVE MODE;
-- A slot marks the fixed folders of an area: the one Public root, its fixed
-- children (Diagrams, Components, Templates, Examples, Catalog) and the fixed
-- children of a Personal root (Diagrams, Components). A slot folder carries
-- its fixed name, is never renamed, moved or deleted, and a slot is set once:
-- on insert, or once on an existing folder when a deployment adopts it
-- (the former starter roots become the Public children). The Public root is
-- a restricted root like a Personal root; every other slot folder inherits.
ALTER TABLE public.folders
  ADD COLUMN slot text,
  ADD CONSTRAINT folders_slot_check CHECK (slot IS NULL OR slot IN ('public-root','public-diagrams','public-components','public-templates','public-examples','public-catalog','personal-diagrams','personal-components')),
  ADD CONSTRAINT folders_slot_name CHECK (slot IS NULL OR name=CASE slot WHEN 'public-root' THEN 'Public' WHEN 'public-diagrams' THEN 'Diagrams' WHEN 'personal-diagrams' THEN 'Diagrams' WHEN 'public-components' THEN 'Components' WHEN 'personal-components' THEN 'Components' WHEN 'public-templates' THEN 'Templates' WHEN 'public-examples' THEN 'Examples' WHEN 'public-catalog' THEN 'Catalog' END),
  ADD CONSTRAINT folders_slot_not_personal_root CHECK (slot IS NULL OR personal_owner_id IS NULL),
  ADD CONSTRAINT folders_public_root_shape CHECK (slot IS DISTINCT FROM 'public-root' OR (parent_id IS NULL AND access_mode='restricted')),
  ADD CONSTRAINT folders_slot_child_shape CHECK (slot IS NULL OR slot='public-root' OR (parent_id IS NOT NULL AND access_mode='inherited'));
-- Exactly one Public root per database (the runtime serves one tenant), and
-- at most one folder per slot under one parent.
CREATE UNIQUE INDEX folders_public_root ON public.folders(slot) WHERE slot='public-root';
CREATE UNIQUE INDEX folders_parent_slot ON public.folders(parent_id,slot) WHERE slot IS NOT NULL;
-- The parent of a Public child is the Public root; the parent of a Personal
-- child is a Personal root. Once set, slot, name and parent never change and
-- the row is never deleted. Setting a slot on a slot-less row is allowed once
-- (adoption), with the parent change it needs in the same statement.
CREATE FUNCTION public.guard_area_slot() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE parent record; BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.slot IS NOT NULL THEN RAISE EXCEPTION 'area folder is permanent' USING ERRCODE='23514'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND OLD.slot IS NOT NULL AND (NEW.slot,NEW.name,NEW.parent_id) IS DISTINCT FROM (OLD.slot,OLD.name,OLD.parent_id) THEN
  RAISE EXCEPTION 'area folder identity immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.slot IS NOT NULL AND NEW.slot<>'public-root' AND (TG_OP='INSERT' OR OLD.slot IS NULL) THEN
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
CREATE TRIGGER area_slot_guard BEFORE INSERT OR UPDATE OR DELETE ON public.folders FOR EACH ROW EXECUTE FUNCTION public.guard_area_slot();
REVOKE ALL ON FUNCTION public.guard_area_slot() FROM PUBLIC;
