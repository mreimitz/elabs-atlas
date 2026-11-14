-- Free-form Personal (DG-297, owner decision 2026-11-01): a Personal area
-- has no fixed folders any more. Every folder that carries a Personal slot
-- (personal-diagrams, personal-documents, personal-components,
-- personal-catalog; migrations 019, 022 and 036) becomes an ordinary
-- folder: its slot is cleared and nothing else changes. The folder keeps its
-- id, name, parent, access mode, owners, grants, contents and history, so no
-- link, embed, comment, publication or document moves; afterwards its owner
-- may rename, move and delete it like any folder. The slot checks admit only
-- the Public slots from now on, so no Personal slot can come back. Public
-- slots are untouched. Checksums 001-058 are unchanged.
LOCK TABLE public.folders, public.folder_owners, public.folder_grants, public.audit IN SHARE ROW EXCLUSIVE MODE;
-- Each released folder is one audited folder change, as the runtime makes
-- one: its version advances by one (folder_version) with one
-- 'folder.area.release' audit row at that version (folder_audit), acted by
-- the owner of the Personal area it lies in. Releasing a slot changes what
-- may be done to the folder, so each one emits one 'folder.policy.changed'
-- event, and the policy epoch advances once. The area-slot guard keeps a
-- slot permanent for the runtime; it is suspended for this one statement
-- only, inside the migration's transaction. No name or parent changes, so
-- folder_times leaves updated_at as it was.
ALTER TABLE public.folders DISABLE TRIGGER area_slot_guard;
DO $$
DECLARE
  released int;
  request constant text := 'migration-059-free-form-personal';
BEGIN
  CREATE TEMPORARY TABLE released_personal_slots ON COMMIT DROP AS
    SELECT f.id, f.slot AS old_slot, f.version+1 AS version, r.personal_owner_id AS owner_id
      FROM public.folders f JOIN public.folders r ON r.id=f.parent_id
      WHERE r.personal_owner_id IS NOT NULL
        AND f.slot IN ('personal-diagrams','personal-documents','personal-components','personal-catalog');
  UPDATE public.folders f SET slot=NULL, version=x.version
    FROM released_personal_slots x WHERE x.id=f.id;
  -- A Personal slot outside a Personal root never existed (the area-slot
  -- guard refused one); one left now would be refused by the new check.
  IF EXISTS(SELECT 1 FROM public.folders WHERE slot LIKE 'personal-%') THEN
    RAISE EXCEPTION 'personal slot outside a Personal root' USING ERRCODE='23514';
  END IF;
  SELECT count(*) INTO released FROM released_personal_slots;
  IF released = 0 THEN RETURN; END IF;
  INSERT INTO public.audit(id,actor_id,action,resource_id,resource_version,request_id,details)
    SELECT gen_random_uuid(), x.owner_id, 'folder.area.release', x.id, x.version, request,
      jsonb_build_object('slot', x.old_slot, 'from', 'migration-059')
    FROM released_personal_slots x ORDER BY x.id;
  -- One policy change, as one transaction makes it.
  UPDATE public.policy_state SET epoch=epoch+1 WHERE singleton=true;
  WITH clock AS (
    UPDATE public.event_clock SET sequence=sequence+released WHERE singleton=true RETURNING sequence
  )
  INSERT INTO public.event_outbox(sequence,id,type,resource_id,request_id)
    SELECT clock.sequence - released + u.ord, gen_random_uuid(), 'folder.policy.changed', u.id, request
    FROM clock, (SELECT x.id, row_number() OVER (ORDER BY x.id) AS ord FROM released_personal_slots x) AS u;
END $$;
-- The release wrote folder rows, so the deferred folder checks have events
-- pending, and ALTER TABLE refuses a table with pending trigger events
-- (55006). Run those checks now; this transaction is this migration's own.
SET CONSTRAINTS public.folder_audit, public.folder_integrity, public.personal_root_owner IMMEDIATE;
ALTER TABLE public.folders ENABLE TRIGGER area_slot_guard;
ALTER TABLE public.folders
  DROP CONSTRAINT folders_slot_check,
  ADD CONSTRAINT folders_slot_check CHECK (slot IS NULL OR slot IN ('public-root','public-diagrams','public-documents','public-components','public-templates','public-examples','public-catalog','public-projects','public-products')),
  DROP CONSTRAINT folders_slot_name,
  ADD CONSTRAINT folders_slot_name CHECK (slot IS NULL OR name=CASE slot WHEN 'public-root' THEN 'Public' WHEN 'public-diagrams' THEN 'Diagrams' WHEN 'public-documents' THEN 'Documents' WHEN 'public-components' THEN 'Components' WHEN 'public-templates' THEN 'Templates' WHEN 'public-examples' THEN 'Examples' WHEN 'public-catalog' THEN 'Catalog' WHEN 'public-projects' THEN 'Projects' WHEN 'public-products' THEN 'Products' END);
