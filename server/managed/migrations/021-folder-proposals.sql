-- Proposals into a folder (DG-128, owner decision 2026-10-10). Additive: a
-- proposal targets either an existing shared document, as before, or a folder,
-- where approval creates the shared document with its revision 1 and
-- publication 1. Every existing proposal keeps its target document and NULL in
-- every new column; every existing document keeps published_as NULL;
-- checksums 001-020 are unchanged.
LOCK TABLE public.documents, public.revisions, public.proposals, public.publications IN SHARE ROW EXCLUSIVE MODE;
-- Exactly one target. A folder proposal has no expected publication (there is
-- no document to be stale against); its approval records the document it
-- created, once, and nothing else may. The target folder has no foreign key:
-- an empty folder is deleted outright, and a proposal keeps the id of a
-- deleted target folder, which the services then refuse as a stale target.
-- The display trigger below proves the folder and its owner at submission.
ALTER TABLE public.proposals
  ALTER COLUMN target_document_id DROP NOT NULL,
  ADD COLUMN target_folder_id uuid,
  ADD COLUMN created_document_id uuid UNIQUE REFERENCES public.documents(id),
  ADD COLUMN created_revision_id uuid,
  ADD CONSTRAINT proposal_one_target CHECK((target_document_id IS NULL)<>(target_folder_id IS NULL)),
  ADD CONSTRAINT proposal_folder_unbased CHECK(target_folder_id IS NULL OR expected_publication_id IS NULL),
  ADD CONSTRAINT proposal_created_pair CHECK((created_document_id IS NULL)=(created_revision_id IS NULL)),
  ADD CONSTRAINT proposal_created_shape CHECK(created_document_id IS NULL OR (target_folder_id IS NOT NULL AND status='approved')),
  ADD CONSTRAINT proposal_created_revision FOREIGN KEY(created_document_id,created_revision_id) REFERENCES public.revisions(document_id,id),
  ADD CONSTRAINT proposal_submitted_revision FOREIGN KEY(submitted_document_id,submitted_revision_id) REFERENCES public.revisions(document_id,id);
-- What the proposal's publication must be: the target document and the
-- submitted revision, or for a folder proposal the created document and its
-- own revision 1. The publication's foreign key moves onto these, so it stays
-- structural for both shapes; for every existing row they equal the columns
-- the old key used.
ALTER TABLE public.proposals
  ADD COLUMN publication_document_id uuid GENERATED ALWAYS AS (COALESCE(target_document_id,created_document_id)) STORED,
  ADD COLUMN publication_revision_document_id uuid GENERATED ALWAYS AS (CASE WHEN target_document_id IS NULL THEN created_document_id ELSE submitted_document_id END) STORED,
  ADD COLUMN publication_revision_id uuid GENERATED ALWAYS AS (CASE WHEN target_document_id IS NULL THEN created_revision_id ELSE submitted_revision_id END) STORED,
  ADD CONSTRAINT proposal_publication_source UNIQUE(id,publication_document_id,publication_revision_document_id,publication_revision_id);
DO $$ DECLARE fk name; BEGIN
 SELECT c.conname INTO STRICT fk FROM pg_catalog.pg_constraint c WHERE c.conrelid='public.publications'::regclass AND c.confrelid='public.proposals'::regclass AND c.contype='f' AND c.conkey=ARRAY(SELECT a.attnum FROM unnest(ARRAY['proposal_id','document_id','revision_document_id','revision_id']) WITH ORDINALITY n(col,i) JOIN pg_catalog.pg_attribute a ON a.attrelid='public.publications'::regclass AND a.attname=n.col ORDER BY n.i)::int2[];
 EXECUTE format('ALTER TABLE public.publications DROP CONSTRAINT %I',fk);
END $$;
ALTER TABLE public.publications ADD CONSTRAINT publication_reviewed_source FOREIGN KEY(proposal_id,document_id,revision_document_id,revision_id) REFERENCES public.proposals(id,publication_document_id,publication_revision_document_id,publication_revision_id);
-- One open proposal per submitted document and target folder.
CREATE UNIQUE INDEX proposals_open_folder ON public.proposals(submitted_document_id,target_folder_id) WHERE target_folder_id IS NOT NULL AND status='submitted';
CREATE INDEX proposals_target_folder ON public.proposals(target_folder_id,status,id) WHERE target_folder_id IS NOT NULL;
-- The document a folder proposal's approval created from this one. Written
-- once, by that approval; afterwards this document's new revisions are
-- reviewed against the created document, so a later change proposal from it
-- targets that document.
ALTER TABLE public.documents
  ADD COLUMN published_as uuid REFERENCES public.documents(id),
  ADD CONSTRAINT document_published_as_other CHECK(published_as IS NULL OR published_as<>id);
CREATE INDEX documents_published_as ON public.documents(published_as) WHERE published_as IS NOT NULL;
CREATE FUNCTION public.guard_document_published_as() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.published_as IS NOT NULL THEN RAISE EXCEPTION 'publication link written by approval only' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.published_as IS NOT DISTINCT FROM OLD.published_as THEN RETURN NEW; END IF;
 IF OLD.published_as IS NOT NULL OR NEW.visibility<>'shared' OR EXISTS(SELECT 1 FROM public.copy_origins o WHERE o.document_id=NEW.id) OR NOT EXISTS(SELECT 1 FROM public.proposals p JOIN public.publications pub ON pub.proposal_id=p.id AND pub.document_id=p.created_document_id WHERE p.submitted_document_id=NEW.id AND p.created_document_id=NEW.published_as AND p.status='approved') THEN
  RAISE EXCEPTION 'publication link written once by approval' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
CREATE TRIGGER document_published_as BEFORE INSERT OR UPDATE ON public.documents FOR EACH ROW EXECUTE FUNCTION public.guard_document_published_as();
-- A revision is reviewed against its copy source, else the document it was
-- published as, else its own document.
CREATE OR REPLACE FUNCTION public.check_revision_target() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE target uuid; BEGIN
 SELECT COALESCE(o.source_document_id,d.published_as,d.id) INTO target FROM public.documents d LEFT JOIN public.copy_origins o ON o.document_id=d.id WHERE d.id=NEW.document_id;
 IF target IS DISTINCT FROM NEW.review_target_id THEN RAISE EXCEPTION 'revision review target mismatch' USING ERRCODE='23514'; END IF;
 IF NOT NEW.valid AND EXISTS(SELECT 1 FROM public.documents WHERE id=NEW.document_id AND visibility='shared') THEN RAISE EXCEPTION 'invalid shared revision' USING ERRCODE='23514'; END IF;
 RETURN NULL; END $$;
-- A folder proposal submits a revision reviewed against its own document: a
-- copy or an already published document proposes to its target document.
CREATE OR REPLACE FUNCTION public.check_proposal_base() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.target_folder_id IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM public.revisions WHERE id=NEW.submitted_revision_id AND document_id=NEW.submitted_document_id AND review_target_id=NEW.submitted_document_id) THEN RAISE EXCEPTION 'folder proposal needs an unlinked revision' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.revisions WHERE id=NEW.submitted_revision_id AND review_base_publication_id IS NOT DISTINCT FROM NEW.expected_publication_id) THEN RAISE EXCEPTION 'proposal revision base mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
-- Display identity for both shapes; a folder's tenant is its owners' tenant.
CREATE OR REPLACE FUNCTION public.check_proposal_display() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE pid uuid; BEGIN
 IF TG_TABLE_NAME='proposals' THEN pid:=NEW.id; ELSE pid:=NEW.proposal_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.proposal_display_metadata m JOIN public.proposals p ON p.id=m.proposal_id JOIN public.documents target ON target.id=p.target_document_id JOIN public.documents submitted ON submitted.id=p.submitted_document_id JOIN public.revisions r ON r.id=p.submitted_revision_id AND r.document_id=submitted.id JOIN public.subjects author ON author.id=p.author_id JOIN public.subjects target_owner ON target_owner.id=target.owner_id JOIN public.subjects submitted_owner ON submitted_owner.id=submitted.owner_id WHERE p.id=pid AND m.status='recorded' AND m.submitted_kind=target.kind AND m.submitted_kind=submitted.kind AND r.actor_id=p.author_id AND r.review_target_id=target.id AND r.review_base_publication_id IS NOT DISTINCT FROM p.expected_publication_id AND m.tenant_id=author.tenant_id AND m.tenant_id=target_owner.tenant_id AND m.tenant_id=submitted_owner.tenant_id)
  AND NOT EXISTS(SELECT 1 FROM public.proposal_display_metadata m JOIN public.proposals p ON p.id=m.proposal_id JOIN public.documents submitted ON submitted.id=p.submitted_document_id JOIN public.revisions r ON r.id=p.submitted_revision_id AND r.document_id=submitted.id JOIN public.subjects author ON author.id=p.author_id JOIN public.subjects submitted_owner ON submitted_owner.id=submitted.owner_id WHERE p.id=pid AND p.target_folder_id IS NOT NULL AND p.expected_publication_id IS NULL AND m.status='recorded' AND m.submitted_kind=submitted.kind AND r.actor_id=p.author_id AND r.review_target_id=submitted.id AND m.tenant_id=author.tenant_id AND m.tenant_id=submitted_owner.tenant_id AND EXISTS(SELECT 1 FROM public.folder_owners fo JOIN public.subjects folder_owner ON folder_owner.id=fo.subject_id WHERE fo.folder_id=p.target_folder_id AND folder_owner.tenant_id=m.tenant_id))
 THEN RAISE EXCEPTION 'proposal display required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
-- The target folder is part of the immutable snapshot; a folder approval
-- records the document it created, and the decision's tenant comes from the
-- target document's owner or, for a folder, its owners: none may be in
-- another tenant, so a proposal whose folder was deleted can still be
-- withdrawn or rejected (its approval fails on the publication check).
CREATE OR REPLACE FUNCTION public.guard_proposal_snapshot() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'proposal version must advance' USING ERRCODE='23514'; END IF;
 IF (NEW.id,NEW.target_document_id,NEW.target_folder_id,NEW.submitted_document_id,NEW.submitted_revision_id,NEW.expected_publication_id,NEW.author_id,NEW.created_at,NEW.creation_xid,NEW.comment) IS DISTINCT FROM (OLD.id,OLD.target_document_id,OLD.target_folder_id,OLD.submitted_document_id,OLD.submitted_revision_id,OLD.expected_publication_id,OLD.author_id,OLD.created_at,OLD.creation_xid,OLD.comment) THEN RAISE EXCEPTION 'proposal snapshot immutable' USING ERRCODE='23514'; END IF;
 IF OLD.status<>'submitted' OR NEW.status NOT IN('changes-requested','rejected','withdrawn','approved') OR NEW.decision_actor_id IS NULL OR NEW.decision_at IS NULL OR NEW.decision_comment IS NULL OR length(NEW.decision_comment)>4000 OR octet_length(NEW.decision_comment)>16000 THEN RAISE EXCEPTION 'invalid proposal transition' USING ERRCODE='23514'; END IF;
 IF (NEW.target_folder_id IS NOT NULL AND NEW.status='approved') IS DISTINCT FROM (NEW.created_document_id IS NOT NULL) THEN RAISE EXCEPTION 'folder approval records its created document' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.subjects actor JOIN public.subjects author ON author.id=NEW.author_id WHERE actor.id=NEW.decision_actor_id AND actor.tenant_id=author.tenant_id AND (EXISTS(SELECT 1 FROM public.documents target JOIN public.subjects owner ON owner.id=target.owner_id WHERE target.id=NEW.target_document_id AND owner.tenant_id=actor.tenant_id) OR (NEW.target_folder_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.folder_owners fo JOIN public.subjects owner ON owner.id=fo.subject_id WHERE fo.folder_id=NEW.target_folder_id AND owner.tenant_id<>actor.tenant_id)))) THEN RAISE EXCEPTION 'decision tenant mismatch' USING ERRCODE='23514'; END IF;
 IF NEW.status='approved' AND EXISTS(SELECT 1 FROM public.publications WHERE proposal_id=NEW.id) THEN RAISE EXCEPTION 'approval must precede new publication' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
-- The exact approved publication, for both shapes. A folder approval's
-- publication is number 1 of a new shared document in the target folder, of
-- the submitted kind, owned by the approver, whose first revision carries the
-- submitted bytes.
CREATE OR REPLACE FUNCTION public.check_review_publication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE pid uuid; BEGIN
 IF TG_TABLE_NAME='proposals' THEN
  IF NEW.status<>'approved' THEN RETURN NULL; END IF; pid:=NEW.id;
 ELSE pid:=NEW.proposal_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.publications pub JOIN public.proposals p ON p.id=pub.proposal_id JOIN public.review_approval_receipts receipt ON receipt.proposal_id=p.id AND receipt.proposal_version=p.version AND receipt.approver_id=p.decision_actor_id WHERE p.id=pid AND p.status='approved' AND p.decision_actor_id=pub.approver_id AND (pub.document_id,pub.revision_document_id,pub.revision_id,pub.author_id)=(p.publication_document_id,p.publication_revision_document_id,p.publication_revision_id,p.author_id)
  AND (p.target_folder_id IS NULL OR (pub.number=1 AND EXISTS(SELECT 1 FROM public.documents created JOIN public.documents submitted ON submitted.id=p.submitted_document_id JOIN public.revisions cr ON cr.id=p.created_revision_id AND cr.document_id=created.id JOIN public.revisions sr ON sr.id=p.submitted_revision_id AND sr.document_id=submitted.id WHERE created.id=p.created_document_id AND created.folder_id=p.target_folder_id AND created.kind=submitted.kind AND created.visibility='shared' AND created.owner_id=p.decision_actor_id AND cr.parent_revision_id IS NULL AND cr.review_base_publication_id IS NULL AND cr.content_hash=sr.content_hash))))
 THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.guard_document_published_as(),public.check_revision_target(),public.check_proposal_base(),public.check_proposal_display(),public.guard_proposal_snapshot(),public.check_review_publication() FROM PUBLIC;
