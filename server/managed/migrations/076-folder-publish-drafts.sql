-- A private draft may go to Public with its folder (owner decision
-- 2026-11-06): a document its owner wrote or imported into Personal, that
-- was never copied from another document and whose current revision has no
-- errors, is published by a folder publication like a shared one. Its
-- Public copy is an ordinary shared document; the draft itself stays
-- private in Personal and keeps the one-time link to that copy.
--
-- The link guard (021, widened by 037) required the source to be shared.
-- It now also accepts a private source when the link is written by an
-- approved folder publication that created the copy. An editing copy of a
-- Public file (a document with a copy origin) is still refused on every
-- path, and a single-document proposal still needs a shared source.
CREATE OR REPLACE FUNCTION public.guard_document_published_as() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.published_as IS NOT NULL THEN RAISE EXCEPTION 'publication link written by approval only' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.published_as IS NOT DISTINCT FROM OLD.published_as THEN RETURN NEW; END IF;
 IF OLD.published_as IS NOT NULL OR EXISTS(SELECT 1 FROM public.copy_origins o WHERE o.document_id=NEW.id)
  OR (NOT (NEW.visibility='shared' AND EXISTS(SELECT 1 FROM public.proposals p JOIN public.publications pub ON pub.proposal_id=p.id AND pub.document_id=p.created_document_id WHERE p.submitted_document_id=NEW.id AND p.created_document_id=NEW.published_as AND p.status='approved'))
   AND NOT (NEW.visibility IN ('shared','private') AND EXISTS(SELECT 1 FROM public.folder_publication_items i JOIN public.folder_publications f ON f.id=i.folder_publication_id WHERE i.source_document_id=NEW.id AND i.public_document_id=NEW.published_as AND i.action='create' AND f.status='approved' AND EXISTS(SELECT 1 FROM public.publications pub WHERE pub.document_id=i.public_document_id)))) THEN
  RAISE EXCEPTION 'publication link written once by approval' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.guard_document_published_as() FROM PUBLIC;
