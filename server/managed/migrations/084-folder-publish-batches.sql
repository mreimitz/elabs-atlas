-- DG-341: publish big folders to Public in batches (owner decision
-- 2026-11-10: "You click Publish once. Atlas publishes batch 1 of N ...
-- done. If a batch fails, the finished batches stay and Publish again
-- resumes from there.").
--
-- Until now a folder publication was published in one transaction, so it
-- was capped at 50 documents and 25 folders. It is now published in ordered
-- batches, each committed in its own transaction: first the snapshot's
-- folders, parents first (in the snapshot's order: depth, then source folder
-- id), then its documents in snapshot position order (every document after
-- the siblings it names). A finished batch stays published.
--
-- * `publishing` (new): the decision is recorded (approver, comment, and
--   for a direct publication its requester) and some batches may be
--   published; `folders_done` folders and the items at positions below
--   `published_count` are. It becomes `approved` once every folder and
--   item is published. Only one submitted or publishing publication exists
--   per source folder.
-- * `stopped` (new): a publishing publication whose rest was withdrawn
--   (`stopped_actor_id`, `stopped_at`): what its finished batches published
--   stays in Public, and the folder can be published again.
-- * `failure_code`, `failure_position`, `failure_at`: why the last batch
--   was rolled back (the next continue retries it; a finished batch clears
--   them).
-- * `batch_count`: how many batches committed.
--
-- The caps become 1000 documents (item positions 0 to 999) and 250 folders
-- (the services' bound; depth stays at most 24).
--
-- Every earlier row keeps its meaning: an approved publication from before
-- this migration has zero counters and reads as completely published, which
-- it is. Nothing existing is rewritten.
ALTER TABLE public.folder_publications
  ADD COLUMN folders_done integer NOT NULL DEFAULT 0,
  ADD COLUMN published_count integer NOT NULL DEFAULT 0,
  ADD COLUMN batch_count integer NOT NULL DEFAULT 0,
  ADD COLUMN failure_code text,
  ADD COLUMN failure_position integer,
  ADD COLUMN failure_at timestamptz,
  ADD COLUMN stopped_actor_id uuid REFERENCES public.subjects(id),
  ADD COLUMN stopped_at timestamptz;

-- The status set and the direct-mode statuses (migration 037's unnamed
-- checks, found by their definition).
DO $$ DECLARE n text; BEGIN
 SELECT conname INTO STRICT n FROM pg_catalog.pg_constraint WHERE conrelid='public.folder_publications'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%''rejected''::text%' AND pg_get_constraintdef(oid) NOT LIKE '%mode%';
 EXECUTE format('ALTER TABLE public.folder_publications DROP CONSTRAINT %I', n);
 SELECT conname INTO STRICT n FROM pg_catalog.pg_constraint WHERE conrelid='public.folder_publications'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%(mode = ''request''::text)%';
 EXECUTE format('ALTER TABLE public.folder_publications DROP CONSTRAINT %I', n);
 SELECT conname INTO STRICT n FROM pg_catalog.pg_constraint WHERE conrelid='public.folder_publication_items'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%position%49%';
 EXECUTE format('ALTER TABLE public.folder_publication_items DROP CONSTRAINT %I', n);
END $$;
ALTER TABLE public.folder_publications
  ADD CONSTRAINT folder_publication_status_known CHECK(status IN('submitted','publishing','approved','rejected','withdrawn','stopped')),
  ADD CONSTRAINT folder_publication_direct_status CHECK(mode='request' OR status IN('submitted','publishing','approved','stopped')),
  ADD CONSTRAINT folder_publication_progress_shape CHECK(
    folders_done BETWEEN 0 AND 250 AND published_count BETWEEN 0 AND 1000 AND batch_count >= 0
    AND (status IN('publishing','approved','stopped') OR (folders_done=0 AND published_count=0 AND batch_count=0))),
  ADD CONSTRAINT folder_publication_failure_shape CHECK(
    (failure_code IS NULL)=(failure_at IS NULL)
    AND (failure_position IS NULL OR (failure_code IS NOT NULL AND failure_position BETWEEN 0 AND 999))
    AND (failure_code IS NULL OR (status IN('publishing','stopped') AND failure_code IN('conflict','locked','project-slug-taken','capacity-exceeded')))),
  ADD CONSTRAINT folder_publication_stop_shape CHECK(
    (status='stopped')=(stopped_actor_id IS NOT NULL) AND (stopped_actor_id IS NULL)=(stopped_at IS NULL));
ALTER TABLE public.folder_publication_items
  ADD CONSTRAINT folder_publication_item_position CHECK(position BETWEEN 0 AND 999);

-- One open (submitted or publishing) publication per source folder.
CREATE UNIQUE INDEX folder_publications_open_or_publishing ON public.folder_publications(source_folder_id) WHERE status IN('submitted','publishing');
DROP INDEX public.folder_publications_open;

-- Transitions. From `submitted`: one decision (approved, publishing,
-- rejected or withdrawn), a direct publication's by its requester in its
-- creation transaction. From `publishing`: the decision stays as recorded;
-- progress only advances (or a failure is recorded or cleared); it ends
-- `approved` or `stopped` (by a person of the tenant). Every other status
-- is final. The snapshot, with its readers, never changes.
CREATE OR REPLACE FUNCTION public.guard_folder_publication_decision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'folder publication version must advance' USING ERRCODE='23514'; END IF;
 IF (NEW.id,NEW.tenant_id,NEW.mode,NEW.requester_id,NEW.source_folder_id,NEW.destination_folder_id,NEW.public_folder_id,NEW.summary,NEW.created_at,NEW.creation_xid,NEW.reader_ids) IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.mode,OLD.requester_id,OLD.source_folder_id,OLD.destination_folder_id,OLD.public_folder_id,OLD.summary,OLD.created_at,OLD.creation_xid,OLD.reader_ids) THEN RAISE EXCEPTION 'folder publication snapshot immutable' USING ERRCODE='23514'; END IF;
 IF NEW.folders_done<OLD.folders_done OR NEW.published_count<OLD.published_count OR NEW.batch_count<OLD.batch_count THEN RAISE EXCEPTION 'folder publication progress only advances' USING ERRCODE='23514'; END IF;
 IF OLD.status='submitted' THEN
  IF NEW.status NOT IN('publishing','approved','rejected','withdrawn') THEN RAISE EXCEPTION 'invalid folder publication transition' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.subjects s WHERE s.id=NEW.decision_actor_id AND s.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'decision tenant mismatch' USING ERRCODE='23514'; END IF;
  IF NEW.mode='direct' AND (NEW.decision_actor_id<>NEW.requester_id OR NEW.creation_xid<>pg_current_xact_id()) THEN RAISE EXCEPTION 'direct publication is its requester''s, at once' USING ERRCODE='23514'; END IF;
 ELSIF OLD.status='publishing' THEN
  IF NEW.status NOT IN('publishing','approved','stopped') THEN RAISE EXCEPTION 'invalid folder publication transition' USING ERRCODE='23514'; END IF;
  IF (NEW.decision_actor_id,NEW.decision_at,NEW.decision_comment) IS DISTINCT FROM (OLD.decision_actor_id,OLD.decision_at,OLD.decision_comment) THEN RAISE EXCEPTION 'folder publication decision immutable' USING ERRCODE='23514'; END IF;
  IF NEW.status='stopped' AND ((NEW.folders_done,NEW.published_count,NEW.batch_count) IS DISTINCT FROM (OLD.folders_done,OLD.published_count,OLD.batch_count) OR NOT EXISTS(SELECT 1 FROM public.subjects s WHERE s.id=NEW.stopped_actor_id AND s.tenant_id=NEW.tenant_id)) THEN RAISE EXCEPTION 'folder publication stops where it is' USING ERRCODE='23514'; END IF;
 ELSE
  RAISE EXCEPTION 'invalid folder publication transition' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

-- At commit of its creation: as in migration 037, except that a direct
-- publication may be publishing (its first batch committed with it).
CREATE OR REPLACE FUNCTION public.check_folder_publication_snapshot() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.mode='direct' AND NOT EXISTS(SELECT 1 FROM public.folder_publications f WHERE f.id=NEW.id AND f.status IN('approved','publishing')) THEN RAISE EXCEPTION 'direct publication is approved at once' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.folder_publication_folders m WHERE m.folder_publication_id=NEW.id AND m.depth=0 AND m.source_folder_id=NEW.source_folder_id AND m.public_folder_id=NEW.public_folder_id AND m.public_parent_id=NEW.destination_folder_id)
  OR (SELECT count(*) FROM public.folder_publication_folders m WHERE m.folder_publication_id=NEW.id AND m.depth=0)<>1
  OR EXISTS(SELECT 1 FROM public.folder_publication_folders m WHERE m.folder_publication_id=NEW.id AND m.depth>0 AND NOT EXISTS(SELECT 1 FROM public.folder_publication_folders up WHERE up.folder_publication_id=NEW.id AND up.public_folder_id=m.public_parent_id AND up.depth=m.depth-1))
 THEN RAISE EXCEPTION 'folder publication snapshot incomplete' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;

-- At commit of each batch: the counters stay within the snapshot, no
-- document is published before every folder is, an approved publication is
-- complete, and what this update newly counts as published is: each folder
-- (in snapshot order) exists in its Public parent, and each document's
-- Public copy is a live shared document holding a publication of the
-- snapshot's exact bytes; a created copy is linked from its source. Only
-- the update's own step is checked, so a copy changed in Public after its
-- batch never blocks the next one.
CREATE OR REPLACE FUNCTION public.check_folder_publication_outcome() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE nf integer; ni integer; f0 integer; i0 integer; BEGIN
 IF NEW.status NOT IN('approved','publishing','stopped') THEN RETURN NULL; END IF;
 SELECT count(*) INTO nf FROM public.folder_publication_folders WHERE folder_publication_id=NEW.id;
 SELECT count(*) INTO ni FROM public.folder_publication_items WHERE folder_publication_id=NEW.id;
 IF OLD.status='submitted' THEN f0 := 0; i0 := 0; ELSE f0 := OLD.folders_done; i0 := OLD.published_count; END IF;
 IF NEW.folders_done>nf OR NEW.published_count>ni OR (NEW.published_count>0 AND NEW.folders_done<nf)
  OR (NEW.status='approved' AND (NEW.folders_done<>nf OR NEW.published_count<>ni))
 THEN RAISE EXCEPTION 'folder publication progress outside its snapshot' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM (SELECT m.*, row_number() OVER (ORDER BY m.depth,m.source_folder_id) AS n FROM public.folder_publication_folders m WHERE m.folder_publication_id=NEW.id) m WHERE m.n>f0 AND m.n<=NEW.folders_done AND NOT EXISTS(SELECT 1 FROM public.folders f WHERE f.id=m.public_folder_id AND f.parent_id=m.public_parent_id))
  OR EXISTS(SELECT 1 FROM public.folder_publication_items i WHERE i.folder_publication_id=NEW.id AND i.position>=i0 AND i.position<NEW.published_count AND NOT EXISTS(SELECT 1 FROM public.documents d JOIN public.publications pub ON pub.document_id=d.id JOIN public.revisions r ON r.id=pub.revision_id WHERE d.id=i.public_document_id AND d.visibility='shared' AND d.deleted_at IS NULL AND d.kind=i.kind AND r.content_hash=i.content_hash))
  OR EXISTS(SELECT 1 FROM public.folder_publication_items i WHERE i.folder_publication_id=NEW.id AND i.position>=i0 AND i.position<NEW.published_count AND i.action='create' AND NOT EXISTS(SELECT 1 FROM public.documents s WHERE s.id=i.source_document_id AND s.published_as=i.public_document_id))
 THEN RAISE EXCEPTION 'folder publication outcome required in transaction' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;

-- The one-time publication link (021, 037, 076): a folder publication
-- writes it for a document its batch counts as published (approved, or
-- publishing at a position below its published count).
CREATE OR REPLACE FUNCTION public.guard_document_published_as() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.published_as IS NOT NULL THEN RAISE EXCEPTION 'publication link written by approval only' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.published_as IS NOT DISTINCT FROM OLD.published_as THEN RETURN NEW; END IF;
 IF OLD.published_as IS NOT NULL OR EXISTS(SELECT 1 FROM public.copy_origins o WHERE o.document_id=NEW.id)
  OR (NOT (NEW.visibility='shared' AND EXISTS(SELECT 1 FROM public.proposals p JOIN public.publications pub ON pub.proposal_id=p.id AND pub.document_id=p.created_document_id WHERE p.submitted_document_id=NEW.id AND p.created_document_id=NEW.published_as AND p.status='approved'))
   AND NOT (NEW.visibility IN ('shared','private') AND EXISTS(SELECT 1 FROM public.folder_publication_items i JOIN public.folder_publications f ON f.id=i.folder_publication_id WHERE i.source_document_id=NEW.id AND i.public_document_id=NEW.published_as AND i.action='create' AND (f.status='approved' OR (f.status='publishing' AND i.position<f.published_count)) AND EXISTS(SELECT 1 FROM public.publications pub WHERE pub.document_id=i.public_document_id)))) THEN
  RAISE EXCEPTION 'publication link written once by approval' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;

REVOKE ALL ON FUNCTION public.guard_folder_publication_decision(),public.check_folder_publication_snapshot(),public.check_folder_publication_outcome(),public.guard_document_published_as() FROM PUBLIC;
