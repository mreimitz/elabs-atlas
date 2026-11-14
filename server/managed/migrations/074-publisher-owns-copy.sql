-- Whoever publishes owns what they published (owner report 2026-11-06, a
-- production defect): when a reviewer approves a person's document into a
-- Public folder, the new Public document now belongs to the person who
-- published it, not to the reviewer who approved it. The same holds for a
-- folder publication: its new Public folders and the new copies in them
-- belong to the person who asked. The owners of the Public folder above
-- keep managing everything below it through the folder's inheritance, as
-- before.
--
-- The approval trigger therefore requires the created document's owner to
-- be the proposal's author instead of its decision actor. Everything else it
-- checks is unchanged from migration 072.
CREATE OR REPLACE FUNCTION public.check_review_publication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE pid uuid; BEGIN
 IF TG_TABLE_NAME='proposals' THEN
  IF NEW.status<>'approved' THEN RETURN NULL; END IF; pid:=NEW.id;
 ELSE pid:=NEW.proposal_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.publications pub JOIN public.proposals p ON p.id=pub.proposal_id JOIN public.review_approval_receipts receipt ON receipt.proposal_id=p.id AND receipt.proposal_version=p.version AND receipt.approver_id=p.decision_actor_id WHERE p.id=pid AND p.status='approved' AND p.decision_actor_id=pub.approver_id AND (pub.document_id,pub.revision_document_id,pub.revision_id,pub.author_id)=(p.publication_document_id,p.publication_revision_document_id,p.publication_revision_id,p.author_id)
  AND (p.target_folder_id IS NULL OR (pub.number=1 AND EXISTS(SELECT 1 FROM public.documents created JOIN public.documents submitted ON submitted.id=p.submitted_document_id JOIN public.revisions cr ON cr.id=p.created_revision_id AND cr.document_id=created.id JOIN public.revisions sr ON sr.id=p.submitted_revision_id AND sr.document_id=submitted.id WHERE created.id=p.created_document_id AND created.folder_id=p.target_folder_id AND created.kind=submitted.kind AND created.visibility='shared' AND created.owner_id=p.author_id AND cr.parent_revision_id IS NULL AND cr.review_base_publication_id IS NULL
   AND (cr.content_hash=sr.content_hash OR (
    EXISTS(SELECT 1 FROM public.revision_dependencies sd JOIN public.documents part ON part.id=sd.document_id JOIN public.revision_dependencies cd ON cd.revision_id=cr.id AND cd.document_id=part.published_as WHERE sd.revision_id=sr.id)
    AND NOT EXISTS(SELECT 1 FROM public.revision_dependencies cd WHERE cd.revision_id=cr.id AND NOT EXISTS(SELECT 1 FROM public.revision_dependencies sd JOIN public.documents part ON part.id=sd.document_id WHERE sd.revision_id=sr.id AND (sd.document_id=cd.document_id OR part.published_as=cd.document_id))))))))
  AND (p.approved_revision_id IS NULL OR EXISTS(SELECT 1 FROM public.revisions ar WHERE ar.id=p.approved_revision_id AND ar.document_id=p.target_document_id AND ar.review_target_id=p.target_document_id AND ar.actor_id=p.author_id AND ar.review_base_publication_id IS NOT DISTINCT FROM p.expected_publication_id AND ar.creation_xid=pg_current_xact_id())))
 THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.check_review_publication() FROM PUBLIC;

-- Hand back what earlier approvals gave the approver (owner decision
-- 2026-11-06: "Hand them back"). A Public document created by an approved
-- proposal into a Public folder, or by an approved folder publication, that
-- still belongs to its approver goes to the person who published it. A copy
-- handed to anyone else since then is left alone, and so is a document in
-- the Trash. A Public folder created by an approved folder publication whose
-- only owner is still its approver goes to the person who asked, unless
-- they are suspended (the runtime refuses a suspended person as a new owner
-- too) or already hold a grant on it. Each change is audited as the
-- approver's, advances the row's version and emits the event the runtime's
-- own owner change emits; the policy epoch advances once.
DO $$
DECLARE
  request constant text := 'migration-074-publisher-owns-copy';
  documents_changed int;
  folders_changed int;
  r record;
BEGIN
  CREATE TEMPORARY TABLE returned_copies ON COMMIT DROP AS
    SELECT DISTINCT ON (d.id) d.id, d.owner_id AS was, x.owner, x.actor, d.version+1 AS version
    FROM public.documents d
    JOIN (
      SELECT p.created_document_id AS id, p.author_id AS owner, p.decision_actor_id AS actor
        FROM public.proposals p
        WHERE p.status='approved' AND p.target_folder_id IS NOT NULL AND p.created_document_id IS NOT NULL
      UNION ALL
      SELECT i.public_document_id, fp.requester_id, fp.decision_actor_id
        FROM public.folder_publication_items i
        JOIN public.folder_publications fp ON fp.id=i.folder_publication_id
        WHERE fp.status='approved' AND i.action='create'
    ) x ON x.id=d.id
    WHERE d.visibility='shared' AND d.deleted_at IS NULL
      AND x.actor IS NOT NULL AND d.owner_id=x.actor AND x.owner<>x.actor
    ORDER BY d.id, x.owner;
  SELECT count(*) INTO documents_changed FROM returned_copies;
  INSERT INTO public.audit(id,actor_id,action,resource_id,resource_version,request_id,details)
    SELECT gen_random_uuid(), c.actor, 'document.owner.manage', c.id, c.version, request,
      jsonb_build_object('ownerId', c.owner, 'was', c.was, 'from', 'migration-074')
    FROM returned_copies c ORDER BY c.id;
  UPDATE public.documents d SET owner_id=c.owner, version=c.version
    FROM returned_copies c WHERE c.id=d.id;

  CREATE TEMPORARY TABLE returned_folders ON COMMIT DROP AS
    SELECT DISTINCT ON (f.id) f.id, fp.requester_id AS owner, fp.decision_actor_id AS actor,
      s.tenant_id, s.object_id AS owner_object, a.object_id AS actor_object, f.version+1 AS version
    FROM public.folder_publication_folders pf
    JOIN public.folder_publications fp ON fp.id=pf.folder_publication_id
    JOIN public.folders f ON f.id=pf.public_folder_id
    JOIN public.subjects s ON s.id=fp.requester_id
    JOIN public.subjects a ON a.id=fp.decision_actor_id
    WHERE fp.status='approved' AND pf.action='create' AND f.deleted_at IS NULL
      AND fp.requester_id<>fp.decision_actor_id AND s.suspended_at IS NULL
      AND s.tenant_id=a.tenant_id
      AND (SELECT array_agg(o.subject_id) FROM public.folder_owners o WHERE o.folder_id=f.id) = ARRAY[fp.decision_actor_id]
      AND NOT EXISTS(SELECT 1 FROM public.folder_grants g WHERE g.folder_id=f.id AND g.principal_type='user' AND g.object_id=s.object_id)
    ORDER BY f.id, fp.decision_at;
  SELECT count(*) INTO folders_changed FROM returned_folders;
  FOR r IN SELECT * FROM returned_folders ORDER BY id LOOP
    DELETE FROM public.folder_grants g
      WHERE g.folder_id=r.id AND g.principal_type='user' AND g.object_id=r.actor_object AND g.role='folder-owner';
    INSERT INTO public.folder_grants(id,folder_id,tenant_id,principal_type,object_id,role)
      VALUES(gen_random_uuid(), r.id, r.tenant_id, 'user', r.owner_object, 'folder-owner');
    DELETE FROM public.folder_owners o WHERE o.folder_id=r.id AND o.subject_id=r.actor;
    INSERT INTO public.folder_owners(folder_id,subject_id) VALUES(r.id, r.owner);
    INSERT INTO public.audit(id,actor_id,action,resource_id,resource_version,request_id,details)
      VALUES(gen_random_uuid(), r.actor, 'folder.manage', r.id, r.version, request,
        jsonb_build_object('ownerIds', jsonb_build_array(r.owner), 'was', jsonb_build_array(r.actor), 'from', 'migration-074'));
    -- An owner change counts as an edit of the folder (migration 031).
    PERFORM set_config('atlas.folder_owners_changed', r.id::text, true);
    UPDATE public.folders SET policy_revision=gen_random_uuid(), version=r.version WHERE id=r.id;
  END LOOP;

  IF documents_changed + folders_changed = 0 THEN RETURN; END IF;
  UPDATE public.policy_state SET epoch=epoch+1 WHERE singleton=true;
  WITH clock AS (
    UPDATE public.event_clock SET sequence=sequence+documents_changed+folders_changed WHERE singleton=true RETURNING sequence
  )
  INSERT INTO public.event_outbox(sequence,id,type,resource_id,request_id)
    SELECT clock.sequence - documents_changed - folders_changed + u.ord, gen_random_uuid(), u.type, u.id, request
    FROM clock, (
      SELECT c.id, c.type, row_number() OVER (ORDER BY c.type, c.id) AS ord FROM (
        SELECT id, 'document.changed' AS type FROM returned_copies
        UNION ALL SELECT id, 'folder.policy.changed' FROM returned_folders
      ) c
    ) AS u;
END $$;
