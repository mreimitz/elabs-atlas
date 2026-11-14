-- Folder publications (DG-181, owner decisions 2026-10-19). A person
-- publishes a whole folder of their Personal area to Public as a copy: one
-- request (or, for an owner of the destination, one direct publication)
-- that is approved or rejected as a whole. Approval creates the Public
-- folders and, for each document, its Public copy through an ordinary
-- self-targeted proposal and publication, in one transaction; the Personal
-- folder stays the draft. A single document of a published folder may
-- still be proposed on its own: its approval may then publish a revision of
-- the target that names the Public copies of its sibling parts
-- (proposals.approved_revision_id below). Additive: three new tables, one
-- nullable column, the two generated publication columns rebuilt with the
-- same values for every existing row, and four triggers replaced in place.
-- Checksums 001-036 are unchanged.
LOCK TABLE public.documents, public.revisions, public.proposals, public.publications IN SHARE ROW EXCLUSIVE MODE;

-- 1. The approved revision of a document proposal (decision 4). NULL for
-- every existing proposal and for every approval that publishes the
-- submitted revision itself. Set once, by the approval, to a revision of
-- the target document that the same approval appended: the submitted bytes
-- with their `ws/` references to folder-published parts switched to those
-- parts' Public copies. The proposal's publication must then be of that
-- revision, so the two generated columns the publication's foreign key
-- uses are rebuilt to name it; for every existing row they keep their
-- values.
ALTER TABLE public.publications DROP CONSTRAINT publication_reviewed_source;
ALTER TABLE public.proposals
  DROP CONSTRAINT proposal_publication_source,
  DROP COLUMN publication_revision_id,
  DROP COLUMN publication_revision_document_id;
ALTER TABLE public.proposals
  ADD COLUMN approved_revision_id uuid,
  ADD CONSTRAINT proposal_approved_revision FOREIGN KEY(target_document_id,approved_revision_id) REFERENCES public.revisions(document_id,id),
  ADD CONSTRAINT proposal_approved_shape CHECK(approved_revision_id IS NULL OR (target_document_id IS NOT NULL AND status='approved' AND approved_revision_id<>submitted_revision_id));
ALTER TABLE public.proposals
  ADD COLUMN publication_revision_document_id uuid GENERATED ALWAYS AS (CASE WHEN target_document_id IS NULL THEN created_document_id WHEN approved_revision_id IS NOT NULL THEN target_document_id ELSE submitted_document_id END) STORED,
  ADD COLUMN publication_revision_id uuid GENERATED ALWAYS AS (CASE WHEN target_document_id IS NULL THEN created_revision_id ELSE COALESCE(approved_revision_id,submitted_revision_id) END) STORED;
ALTER TABLE public.proposals
  ADD CONSTRAINT proposal_publication_source UNIQUE(id,publication_document_id,publication_revision_document_id,publication_revision_id);
ALTER TABLE public.publications ADD CONSTRAINT publication_reviewed_source FOREIGN KEY(proposal_id,document_id,revision_document_id,revision_id) REFERENCES public.proposals(id,publication_document_id,publication_revision_document_id,publication_revision_id);

CREATE OR REPLACE FUNCTION public.guard_proposal_initial() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.status<>'submitted' OR NEW.version<>1 OR NEW.decision_actor_id IS NOT NULL OR NEW.decision_at IS NOT NULL OR NEW.decision_comment IS NOT NULL OR NEW.approved_revision_id IS NOT NULL THEN RAISE EXCEPTION 'initial proposal required' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
-- The approved revision is written by the approval only: a decision that
-- does not approve leaves it NULL (the CHECK above), and nothing changes a
-- decided proposal.
CREATE OR REPLACE FUNCTION public.guard_proposal_snapshot() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'proposal version must advance' USING ERRCODE='23514'; END IF;
 IF (NEW.id,NEW.target_document_id,NEW.target_folder_id,NEW.submitted_document_id,NEW.submitted_revision_id,NEW.expected_publication_id,NEW.author_id,NEW.created_at,NEW.creation_xid,NEW.comment) IS DISTINCT FROM (OLD.id,OLD.target_document_id,OLD.target_folder_id,OLD.submitted_document_id,OLD.submitted_revision_id,OLD.expected_publication_id,OLD.author_id,OLD.created_at,OLD.creation_xid,OLD.comment) THEN RAISE EXCEPTION 'proposal snapshot immutable' USING ERRCODE='23514'; END IF;
 IF OLD.status<>'submitted' OR NEW.status NOT IN('changes-requested','rejected','withdrawn','approved') OR NEW.decision_actor_id IS NULL OR NEW.decision_at IS NULL OR NEW.decision_comment IS NULL OR length(NEW.decision_comment)>4000 OR octet_length(NEW.decision_comment)>16000 THEN RAISE EXCEPTION 'invalid proposal transition' USING ERRCODE='23514'; END IF;
 IF (NEW.target_folder_id IS NOT NULL AND NEW.status='approved') IS DISTINCT FROM (NEW.created_document_id IS NOT NULL) THEN RAISE EXCEPTION 'folder approval records its created document' USING ERRCODE='23514'; END IF;
 IF OLD.approved_revision_id IS NOT NULL THEN RAISE EXCEPTION 'proposal snapshot immutable' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.subjects actor JOIN public.subjects author ON author.id=NEW.author_id WHERE actor.id=NEW.decision_actor_id AND actor.tenant_id=author.tenant_id AND (EXISTS(SELECT 1 FROM public.documents target JOIN public.subjects owner ON owner.id=target.owner_id WHERE target.id=NEW.target_document_id AND owner.tenant_id=actor.tenant_id) OR (NEW.target_folder_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.folder_owners fo JOIN public.subjects owner ON owner.id=fo.subject_id WHERE fo.folder_id=NEW.target_folder_id AND owner.tenant_id<>actor.tenant_id)))) THEN RAISE EXCEPTION 'decision tenant mismatch' USING ERRCODE='23514'; END IF;
 IF NEW.status='approved' AND EXISTS(SELECT 1 FROM public.publications WHERE proposal_id=NEW.id) THEN RAISE EXCEPTION 'approval must precede new publication' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
-- The exact approved publication, for all three shapes. An approved
-- revision is a revision of the target written by the proposal's author,
-- reviewed against the target from the proposal's expected publication, in
-- the approval's own transaction.
CREATE OR REPLACE FUNCTION public.check_review_publication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE pid uuid; BEGIN
 IF TG_TABLE_NAME='proposals' THEN
  IF NEW.status<>'approved' THEN RETURN NULL; END IF; pid:=NEW.id;
 ELSE pid:=NEW.proposal_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.publications pub JOIN public.proposals p ON p.id=pub.proposal_id JOIN public.review_approval_receipts receipt ON receipt.proposal_id=p.id AND receipt.proposal_version=p.version AND receipt.approver_id=p.decision_actor_id WHERE p.id=pid AND p.status='approved' AND p.decision_actor_id=pub.approver_id AND (pub.document_id,pub.revision_document_id,pub.revision_id,pub.author_id)=(p.publication_document_id,p.publication_revision_document_id,p.publication_revision_id,p.author_id)
  AND (p.target_folder_id IS NULL OR (pub.number=1 AND EXISTS(SELECT 1 FROM public.documents created JOIN public.documents submitted ON submitted.id=p.submitted_document_id JOIN public.revisions cr ON cr.id=p.created_revision_id AND cr.document_id=created.id JOIN public.revisions sr ON sr.id=p.submitted_revision_id AND sr.document_id=submitted.id WHERE created.id=p.created_document_id AND created.folder_id=p.target_folder_id AND created.kind=submitted.kind AND created.visibility='shared' AND created.owner_id=p.decision_actor_id AND cr.parent_revision_id IS NULL AND cr.review_base_publication_id IS NULL AND cr.content_hash=sr.content_hash)))
  AND (p.approved_revision_id IS NULL OR EXISTS(SELECT 1 FROM public.revisions ar WHERE ar.id=p.approved_revision_id AND ar.document_id=p.target_document_id AND ar.review_target_id=p.target_document_id AND ar.actor_id=p.author_id AND ar.review_base_publication_id IS NOT DISTINCT FROM p.expected_publication_id AND ar.creation_xid=pg_current_xact_id())))
 THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;

-- 2. A folder publication: the request (mode 'request') or the direct
-- publication of an owner of the destination (mode 'direct', approved by
-- its requester in its creation transaction). The source is a folder of
-- the requester's Personal area; public_folder_id is the folder's Public
-- copy, made by the first approved publication inside
-- destination_folder_id and reused by every later one. Its snapshot (the
-- rows of the two tables below) is written with it and never changes; only
-- the decision columns and the version change, once, from 'submitted'. The
-- folders have no foreign key: an empty folder is deleted outright, and a
-- publication keeps the ids of folders deleted since, which the services
-- then refuse as stale. One open request per source folder.
CREATE TABLE public.folder_publications(
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  mode text NOT NULL CHECK(mode IN('request','direct')),
  status text NOT NULL CHECK(status IN('submitted','approved','rejected','withdrawn')),
  requester_id uuid NOT NULL REFERENCES public.subjects(id),
  source_folder_id uuid NOT NULL,
  destination_folder_id uuid NOT NULL,
  public_folder_id uuid NOT NULL,
  summary text NOT NULL CHECK(length(summary)<=4000 AND octet_length(summary)<=16000),
  version bigint NOT NULL DEFAULT 1 CHECK(version>0),
  decision_actor_id uuid REFERENCES public.subjects(id),
  decision_at timestamptz,
  decision_comment text CHECK(decision_comment IS NULL OR (length(decision_comment)<=4000 AND octet_length(decision_comment)<=16000)),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  creation_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  CHECK(source_folder_id<>public_folder_id AND destination_folder_id<>public_folder_id),
  CHECK((status='submitted')=(decision_actor_id IS NULL) AND (decision_actor_id IS NULL)=(decision_at IS NULL) AND (decision_at IS NULL)=(decision_comment IS NULL)),
  CHECK(mode='request' OR status IN('submitted','approved')),
  CHECK(status<>'withdrawn' OR decision_actor_id=requester_id)
);
CREATE UNIQUE INDEX folder_publications_open ON public.folder_publications(source_folder_id) WHERE status='submitted';
CREATE INDEX folder_publications_source ON public.folder_publications(source_folder_id,status,created_at,id);
CREATE INDEX folder_publications_list ON public.folder_publications(tenant_id,created_at DESC,id DESC);
-- The folders of the snapshot: the source folder (depth 0) and every live
-- subfolder, each with its Public copy, either a folder the publication
-- creates (named as the source folder was) or one an earlier approved
-- publication created.
CREATE TABLE public.folder_publication_folders(
  folder_publication_id uuid NOT NULL REFERENCES public.folder_publications(id),
  source_folder_id uuid NOT NULL,
  public_folder_id uuid NOT NULL,
  public_parent_id uuid NOT NULL,
  action text NOT NULL CHECK(action IN('create','existing')),
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 255),
  depth integer NOT NULL CHECK(depth BETWEEN 0 AND 24),
  PRIMARY KEY(folder_publication_id,source_folder_id),
  UNIQUE(folder_publication_id,public_folder_id),
  CHECK(source_folder_id<>public_folder_id AND public_parent_id<>public_folder_id)
);
-- The documents of the snapshot, in publication order (every part before
-- the documents that name it): the captured revision, its Public copy (a
-- new document id allocated by the request, or the existing copy), what
-- approval does with it, and the hash of the bytes the copy's revision
-- will carry once its references are rewritten.
CREATE TABLE public.folder_publication_items(
  folder_publication_id uuid NOT NULL REFERENCES public.folder_publications(id),
  position integer NOT NULL CHECK(position BETWEEN 0 AND 49),
  source_document_id uuid NOT NULL,
  source_revision_id uuid NOT NULL,
  source_folder_id uuid NOT NULL,
  public_document_id uuid NOT NULL,
  action text NOT NULL CHECK(action IN('create','update','unchanged')),
  kind text NOT NULL CHECK(length(kind) BETWEEN 1 AND 64),
  title text NOT NULL CHECK(length(title) BETWEEN 1 AND 512 AND octet_length(title)<=2048),
  content_hash text NOT NULL CHECK(content_hash ~ '^sha256:[a-f0-9]{64}$'),
  PRIMARY KEY(folder_publication_id,position),
  UNIQUE(folder_publication_id,source_document_id),
  UNIQUE(folder_publication_id,public_document_id),
  CHECK(source_document_id<>public_document_id),
  FOREIGN KEY(source_document_id,source_revision_id) REFERENCES public.revisions(document_id,id),
  FOREIGN KEY(folder_publication_id,source_folder_id) REFERENCES public.folder_publication_folders(folder_publication_id,source_folder_id)
);
CREATE INDEX folder_publication_items_source ON public.folder_publication_items(source_document_id);
CREATE INDEX folder_publication_items_public ON public.folder_publication_items(public_document_id);
CREATE INDEX folder_publication_folders_source ON public.folder_publication_folders(source_folder_id);

-- A new publication is submitted, at version 1, by a requester of its
-- tenant.
CREATE FUNCTION public.guard_folder_publication_initial() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.status<>'submitted' OR NEW.version<>1 OR NEW.decision_actor_id IS NOT NULL OR NEW.creation_xid<>pg_current_xact_id() OR NOT EXISTS(SELECT 1 FROM public.subjects s WHERE s.id=NEW.requester_id AND s.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'initial folder publication required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER folder_publication_initial BEFORE INSERT ON public.folder_publications FOR EACH ROW EXECUTE FUNCTION public.guard_folder_publication_initial();
-- One decision, from 'submitted': the snapshot never changes, the decider
-- is of the tenant, a withdrawal is the requester's and a direct
-- publication is approved by its requester in its creation transaction.
CREATE FUNCTION public.guard_folder_publication_decision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'folder publication version must advance' USING ERRCODE='23514'; END IF;
 IF (NEW.id,NEW.tenant_id,NEW.mode,NEW.requester_id,NEW.source_folder_id,NEW.destination_folder_id,NEW.public_folder_id,NEW.summary,NEW.created_at,NEW.creation_xid) IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.mode,OLD.requester_id,OLD.source_folder_id,OLD.destination_folder_id,OLD.public_folder_id,OLD.summary,OLD.created_at,OLD.creation_xid) THEN RAISE EXCEPTION 'folder publication snapshot immutable' USING ERRCODE='23514'; END IF;
 IF OLD.status<>'submitted' OR NEW.status NOT IN('approved','rejected','withdrawn') THEN RAISE EXCEPTION 'invalid folder publication transition' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.subjects s WHERE s.id=NEW.decision_actor_id AND s.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'decision tenant mismatch' USING ERRCODE='23514'; END IF;
 IF NEW.mode='direct' AND (NEW.decision_actor_id<>NEW.requester_id OR NEW.creation_xid<>pg_current_xact_id()) THEN RAISE EXCEPTION 'direct publication is its requester''s, at once' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER folder_publication_decision BEFORE UPDATE ON public.folder_publications FOR EACH ROW EXECUTE FUNCTION public.guard_folder_publication_decision();
CREATE TRIGGER folder_publication_no_delete BEFORE DELETE ON public.folder_publications FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
-- Every write carries its audit row (as proposals do).
CREATE CONSTRAINT TRIGGER folder_publication_audit AFTER INSERT OR UPDATE ON public.folder_publications DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.require_proposal_audit();
-- At commit of its creation: the snapshot maps the source folder (depth 0)
-- to public_folder_id, every other folder's Public parent is the copy of
-- one of the snapshot's folders, and a direct publication is decided.
CREATE FUNCTION public.check_folder_publication_snapshot() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.mode='direct' AND NOT EXISTS(SELECT 1 FROM public.folder_publications f WHERE f.id=NEW.id AND f.status='approved') THEN RAISE EXCEPTION 'direct publication is approved at once' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.folder_publication_folders m WHERE m.folder_publication_id=NEW.id AND m.depth=0 AND m.source_folder_id=NEW.source_folder_id AND m.public_folder_id=NEW.public_folder_id AND m.public_parent_id=NEW.destination_folder_id)
  OR (SELECT count(*) FROM public.folder_publication_folders m WHERE m.folder_publication_id=NEW.id AND m.depth=0)<>1
  OR EXISTS(SELECT 1 FROM public.folder_publication_folders m WHERE m.folder_publication_id=NEW.id AND m.depth>0 AND NOT EXISTS(SELECT 1 FROM public.folder_publication_folders up WHERE up.folder_publication_id=NEW.id AND up.public_folder_id=m.public_parent_id AND up.depth=m.depth-1))
 THEN RAISE EXCEPTION 'folder publication snapshot incomplete' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER folder_publication_snapshot AFTER INSERT ON public.folder_publications DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_folder_publication_snapshot();
-- At commit of an approval: every Public folder of the snapshot exists in
-- its Public parent, and every document's Public copy is a live shared
-- document that holds a publication of the snapshot's exact bytes; a
-- created copy is linked from its source.
CREATE FUNCTION public.check_folder_publication_outcome() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.status<>'approved' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM public.folder_publication_folders m WHERE m.folder_publication_id=NEW.id AND NOT EXISTS(SELECT 1 FROM public.folders f WHERE f.id=m.public_folder_id AND f.parent_id=m.public_parent_id))
  OR EXISTS(SELECT 1 FROM public.folder_publication_items i WHERE i.folder_publication_id=NEW.id AND NOT EXISTS(SELECT 1 FROM public.documents d JOIN public.publications pub ON pub.document_id=d.id JOIN public.revisions r ON r.id=pub.revision_id WHERE d.id=i.public_document_id AND d.visibility='shared' AND d.deleted_at IS NULL AND d.kind=i.kind AND r.content_hash=i.content_hash))
  OR EXISTS(SELECT 1 FROM public.folder_publication_items i WHERE i.folder_publication_id=NEW.id AND i.action='create' AND NOT EXISTS(SELECT 1 FROM public.documents s WHERE s.id=i.source_document_id AND s.published_as=i.public_document_id))
 THEN RAISE EXCEPTION 'folder publication outcome required in transaction' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER folder_publication_outcome AFTER UPDATE ON public.folder_publications DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_folder_publication_outcome();
-- The snapshot rows are written with their publication, in its creation
-- transaction, and never change.
CREATE FUNCTION public.seal_folder_publication_child() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.folder_publications f WHERE f.id=NEW.folder_publication_id AND f.creation_xid=pg_current_xact_id() AND f.status='submitted') THEN RAISE EXCEPTION 'folder publication snapshot sealed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER sealed_snapshot BEFORE INSERT ON public.folder_publication_folders FOR EACH ROW EXECUTE FUNCTION public.seal_folder_publication_child();
CREATE TRIGGER sealed_snapshot BEFORE INSERT ON public.folder_publication_items FOR EACH ROW EXECUTE FUNCTION public.seal_folder_publication_child();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.folder_publication_folders FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.folder_publication_items FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();

-- 3. The one-time publication link (021) may also be written by an
-- approved folder publication that created the document's Public copy.
CREATE OR REPLACE FUNCTION public.guard_document_published_as() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.published_as IS NOT NULL THEN RAISE EXCEPTION 'publication link written by approval only' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.published_as IS NOT DISTINCT FROM OLD.published_as THEN RETURN NEW; END IF;
 IF OLD.published_as IS NOT NULL OR NEW.visibility<>'shared' OR EXISTS(SELECT 1 FROM public.copy_origins o WHERE o.document_id=NEW.id)
  OR (NOT EXISTS(SELECT 1 FROM public.proposals p JOIN public.publications pub ON pub.proposal_id=p.id AND pub.document_id=p.created_document_id WHERE p.submitted_document_id=NEW.id AND p.created_document_id=NEW.published_as AND p.status='approved')
   AND NOT EXISTS(SELECT 1 FROM public.folder_publication_items i JOIN public.folder_publications f ON f.id=i.folder_publication_id WHERE i.source_document_id=NEW.id AND i.public_document_id=NEW.published_as AND i.action='create' AND f.status='approved' AND EXISTS(SELECT 1 FROM public.publications pub WHERE pub.document_id=i.public_document_id))) THEN
  RAISE EXCEPTION 'publication link written once by approval' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;

REVOKE ALL ON FUNCTION public.guard_proposal_initial(),public.guard_proposal_snapshot(),public.check_review_publication(),public.guard_document_published_as(),public.guard_folder_publication_initial(),public.guard_folder_publication_decision(),public.check_folder_publication_snapshot(),public.check_folder_publication_outcome(),public.seal_folder_publication_child() FROM PUBLIC;
REVOKE ALL ON public.folder_publications, public.folder_publication_folders, public.folder_publication_items FROM PUBLIC;
