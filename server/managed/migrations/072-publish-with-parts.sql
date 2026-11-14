-- Publishing a document with its parts (DG-315, owner decision 2026-11-05:
-- whoever publishes anything that contains parts publishes all of it
-- together). The approval of a document proposal into a Public folder may
-- now publish the author's own Personal parts along: each becomes a Public
-- document (an approved folder proposal of the author's, so the part's
-- `published_as` names it), and the created document's text names that
-- Public document instead of the Personal part.
--
-- The created revision may therefore differ from the submitted one, but
-- only by that: it pins at least one Public document that a document the
-- submitted revision pins was published as, and every document it pins is
-- either pinned by the submitted revision or such a Public document. The
-- service checks the text itself (every rewritten reference mapped back
-- gives the submitted bytes) before it writes. In every other case the
-- created revision still carries the submitted revision's exact bytes.
-- Everything else the trigger checks is unchanged from migration 037.
CREATE OR REPLACE FUNCTION public.check_review_publication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE pid uuid; BEGIN
 IF TG_TABLE_NAME='proposals' THEN
  IF NEW.status<>'approved' THEN RETURN NULL; END IF; pid:=NEW.id;
 ELSE pid:=NEW.proposal_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.publications pub JOIN public.proposals p ON p.id=pub.proposal_id JOIN public.review_approval_receipts receipt ON receipt.proposal_id=p.id AND receipt.proposal_version=p.version AND receipt.approver_id=p.decision_actor_id WHERE p.id=pid AND p.status='approved' AND p.decision_actor_id=pub.approver_id AND (pub.document_id,pub.revision_document_id,pub.revision_id,pub.author_id)=(p.publication_document_id,p.publication_revision_document_id,p.publication_revision_id,p.author_id)
  AND (p.target_folder_id IS NULL OR (pub.number=1 AND EXISTS(SELECT 1 FROM public.documents created JOIN public.documents submitted ON submitted.id=p.submitted_document_id JOIN public.revisions cr ON cr.id=p.created_revision_id AND cr.document_id=created.id JOIN public.revisions sr ON sr.id=p.submitted_revision_id AND sr.document_id=submitted.id WHERE created.id=p.created_document_id AND created.folder_id=p.target_folder_id AND created.kind=submitted.kind AND created.visibility='shared' AND created.owner_id=p.decision_actor_id AND cr.parent_revision_id IS NULL AND cr.review_base_publication_id IS NULL
   AND (cr.content_hash=sr.content_hash OR (
    EXISTS(SELECT 1 FROM public.revision_dependencies sd JOIN public.documents part ON part.id=sd.document_id JOIN public.revision_dependencies cd ON cd.revision_id=cr.id AND cd.document_id=part.published_as WHERE sd.revision_id=sr.id)
    AND NOT EXISTS(SELECT 1 FROM public.revision_dependencies cd WHERE cd.revision_id=cr.id AND NOT EXISTS(SELECT 1 FROM public.revision_dependencies sd JOIN public.documents part ON part.id=sd.document_id WHERE sd.revision_id=sr.id AND (sd.document_id=cd.document_id OR part.published_as=cd.document_id))))))))
  AND (p.approved_revision_id IS NULL OR EXISTS(SELECT 1 FROM public.revisions ar WHERE ar.id=p.approved_revision_id AND ar.document_id=p.target_document_id AND ar.review_target_id=p.target_document_id AND ar.actor_id=p.author_id AND ar.review_base_publication_id IS NOT DISTINCT FROM p.expected_publication_id AND ar.creation_xid=pg_current_xact_id())))
 THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.check_review_publication() FROM PUBLIC;
