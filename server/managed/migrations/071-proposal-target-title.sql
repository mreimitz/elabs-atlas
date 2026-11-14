-- A suggestion made from a Personal copy keeps the Public document's title
-- (DG-315, owner decisions 2026-11-04/05). The copy is named "<title> (copy)",
-- and the publication's title comes from the proposal's captured title, so
-- capturing the copy's title renamed the Public document for its readers.
-- The capture may now record either the submitted document's title (as
-- before) or, for a change to an existing document, that document's title.
-- Everything else the trigger checks is unchanged.
CREATE OR REPLACE FUNCTION public.insert_proposal_display() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.status<>'recorded' OR NOT EXISTS(SELECT 1 FROM public.proposals WHERE id=NEW.proposal_id AND creation_xid=pg_current_xact_id()) OR EXISTS(SELECT 1 FROM public.proposal_manifest_seals WHERE proposal_id=NEW.proposal_id) OR NOT EXISTS(SELECT 1 FROM public.proposals p JOIN public.documents d ON d.id=p.submitted_document_id LEFT JOIN public.documents target ON target.id=p.target_document_id WHERE p.id=NEW.proposal_id AND (d.title=NEW.submitted_title OR target.title=NEW.submitted_title)) THEN RAISE EXCEPTION 'proposal display sealed or capture mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.insert_proposal_display() FROM PUBLIC;
