-- Public's five sections (DG-298, owner decision 2026-11-01): the Public
-- root gains a permanent Assets child (slot public-assets, named Assets),
-- and the former sections Diagrams, Documents and Components (slots
-- public-diagrams, public-documents, public-components; migrations 019 and
-- 036) move under it as ordinary folders: their slot is cleared and their
-- parent becomes Assets; each keeps its id, name, access mode, owners,
-- grants and contents, so no link, embed, comment, publication or document
-- moves, and afterwards their curators may rename, move and delete them like
-- any Public folder. Public then shows Products, Assets, Projects,
-- Templates and Examples (and Catalog until DG-299 moves it). The slot
-- checks admit public-assets and no longer the three former sections, so
-- none can come back. This migration also creates Assets for the Public
-- root if it exists, so nobody waits for an administrator's visit; a
-- database without a Public root changes nothing but the checks.
-- Checksums 001-059 are unchanged.
LOCK TABLE public.folders, public.folder_owners, public.folder_grants, public.audit IN SHARE ROW EXCLUSIVE MODE;
-- First admit the new slot beside the old ones, so Assets can be inserted
-- while the three former sections still carry theirs.
ALTER TABLE public.folders
  DROP CONSTRAINT folders_slot_check,
  ADD CONSTRAINT folders_slot_check CHECK (slot IS NULL OR slot IN ('public-root','public-diagrams','public-documents','public-components','public-templates','public-examples','public-catalog','public-projects','public-products','public-assets')),
  DROP CONSTRAINT folders_slot_name,
  ADD CONSTRAINT folders_slot_name CHECK (slot IS NULL OR name=CASE slot WHEN 'public-root' THEN 'Public' WHEN 'public-diagrams' THEN 'Diagrams' WHEN 'public-documents' THEN 'Documents' WHEN 'public-components' THEN 'Components' WHEN 'public-templates' THEN 'Templates' WHEN 'public-examples' THEN 'Examples' WHEN 'public-catalog' THEN 'Catalog' WHEN 'public-projects' THEN 'Projects' WHEN 'public-products' THEN 'Products' WHEN 'public-assets' THEN 'Assets' END);
-- Assets is shaped as the runtime's own provisioning makes a fixed child
-- (folder-services.mjs ensureFixedChildren), as migrations 036, 047 and 056
-- made theirs: inherited, carrying its slot and fixed name, with explicit
-- owners holding the matching user folder-owner grants and no other grant,
-- and one 'folder.area.create' audit row at version 1. Its owners are the
-- owners of the Public root (the administrators who own the sections), not
-- those of Public/Diagrams as 056 took for Products: a co-owner of one
-- former section must not become a curator of the other two by the move.
-- The root's owners already curate everything below it, so nothing widens.
-- The audit actor is the first owner by id.
--
-- Each former section is one audited folder change, as the runtime makes a
-- move: its version advances by one (folder_version) with one
-- 'folder.area.release' audit row at that version (folder_audit), acted by
-- the folder's own first owner by id, its details naming the old slot and
-- the new parent. The area-slot guard keeps a slot permanent for the
-- runtime; it is suspended for this one block only, inside the migration's
-- transaction (Assets' parent is the Public root by construction, which the
-- guard would have checked). The parent changes, so folder_times stamps
-- updated_at as for any move.
--
-- Releasing slots and adding a section change what may be done to folders,
-- so Assets and each released folder emit one 'folder.policy.changed' event,
-- and the policy epoch advances once. The move puts everything below the
-- three one level deeper; a tree that would then exceed the runtime's folder
-- depth (64 folders from a root) stops the migration rather than leaving
-- folders the runtime cannot walk.
ALTER TABLE public.folders DISABLE TRIGGER area_slot_guard;
DO $$
DECLARE
  root uuid;
  assets uuid;
  actor uuid;
  created boolean := false;
  changed int;
  request constant text := 'migration-063-public-assets';
BEGIN
  SELECT r.id INTO root FROM public.folders r WHERE r.slot='public-root';
  IF root IS NULL THEN RETURN; END IF;
  SELECT c.id INTO assets FROM public.folders c WHERE c.parent_id=root AND c.slot='public-assets';
  IF assets IS NULL THEN
    assets := gen_random_uuid();
    created := true;
    INSERT INTO public.folders(id,parent_id,name,access_mode,policy_revision,slot)
      VALUES(assets,root,'Assets','inherited',gen_random_uuid(),'public-assets');
    INSERT INTO public.folder_owners(folder_id,subject_id)
      SELECT assets, o.subject_id FROM public.folder_owners o WHERE o.folder_id=root;
    INSERT INTO public.folder_grants(id,folder_id,tenant_id,principal_type,object_id,role)
      SELECT gen_random_uuid(), assets, s.tenant_id, 'user', s.object_id, 'folder-owner'
      FROM public.folder_owners o JOIN public.subjects s ON s.id=o.subject_id
      WHERE o.folder_id=assets;
    SELECT o.subject_id INTO actor FROM public.folder_owners o WHERE o.folder_id=assets ORDER BY o.subject_id LIMIT 1;
    IF actor IS NULL THEN RAISE EXCEPTION 'area folder needs an owner' USING ERRCODE='23514'; END IF;
    INSERT INTO public.audit(id,actor_id,action,resource_id,resource_version,request_id,details)
      VALUES(gen_random_uuid(), actor, 'folder.area.create', assets, 1, request,
        jsonb_build_object('slot', 'public-assets', 'from', 'migration-063'));
  END IF;
  CREATE TEMPORARY TABLE released_public_slots ON COMMIT DROP AS
    SELECT f.id, f.slot AS old_slot, f.version+1 AS version,
      (SELECT o.subject_id FROM public.folder_owners o WHERE o.folder_id=f.id ORDER BY o.subject_id LIMIT 1) AS owner_id
      FROM public.folders f
      WHERE f.parent_id=root
        AND f.slot IN ('public-diagrams','public-documents','public-components');
  IF EXISTS(SELECT 1 FROM released_public_slots WHERE owner_id IS NULL) THEN
    RAISE EXCEPTION 'area folder needs an owner' USING ERRCODE='23514';
  END IF;
  -- The deepest folder below the three, counted from the root: Public root
  -- 0, a former section 1. After the move it is one deeper; the runtime
  -- walks at most 63 steps up from a folder to its root.
  IF EXISTS(
    WITH RECURSIVE below AS (
      SELECT f.id, 1 AS depth FROM public.folders f JOIN released_public_slots x ON x.id=f.id
      UNION ALL
      SELECT c.id, b.depth+1 FROM public.folders c JOIN below b ON c.parent_id=b.id WHERE b.depth < 64
    ) SELECT 1 FROM below WHERE depth >= 63
  ) THEN
    RAISE EXCEPTION 'a folder below a former Public section would exceed the folder depth' USING ERRCODE='23514';
  END IF;
  INSERT INTO public.audit(id,actor_id,action,resource_id,resource_version,request_id,details)
    SELECT gen_random_uuid(), x.owner_id, 'folder.area.release', x.id, x.version, request,
      jsonb_build_object('slot', x.old_slot, 'from', 'migration-063', 'parentId', assets)
    FROM released_public_slots x ORDER BY x.id;
  UPDATE public.folders f SET slot=NULL, parent_id=assets, version=x.version
    FROM released_public_slots x WHERE x.id=f.id;
  -- A former section anywhere but directly below the Public root never
  -- existed (the area-slot guard refused one); one left now would be
  -- refused by the new check.
  IF EXISTS(SELECT 1 FROM public.folders WHERE slot IN ('public-diagrams','public-documents','public-components')) THEN
    RAISE EXCEPTION 'former Public section outside the Public root' USING ERRCODE='23514';
  END IF;
  CREATE TEMPORARY TABLE changed_public_folders ON COMMIT DROP AS
    SELECT x.id FROM released_public_slots x
    UNION ALL SELECT assets WHERE created;
  SELECT count(*) INTO changed FROM changed_public_folders;
  IF changed = 0 THEN RETURN; END IF;
  -- One policy change, as one transaction makes it: Assets (when created
  -- here) and every released section, in id order.
  UPDATE public.policy_state SET epoch=epoch+1 WHERE singleton=true;
  WITH clock AS (
    UPDATE public.event_clock SET sequence=sequence+changed WHERE singleton=true RETURNING sequence
  )
  INSERT INTO public.event_outbox(sequence,id,type,resource_id,request_id)
    SELECT clock.sequence - changed + u.ord, gen_random_uuid(), 'folder.policy.changed', u.id, request
    FROM clock, (SELECT c.id, row_number() OVER (ORDER BY c.id) AS ord FROM changed_public_folders c) AS u;
END $$;
-- The block wrote folder rows, so the deferred folder checks have events
-- pending, and ALTER TABLE refuses a table with pending trigger events
-- (55006). Run those checks now; this transaction is this migration's own.
SET CONSTRAINTS public.folder_audit, public.folder_integrity, public.personal_root_owner IMMEDIATE;
ALTER TABLE public.folders ENABLE TRIGGER area_slot_guard;
ALTER TABLE public.folders
  DROP CONSTRAINT folders_slot_check,
  ADD CONSTRAINT folders_slot_check CHECK (slot IS NULL OR slot IN ('public-root','public-assets','public-templates','public-examples','public-catalog','public-projects','public-products')),
  DROP CONSTRAINT folders_slot_name,
  ADD CONSTRAINT folders_slot_name CHECK (slot IS NULL OR name=CASE slot WHEN 'public-root' THEN 'Public' WHEN 'public-assets' THEN 'Assets' WHEN 'public-templates' THEN 'Templates' WHEN 'public-examples' THEN 'Examples' WHEN 'public-catalog' THEN 'Catalog' WHEN 'public-projects' THEN 'Projects' WHEN 'public-products' THEN 'Products' END);
