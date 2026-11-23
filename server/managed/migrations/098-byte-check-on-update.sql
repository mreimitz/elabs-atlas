-- Byte check on update approvals into Public (DG-437). Migration 097
-- compares a created revision's bytes with the submitted ones only when the
-- approval creates a new Public document (a target folder is set). An
-- approval that updates an existing Public document instead appends the
-- revision it publishes to that document (the proposal's approved revision:
-- an update from its Personal original or a private copy, `appendSwitched`;
-- an update published along on top of a newer publication, `updatedAlong`;
-- a stale proposal's merge), or publishes again, with its parts, a Public
-- document's current revision as a new one (`resealIn`), and the database
-- checked only who wrote that revision, against which publication and in
-- which transaction, not its bytes.
--
-- The approval check therefore now also requires that the revision such an
-- approval publishes (the stored revision) has the bytes of the revision it
-- was approved from (the basis) with nothing changed but:
--
-- - a `ws/<id>` reference to a document the basis pins swapped for one to
--   the Public document it was published as (`documents.published_as`), or
--   back, the id in any case (both texts are compared with each such pair
--   written as the pinned document's lower-case id; the service compares
--   the same way, `checkedUpdate`); and
-- - for a Markdown document (kind `doc`), heading ids inserted, under the
--   line rule of migration 097 (the same two patterns).
--
-- Stored revision and basis:
--
-- - A proposal with an approved revision: that revision. Its basis is the
--   approver's save of the merged text (`approve`, DG-315) when that save
--   is the approved revision's parent, written by the approver in this
--   transaction, the proposal was submitted in an earlier one and is stale
--   (the publication before this one is not its expected publication); the
--   submission is then not a basis. Otherwise the submitted revision. A
--   database function cannot recompute a merge, so a merged approval's
--   published bytes are held to the approver's saved merge; the merge
--   itself is the content services' prepared save.
-- - A proposal with a resealed revision (`proposals.resealed_revision_id`,
--   new here, set only by `resealIn`): the submitted revision, which must be
--   of the target, written in this transaction on top of the resealed
--   revision, which must be the revision of the proposal's expected
--   publication of the target. The basis is the resealed revision.
-- - Any other proposal (a folder proposal, a server publication,
--   `publishServerRevision`, whose text the server rewrites): not compared
--   here, as before.
--
-- The new column is NULL on every existing proposal, never set together
-- with an approved revision, references a revision of the target document,
-- and is fixed once written. It only adds a check: a proposal without it is
-- checked as before. Everything else is unchanged from migration 097. The
-- patterns of the heading rule are E'' literals with doubled backslashes;
-- the reference pattern has no backslash; so both mean the same whatever
-- standard_conforming_strings is when this runs. The rewrite of each pinned
-- pair is two regexp_replace calls over the two texts, a pair per pinned
-- document with a Public copy, bounded by the size limit of a revision.
ALTER TABLE public.proposals
  ADD COLUMN resealed_revision_id uuid,
  ADD CONSTRAINT proposal_resealed_revision FOREIGN KEY(target_document_id,resealed_revision_id) REFERENCES public.revisions(document_id,id),
  ADD CONSTRAINT proposal_resealed_shape CHECK(resealed_revision_id IS NULL OR (target_document_id IS NOT NULL AND submitted_document_id=target_document_id AND approved_revision_id IS NULL AND resealed_revision_id<>submitted_revision_id));
CREATE FUNCTION public.guard_proposal_reseal() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.resealed_revision_id IS DISTINCT FROM OLD.resealed_revision_id THEN RAISE EXCEPTION 'proposal snapshot immutable' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_proposal_reseal() FROM PUBLIC;
CREATE TRIGGER proposal_reseal_snapshot BEFORE UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.guard_proposal_reseal();
CREATE OR REPLACE FUNCTION public.check_review_publication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE pid uuid; q record; v_stored_id uuid; v_basis_id uuid; b record; v_stored text; v_approved text; pair record; v_pattern text; BEGIN
 IF TG_TABLE_NAME='proposals' THEN
  IF NEW.status<>'approved' THEN RETURN NULL; END IF; pid:=NEW.id;
 ELSE pid:=NEW.proposal_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.publications pub JOIN public.proposals p ON p.id=pub.proposal_id JOIN public.review_approval_receipts receipt ON receipt.proposal_id=p.id AND receipt.proposal_version=p.version AND receipt.approver_id=p.decision_actor_id WHERE p.id=pid AND p.status='approved' AND p.decision_actor_id=pub.approver_id AND (pub.document_id,pub.revision_document_id,pub.revision_id,pub.author_id)=(p.publication_document_id,p.publication_revision_document_id,p.publication_revision_id,p.author_id)
  AND (p.target_folder_id IS NULL OR (pub.number=1 AND EXISTS(SELECT 1 FROM public.documents created JOIN public.documents submitted ON submitted.id=p.submitted_document_id JOIN public.revisions cr ON cr.id=p.created_revision_id AND cr.document_id=created.id JOIN public.revisions sr ON sr.id=p.submitted_revision_id AND sr.document_id=submitted.id WHERE created.id=p.created_document_id AND created.folder_id=p.target_folder_id AND created.kind=submitted.kind AND created.visibility='shared' AND created.owner_id=p.author_id AND cr.parent_revision_id IS NULL AND cr.review_base_publication_id IS NULL
   AND (cr.content_hash=sr.content_hash
   OR (created.kind='doc' AND NOT EXISTS(SELECT 1 FROM unnest(string_to_array(convert_from(cr.source_bytes,'UTF8'),E'\n')) WITH ORDINALITY c(line,n) FULL JOIN unnest(string_to_array(convert_from(sr.source_bytes,'UTF8'),E'\n')) WITH ORDINALITY s(line,n) ON s.n=c.n
    WHERE c.line IS NULL OR s.line IS NULL OR (c.line<>s.line AND (s.line ~ E'\\{#[^{}\\r\\n]*\\}(?=([ \\t]+#+)?[ \\t]*\\r?$)' OR regexp_replace(c.line,E' \\{#s-[a-z0-9]{3,8}\\}(?=([ \\t]+#+)?[ \\t]*\\r?$)','')<>s.line))))
   OR (
    EXISTS(SELECT 1 FROM public.revision_dependencies sd JOIN public.documents part ON part.id=sd.document_id JOIN public.revision_dependencies cd ON cd.revision_id=cr.id AND cd.document_id=part.published_as WHERE sd.revision_id=sr.id)
    AND NOT EXISTS(SELECT 1 FROM public.revision_dependencies cd WHERE cd.revision_id=cr.id AND NOT EXISTS(SELECT 1 FROM public.revision_dependencies sd JOIN public.documents part ON part.id=sd.document_id WHERE sd.revision_id=sr.id AND (sd.document_id=cd.document_id OR part.published_as=cd.document_id))))))))
  AND (p.approved_revision_id IS NULL OR EXISTS(SELECT 1 FROM public.revisions ar WHERE ar.id=p.approved_revision_id AND ar.document_id=p.target_document_id AND ar.review_target_id=p.target_document_id AND ar.actor_id=p.author_id AND ar.review_base_publication_id IS NOT DISTINCT FROM p.expected_publication_id AND ar.creation_xid=pg_current_xact_id())))
 THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514'; END IF;

 SELECT p.submitted_revision_id, p.approved_revision_id, p.resealed_revision_id, p.target_document_id, p.decision_actor_id, p.expected_publication_id, p.creation_xid, t.kind, pub.number INTO q
  FROM public.proposals p JOIN public.publications pub ON pub.proposal_id=p.id JOIN public.documents t ON t.id=p.target_document_id WHERE p.id=pid;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF q.approved_revision_id IS NOT NULL THEN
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
 IF v_stored=v_approved OR (q.kind='doc' AND NOT EXISTS(SELECT 1 FROM unnest(string_to_array(v_stored,E'\n')) WITH ORDINALITY c(line,n) FULL JOIN unnest(string_to_array(v_approved,E'\n')) WITH ORDINALITY s(line,n) ON s.n=c.n
   WHERE c.line IS NULL OR s.line IS NULL OR (c.line<>s.line AND (s.line ~ E'\\{#[^{}\\r\\n]*\\}(?=([ \\t]+#+)?[ \\t]*\\r?$)' OR regexp_replace(c.line,E' \\{#s-[a-z0-9]{3,8}\\}(?=([ \\t]+#+)?[ \\t]*\\r?$)','')<>s.line)))) THEN RETURN NULL; END IF;
 RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514';
END $$;
REVOKE ALL ON FUNCTION public.check_review_publication() FROM PUBLIC;
