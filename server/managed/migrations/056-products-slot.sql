-- The Products section of Public (DG-256, RS-22 contract §5 and §13): the
-- Public root gains a permanent Products child (slot public-products, named
-- Products), its seventh, after Catalog and Projects. It holds product
-- folders (a folder whose one profile file is a document of kind 'product',
-- migration 057) and groups (any other folder below it); it has no Personal
-- counterpart, since a Personal product is drafted below Personal ›
-- Documents. This migration also creates the folder for the Public root if
-- it exists, so nobody waits for an administrator's visit. No document
-- moves. Checksums 001-055 are unchanged.
LOCK TABLE public.folders, public.folder_owners, public.folder_grants, public.audit IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.folders
  DROP CONSTRAINT folders_slot_check,
  ADD CONSTRAINT folders_slot_check CHECK (slot IS NULL OR slot IN ('public-root','public-diagrams','public-documents','public-components','public-templates','public-examples','public-catalog','public-projects','public-products','personal-diagrams','personal-documents','personal-components','personal-catalog')),
  DROP CONSTRAINT folders_slot_name,
  ADD CONSTRAINT folders_slot_name CHECK (slot IS NULL OR name=CASE slot WHEN 'public-root' THEN 'Public' WHEN 'public-diagrams' THEN 'Diagrams' WHEN 'personal-diagrams' THEN 'Diagrams' WHEN 'public-documents' THEN 'Documents' WHEN 'personal-documents' THEN 'Documents' WHEN 'public-components' THEN 'Components' WHEN 'personal-components' THEN 'Components' WHEN 'public-templates' THEN 'Templates' WHEN 'public-examples' THEN 'Examples' WHEN 'public-catalog' THEN 'Catalog' WHEN 'personal-catalog' THEN 'Catalog' WHEN 'public-projects' THEN 'Projects' WHEN 'public-products' THEN 'Products' END);
-- The new folder is shaped as the runtime's own provisioning makes a fixed
-- child (folder-services.mjs ensureFixedChildren), exactly as migrations 036
-- and 047 made Public/Documents and Public/Projects: inherited, carrying its slot and fixed name, with
-- the owners of Public/Diagrams (else of the Public root) as explicit owners
-- holding the matching user folder-owner grants and no other grant, one
-- 'folder.area.create' audit row at version 1 and one 'folder.policy.changed'
-- event. The audit actor is the first owner by id. The area-slot, owner,
-- integrity, version and time triggers all run.
DO $$
DECLARE
  area record;
  folder uuid;
  actor uuid;
  request constant text := 'migration-056-products-slot';
BEGIN
  SELECT r.id,
    COALESCE((SELECT d.id FROM public.folders d WHERE d.parent_id=r.id AND d.slot='public-diagrams'), r.id) AS model
    INTO area
    FROM public.folders r WHERE r.slot='public-root';
  IF area.id IS NULL THEN RETURN; END IF;
  IF EXISTS(SELECT 1 FROM public.folders c WHERE c.parent_id=area.id AND c.slot='public-products') THEN RETURN; END IF;
  folder := gen_random_uuid();
  INSERT INTO public.folders(id,parent_id,name,access_mode,policy_revision,slot)
    VALUES(folder,area.id,'Products','inherited',gen_random_uuid(),'public-products');
  INSERT INTO public.folder_owners(folder_id,subject_id)
    SELECT folder, o.subject_id FROM public.folder_owners o WHERE o.folder_id=area.model;
  INSERT INTO public.folder_grants(id,folder_id,tenant_id,principal_type,object_id,role)
    SELECT gen_random_uuid(), folder, s.tenant_id, 'user', s.object_id, 'folder-owner'
    FROM public.folder_owners o JOIN public.subjects s ON s.id=o.subject_id
    WHERE o.folder_id=folder;
  SELECT o.subject_id INTO actor FROM public.folder_owners o WHERE o.folder_id=folder ORDER BY o.subject_id LIMIT 1;
  IF actor IS NULL THEN RAISE EXCEPTION 'area folder needs an owner' USING ERRCODE='23514'; END IF;
  INSERT INTO public.audit(id,actor_id,action,resource_id,resource_version,request_id,details)
    VALUES(gen_random_uuid(), actor, 'folder.area.create', folder, 1, request,
      jsonb_build_object('slot', 'public-products', 'from', 'migration-056'));
  -- One policy change, as one provisioning transaction makes it.
  UPDATE public.policy_state SET epoch=epoch+1 WHERE singleton=true;
  WITH clock AS (
    UPDATE public.event_clock SET sequence=sequence+1 WHERE singleton=true RETURNING sequence
  )
  INSERT INTO public.event_outbox(sequence,id,type,resource_id,request_id)
    SELECT clock.sequence, gen_random_uuid(), 'folder.policy.changed', folder, request FROM clock;
END $$;
