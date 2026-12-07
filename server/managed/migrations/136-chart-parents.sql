-- rollback: add-only
-- A chart can belong to a document, story or whiteboard (DG-574).
-- documents.parent_document_id names that parent; null (every row so far) is
-- a chart of the library, and every document of another kind.
--
-- An owned chart has no place, owner, visibility or Trash entry of its own:
-- they are its parent's. check_document_parent() compares them when a
-- transaction commits, whichever of the two rows it wrote, so a move, an owner
-- change, a trash or a restore that forgets one of them is refused whole. The
-- time a chart went to the Trash is not compared, only that both are there and
-- through the same folder entry.
--
-- A chart gets its parent when it is created and can only leave it ("Move to
-- library", the column becomes null); it never changes parents and never
-- enters one later. guard_document_parent() says so, and holds the parent's
-- row while a chart is created in it, so a move or a trash of the parent
-- cannot slip in between. A chart owns nothing, so there is one level.
--
-- A person works on a published parent in a private copy, or in the original a
-- Public document was made from. A chart that belongs to that one is published
-- as a chart of the target: documents.published_as names it, written once, as
-- for every other document (guard_document_published_as() gets that third
-- form). The approved text may then name the one chart for the other.
-- check_review_publication() accepts exactly that difference already for the
-- parts a revision pins; a whiteboard pins nothing, so for a whiteboard the
-- pairs are the owned charts it places.
--
-- Existing rows keep their meaning. Older code keeps working: it never sets
-- the column; what it does to a parent alone while the parent owns charts is
-- refused by the check, never half done. Checksums 001-135 are unchanged.
LOCK TABLE public.documents IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.documents
  ADD COLUMN parent_document_id uuid REFERENCES public.documents(id),
  ADD CONSTRAINT document_parent_shape CHECK(parent_document_id IS NULL OR (kind='chart' AND parent_document_id<>id));
CREATE INDEX documents_parent ON public.documents(parent_document_id,id) WHERE parent_document_id IS NOT NULL;

CREATE FUNCTION public.guard_document_parent() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.parent_document_id IS DISTINCT FROM OLD.parent_document_id AND NEW.parent_document_id IS NOT NULL THEN RAISE EXCEPTION 'document parent is set at creation' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.parent_document_id IS NULL THEN RETURN NEW; END IF;
 PERFORM 1 FROM public.documents WHERE id=NEW.parent_document_id FOR SHARE;
 IF NOT EXISTS(SELECT 1 FROM public.documents p WHERE p.id=NEW.parent_document_id AND p.kind IN ('doc','story','whiteboard') AND p.deleted_at IS NULL) THEN RAISE EXCEPTION 'document parent invalid' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER document_parent BEFORE INSERT OR UPDATE OF parent_document_id ON public.documents FOR EACH ROW EXECUTE FUNCTION public.guard_document_parent();

-- Reads the rows as they are at commit, not as this one write left them.
CREATE FUNCTION public.check_document_parent() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.documents c JOIN public.documents p ON p.id=c.parent_document_id
  WHERE (c.id=NEW.id OR c.parent_document_id=NEW.id)
   AND (c.folder_id<>p.folder_id OR c.owner_id<>p.owner_id OR c.visibility<>p.visibility
    OR (c.deleted_at IS NULL)<>(p.deleted_at IS NULL)
    OR c.deleted_with_folder_id IS DISTINCT FROM p.deleted_with_folder_id)) THEN
  RAISE EXCEPTION 'owned chart differs from its parent' USING ERRCODE='23514';
 END IF;
 RETURN NULL; END $$;
CREATE CONSTRAINT TRIGGER document_parent_agrees AFTER INSERT OR UPDATE OF folder_id,owner_id,visibility,deleted_at,deleted_with_folder_id,parent_document_id ON public.documents DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('chart','doc','story','whiteboard')) EXECUTE FUNCTION public.check_document_parent();
REVOKE ALL ON FUNCTION public.guard_document_parent(),public.check_document_parent() FROM PUBLIC;

-- 084's function with the third form: a chart that belongs to a document is
-- published as a chart of the document that one is a copy of or is published as.
CREATE OR REPLACE FUNCTION public.guard_document_published_as() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.published_as IS NOT NULL THEN RAISE EXCEPTION 'publication link written by approval only' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.published_as IS NOT DISTINCT FROM OLD.published_as THEN RETURN NEW; END IF;
 IF OLD.published_as IS NOT NULL OR EXISTS(SELECT 1 FROM public.copy_origins o WHERE o.document_id=NEW.id)
  OR (NOT (NEW.visibility='shared' AND EXISTS(SELECT 1 FROM public.proposals p JOIN public.publications pub ON pub.proposal_id=p.id AND pub.document_id=p.created_document_id WHERE p.submitted_document_id=NEW.id AND p.created_document_id=NEW.published_as AND p.status='approved'))
   AND NOT (NEW.visibility IN ('shared','private') AND EXISTS(SELECT 1 FROM public.folder_publication_items i JOIN public.folder_publications f ON f.id=i.folder_publication_id WHERE i.source_document_id=NEW.id AND i.public_document_id=NEW.published_as AND i.action='create' AND (f.status='approved' OR (f.status='publishing' AND i.position<f.published_count)) AND EXISTS(SELECT 1 FROM public.publications pub WHERE pub.document_id=i.public_document_id)))
   AND NOT (NEW.parent_document_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.documents c JOIN public.documents p ON p.id=NEW.parent_document_id WHERE c.id=NEW.published_as AND c.kind='chart' AND c.visibility='shared' AND c.publication_id IS NOT NULL
    AND c.parent_document_id IS NOT NULL AND c.parent_document_id<>p.id AND (c.parent_document_id=p.published_as OR EXISTS(SELECT 1 FROM public.copy_origins o WHERE o.document_id=p.id AND o.source_document_id=c.parent_document_id))))) THEN
  RAISE EXCEPTION 'publication link written once by approval' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.guard_document_published_as() FROM PUBLIC;

-- 098's function with the pairs a whiteboard places, also for the whiteboard a
-- folder proposal creates: its text is compared below like an approved change.
CREATE OR REPLACE FUNCTION public.check_review_publication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE pid uuid; q record; v_stored_id uuid; v_basis_id uuid; b record; v_stored text; v_approved text; pair record; v_pattern text; BEGIN
 IF TG_TABLE_NAME='proposals' THEN
  IF NEW.status<>'approved' THEN RETURN NULL; END IF; pid:=NEW.id;
 ELSE pid:=NEW.proposal_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.publications pub JOIN public.proposals p ON p.id=pub.proposal_id JOIN public.review_approval_receipts receipt ON receipt.proposal_id=p.id AND receipt.proposal_version=p.version AND receipt.approver_id=p.decision_actor_id WHERE p.id=pid AND p.status='approved' AND p.decision_actor_id=pub.approver_id AND (pub.document_id,pub.revision_document_id,pub.revision_id,pub.author_id)=(p.publication_document_id,p.publication_revision_document_id,p.publication_revision_id,p.author_id)
  AND (p.target_folder_id IS NULL OR (pub.number=1 AND EXISTS(SELECT 1 FROM public.documents created JOIN public.documents submitted ON submitted.id=p.submitted_document_id JOIN public.revisions cr ON cr.id=p.created_revision_id AND cr.document_id=created.id JOIN public.revisions sr ON sr.id=p.submitted_revision_id AND sr.document_id=submitted.id WHERE created.id=p.created_document_id AND created.folder_id=p.target_folder_id AND created.kind=submitted.kind AND created.visibility='shared' AND created.owner_id=p.author_id AND cr.parent_revision_id IS NULL AND cr.review_base_publication_id IS NULL
   AND (cr.content_hash=sr.content_hash OR created.kind='whiteboard'
   OR (created.kind='doc' AND NOT EXISTS(SELECT 1 FROM unnest(string_to_array(convert_from(cr.source_bytes,'UTF8'),E'\n')) WITH ORDINALITY c(line,n) FULL JOIN unnest(string_to_array(convert_from(sr.source_bytes,'UTF8'),E'\n')) WITH ORDINALITY s(line,n) ON s.n=c.n
    WHERE c.line IS NULL OR s.line IS NULL OR (c.line<>s.line AND (s.line ~ E'\\{#[^{}\\r\\n]*\\}(?=([ \\t]+#+)?[ \\t]*\\r?$)' OR regexp_replace(c.line,E' \\{#s-[a-z0-9]{3,8}\\}(?=([ \\t]+#+)?[ \\t]*\\r?$)','')<>s.line))))
   OR (
    EXISTS(SELECT 1 FROM public.revision_dependencies sd JOIN public.documents part ON part.id=sd.document_id JOIN public.revision_dependencies cd ON cd.revision_id=cr.id AND cd.document_id=part.published_as WHERE sd.revision_id=sr.id)
    AND NOT EXISTS(SELECT 1 FROM public.revision_dependencies cd WHERE cd.revision_id=cr.id AND NOT EXISTS(SELECT 1 FROM public.revision_dependencies sd JOIN public.documents part ON part.id=sd.document_id WHERE sd.revision_id=sr.id AND (sd.document_id=cd.document_id OR part.published_as=cd.document_id))))))))
  AND (p.approved_revision_id IS NULL OR EXISTS(SELECT 1 FROM public.revisions ar WHERE ar.id=p.approved_revision_id AND ar.document_id=p.target_document_id AND ar.review_target_id=p.target_document_id AND ar.actor_id=p.author_id AND ar.review_base_publication_id IS NOT DISTINCT FROM p.expected_publication_id AND ar.creation_xid=pg_current_xact_id())))
 THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514'; END IF;

 SELECT p.submitted_revision_id, p.approved_revision_id, p.resealed_revision_id, p.target_document_id, p.created_revision_id, p.decision_actor_id, p.expected_publication_id, p.creation_xid, t.kind, pub.number INTO q
  FROM public.proposals p JOIN public.publications pub ON pub.proposal_id=p.id JOIN public.documents t ON t.id=COALESCE(p.target_document_id,p.created_document_id) WHERE p.id=pid;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF q.target_document_id IS NULL THEN
  IF q.kind<>'whiteboard' THEN RETURN NULL; END IF;
  v_stored_id:=q.created_revision_id; v_basis_id:=q.submitted_revision_id;
 ELSIF q.approved_revision_id IS NOT NULL THEN
  v_stored_id:=q.approved_revision_id;
  SELECT m.id INTO v_basis_id FROM public.revisions ar JOIN public.revisions m ON m.id=ar.parent_revision_id
   WHERE ar.id=q.approved_revision_id AND m.document_id=q.target_document_id AND m.actor_id=q.decision_actor_id AND m.creation_xid=pg_current_xact_id() AND q.creation_xid<>pg_current_xact_id()
    AND (SELECT prev.id FROM public.publications prev WHERE prev.document_id=q.target_document_id AND prev.number=q.number-1) IS DISTINCT FROM q.expected_publication_id;
  IF NOT FOUND THEN v_basis_id:=q.submitted_revision_id; END IF;
 ELSIF q.resealed_revision_id IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM public.publications ep JOIN public.revisions sr ON sr.id=q.submitted_revision_id WHERE ep.id=q.expected_publication_id AND ep.document_id=q.target_document_id AND ep.revision_id=q.resealed_revision_id AND sr.document_id=q.target_document_id AND sr.parent_revision_id=q.resealed_revision_id AND sr.creation_xid=pg_current_xact_id())
  THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514'; END IF;
  v_stored_id:=q.submitted_revision_id; v_basis_id:=q.resealed_revision_id;
 ELSE RETURN NULL; END IF;
 SELECT s.content_hash AS stored_hash, s.source_bytes AS stored_bytes, a.content_hash AS basis_hash, a.source_bytes AS basis_bytes INTO b FROM public.revisions s CROSS JOIN public.revisions a WHERE s.id=v_stored_id AND a.id=v_basis_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514'; END IF;
 IF b.stored_hash=b.basis_hash THEN RETURN NULL; END IF;
 v_stored:=convert_from(b.stored_bytes,'UTF8'); v_approved:=convert_from(b.basis_bytes,'UTF8');
 FOR pair IN SELECT DISTINCT d.id::text AS source, d.published_as::text AS copy FROM public.revision_dependencies bd JOIN public.documents d ON d.id=bd.document_id WHERE bd.revision_id=v_basis_id AND d.published_as IS NOT NULL ORDER BY 1,2 LOOP
  v_pattern:='(?<![A-Za-z0-9_./-])ws/('
   || replace(replace(replace(replace(replace(replace(pair.source,'a','[aA]'),'b','[bB]'),'c','[cC]'),'d','[dD]'),'e','[eE]'),'f','[fF]')
   || '|'
   || replace(replace(replace(replace(replace(replace(pair.copy,'a','[aA]'),'b','[bB]'),'c','[cC]'),'d','[dD]'),'e','[eE]'),'f','[fF]')
   || ')(?![0-9A-Za-z_-])';
  v_stored:=regexp_replace(v_stored,v_pattern,'ws/'||pair.source,'g');
  v_approved:=regexp_replace(v_approved,v_pattern,'ws/'||pair.source,'g');
 END LOOP;
 IF q.kind='whiteboard' THEN
  FOR pair IN SELECT DISTINCT d.id::text AS source, d.published_as::text AS copy FROM public.revisions basis CROSS JOIN LATERAL jsonb_array_elements(COALESCE(basis.whiteboard_placements,'[]'::jsonb)) placed JOIN public.documents d ON d.id::text=placed->>'asset' WHERE basis.id=v_basis_id AND d.published_as IS NOT NULL AND d.parent_document_id IS NOT NULL ORDER BY 1,2 LOOP
   v_pattern:='(?<![0-9A-Za-z_-])('
    || replace(replace(replace(replace(replace(replace(pair.source,'a','[aA]'),'b','[bB]'),'c','[cC]'),'d','[dD]'),'e','[eE]'),'f','[fF]')
    || '|'
    || replace(replace(replace(replace(replace(replace(pair.copy,'a','[aA]'),'b','[bB]'),'c','[cC]'),'d','[dD]'),'e','[eE]'),'f','[fF]')
    || ')(?![0-9A-Za-z_-])';
   v_stored:=regexp_replace(v_stored,v_pattern,pair.source,'g');
   v_approved:=regexp_replace(v_approved,v_pattern,pair.source,'g');
  END LOOP;
 END IF;
 IF v_stored=v_approved OR (q.kind='doc' AND NOT EXISTS(SELECT 1 FROM unnest(string_to_array(v_stored,E'\n')) WITH ORDINALITY c(line,n) FULL JOIN unnest(string_to_array(v_approved,E'\n')) WITH ORDINALITY s(line,n) ON s.n=c.n
   WHERE c.line IS NULL OR s.line IS NULL OR (c.line<>s.line AND (s.line ~ E'\\{#[^{}\\r\\n]*\\}(?=([ \\t]+#+)?[ \\t]*\\r?$)' OR regexp_replace(c.line,E' \\{#s-[a-z0-9]{3,8}\\}(?=([ \\t]+#+)?[ \\t]*\\r?$)','')<>s.line)))) THEN RETURN NULL; END IF;
 RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514';
END $$;
REVOKE ALL ON FUNCTION public.check_review_publication() FROM PUBLIC;
-- The nightly backup records which document a chart belongs to. The same
-- column is in infra/azure/sql/30-backup-role.sql; a database without the
-- atlas_backup role skips it.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='atlas_backup') THEN
  GRANT SELECT (parent_document_id) ON public.documents TO atlas_backup;
 END IF;
END $$;
