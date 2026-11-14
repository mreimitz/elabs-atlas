-- Documents sections in Public and Personal (DG-180, owner decision
-- 2026-10-19, reversing DG-136's "no Documents folder"). The Public root
-- gains a permanent Documents child (slot public-documents) and every
-- Personal root one too (slot personal-documents), both named Documents.
-- This migration also creates them for the Public root and every Personal
-- root that already exist, so nobody waits for an administrator's visit or
-- their own first request. No document moves: documents filed elsewhere
-- stay where they are. Checksums 001-035 are unchanged.
LOCK TABLE public.folders, public.folder_owners, public.folder_grants, public.audit IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.folders
  DROP CONSTRAINT folders_slot_check,
  ADD CONSTRAINT folders_slot_check CHECK (slot IS NULL OR slot IN ('public-root','public-diagrams','public-documents','public-components','public-templates','public-examples','public-catalog','personal-diagrams','personal-documents','personal-components','personal-catalog')),
  DROP CONSTRAINT folders_slot_name,
  ADD CONSTRAINT folders_slot_name CHECK (slot IS NULL OR name=CASE slot WHEN 'public-root' THEN 'Public' WHEN 'public-diagrams' THEN 'Diagrams' WHEN 'personal-diagrams' THEN 'Diagrams' WHEN 'public-documents' THEN 'Documents' WHEN 'personal-documents' THEN 'Documents' WHEN 'public-components' THEN 'Components' WHEN 'personal-components' THEN 'Components' WHEN 'public-templates' THEN 'Templates' WHEN 'public-examples' THEN 'Examples' WHEN 'public-catalog' THEN 'Catalog' WHEN 'personal-catalog' THEN 'Catalog' END);
-- Each new folder is shaped as the runtime's own provisioning makes a fixed
-- child (folder-services.mjs ensureFixedChildren): inherited, carrying its
-- slot and fixed name, with explicit owners holding the matching user
-- folder-owner grants and no other grant (the root carries the readers),
-- one 'folder.area.create' audit row at version 1 and one
-- 'folder.policy.changed' event. A Personal Documents folder is owned by
-- the area's owner. The Public one takes the owners of Public/Diagrams (the
-- administrator who provisioned the area, and any co-owner added there),
-- else of the Public root. The audit actor is the first owner by id. The
-- area-slot, owner, integrity, version and time triggers all run.
DO $$
DECLARE
  area record;
  folder uuid;
  actor uuid;
  created uuid[] := '{}';
  request constant text := 'migration-036-documents-sections';
BEGIN
  FOR area IN
    SELECT r.id, 'public-documents'::text AS slot,
      COALESCE((SELECT d.id FROM public.folders d WHERE d.parent_id=r.id AND d.slot='public-diagrams'), r.id) AS model
    FROM public.folders r WHERE r.slot='public-root'
    UNION ALL
    SELECT r.id, 'personal-documents'::text, NULL::uuid
    FROM public.folders r WHERE r.personal_owner_id IS NOT NULL
    ORDER BY 1
  LOOP
    CONTINUE WHEN EXISTS(SELECT 1 FROM public.folders c WHERE c.parent_id=area.id AND c.slot=area.slot);
    folder := gen_random_uuid();
    INSERT INTO public.folders(id,parent_id,name,access_mode,policy_revision,slot)
      VALUES(folder,area.id,'Documents','inherited',gen_random_uuid(),area.slot);
    IF area.model IS NULL THEN
      INSERT INTO public.folder_owners(folder_id,subject_id)
        SELECT folder, r.personal_owner_id FROM public.folders r WHERE r.id=area.id;
    ELSE
      INSERT INTO public.folder_owners(folder_id,subject_id)
        SELECT folder, o.subject_id FROM public.folder_owners o WHERE o.folder_id=area.model;
    END IF;
    INSERT INTO public.folder_grants(id,folder_id,tenant_id,principal_type,object_id,role)
      SELECT gen_random_uuid(), folder, s.tenant_id, 'user', s.object_id, 'folder-owner'
      FROM public.folder_owners o JOIN public.subjects s ON s.id=o.subject_id
      WHERE o.folder_id=folder;
    SELECT o.subject_id INTO actor FROM public.folder_owners o WHERE o.folder_id=folder ORDER BY o.subject_id LIMIT 1;
    IF actor IS NULL THEN RAISE EXCEPTION 'area folder needs an owner' USING ERRCODE='23514'; END IF;
    INSERT INTO public.audit(id,actor_id,action,resource_id,resource_version,request_id,details)
      VALUES(gen_random_uuid(), actor, 'folder.area.create', folder, 1, request,
        jsonb_build_object('slot', area.slot, 'from', 'migration-036'));
    created := created || folder;
  END LOOP;
  IF cardinality(created) > 0 THEN
    -- One policy change, as one provisioning transaction makes it.
    UPDATE public.policy_state SET epoch=epoch+1 WHERE singleton=true;
    WITH clock AS (
      UPDATE public.event_clock SET sequence=sequence+cardinality(created) WHERE singleton=true RETURNING sequence
    )
    INSERT INTO public.event_outbox(sequence,id,type,resource_id,request_id)
      SELECT clock.sequence - cardinality(created) + u.ord, gen_random_uuid(), 'folder.policy.changed', u.id, request
      FROM clock, unnest(created) WITH ORDINALITY AS u(id, ord);
  END IF;
END $$;
