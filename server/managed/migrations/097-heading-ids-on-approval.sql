-- Heading ids on single-document approvals into Public (DG-434). Since
-- DG-317 every server write gives each id-less Markdown heading an id, and
-- since DG-425 a folder publication's copies hold them too. A document
-- approved into a Public folder now does as well: the approval writes the
-- submitted bytes with ` {#s-...}` inserted after the text of each heading
-- that had no id (the ids named by the new document's id and the heading,
-- public-copies.mjs `copyHeadingIds`).
--
-- The approval check therefore also accepts a created revision of a
-- Markdown document (kind `doc`) that is the submitted text with heading ids
-- inserted and nothing else, checked line by line: both texts have the same
-- lines (split at a line feed), and each line of the created text is the
-- submitted line, or the submitted line with exactly one ` {#s-` id `}` run
-- removed, where the id is 3 to 8 lower-case letters or digits, only blanks
-- and a closing `#` sequence may follow the run on its line, and the
-- submitted line does not already end so with a `{#...}` of its own (a
-- heading that has an id gets none). Any other changed byte, a removed or
-- changed id, a run in the middle of a line's text, a second id on a line,
-- an added or removed line, or such a change to any other kind is still
-- refused. The service checks more before it
-- writes (`assertRewriteOnly` with `headingIds`: each inserted run is the id
-- of a heading); a database function cannot read Markdown, so this check is
-- the bound the service's own check stays within. Everything else is
-- unchanged from migration 074, including what it checks of a created
-- revision that names the Public documents its parts were published as.
-- The two patterns are E'' literals with doubled backslashes, so they mean
-- the same whatever standard_conforming_strings is when this runs.
CREATE OR REPLACE FUNCTION public.check_review_publication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE pid uuid; BEGIN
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
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.check_review_publication() FROM PUBLIC;
