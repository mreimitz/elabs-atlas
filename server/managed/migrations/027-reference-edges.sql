-- Reference index (DG-143 step 1): reference_edges holds, once per source
-- document, role and target document, each document a source's head
-- revision ('head') or current publication ('publication') pins, so the
-- documents that use a part can be found from the part. Only 'diagram' and
-- 'doc' pins are indexed: a 'catalog' pin names a catalog entry, not a
-- document. Several pins of one source to one target (several references or
-- fragments) are one row. Rows stay while the source is in the trash
-- (readers filter documents.deleted_at), so trash and restore change nothing.
--
-- The table is derived: reference_edges_of(document) is its one definition,
-- the backfill below fills it from every document's current head and
-- publication, and refresh_reference_edges() keeps one source's rows equal
-- to reference_edges_of in the transaction that changes its head, its
-- current publication or the pins of either. Additive: migrations 001-026
-- keep their checksums.
--
-- Exclude writers of heads, revisions, publications and pins until the
-- backfill and the deferred triggers are installed. revisions and publications
-- are locked here, in one statement, because the foreign keys below lock them
-- too: taking that lock later, after an old runtime's append has locked its
-- document and inserted a revision, could deadlock.
LOCK TABLE public.documents, public.revisions, public.publications, public.revision_dependencies, public.publication_dependencies IN SHARE ROW EXCLUSIVE MODE;

-- No foreign key names the target document: the rows are written at COMMIT,
-- after the terminal event_clock lock, and a key check would take a share
-- lock on a document another transaction may hold FOR UPDATE while it waits
-- for that clock. The head revision and the publication are immutable rows of
-- the source itself, so their keys take no lock anyone waits on.
CREATE TABLE public.reference_edges (
  source_document_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('head','publication')),
  target_document_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('diagram','doc')),
  revision_id uuid,
  publication_id uuid,
  PRIMARY KEY (source_document_id, role, target_document_id),
  CHECK ((role='head') = (revision_id IS NOT NULL) AND (role='publication') = (publication_id IS NOT NULL)),
  FOREIGN KEY (source_document_id, revision_id) REFERENCES public.revisions(document_id, id),
  FOREIGN KEY (source_document_id, publication_id) REFERENCES public.publications(document_id, id)
);
CREATE INDEX reference_edges_target ON public.reference_edges(target_document_id, source_document_id, role);

-- The edges one document's current head and current publication pin. A
-- target is pinned under one kind (the exact-source trigger ties 'diagram' to
-- diagrams and components and 'doc' to documents of kind 'doc').
CREATE FUNCTION public.reference_edges_of(document uuid) RETURNS TABLE(source_document_id uuid, role text, target_document_id uuid, kind text, revision_id uuid, publication_id uuid) LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT d.id, 'head'::text, p.document_id, min(p.kind), d.head_revision_id, NULL::uuid
   FROM public.documents d JOIN public.revision_dependencies p ON p.revision_id=d.head_revision_id
  WHERE d.id=$1 AND p.kind IN ('diagram','doc')
  GROUP BY d.id, p.document_id, d.head_revision_id
 UNION ALL
 SELECT d.id, 'publication'::text, p.document_id, min(p.kind), NULL::uuid, d.publication_id
   FROM public.documents d JOIN public.publication_dependencies p ON p.publication_id=d.publication_id
  WHERE d.id=$1 AND p.kind IN ('diagram','doc')
  GROUP BY d.id, p.document_id, d.publication_id
$$;

INSERT INTO public.reference_edges(source_document_id, role, target_document_id, kind, revision_id, publication_id)
SELECT e.source_document_id, e.role, e.target_document_id, e.kind, e.revision_id, e.publication_id
  FROM public.documents d CROSS JOIN LATERAL public.reference_edges_of(d.id) e;

-- Trigger-only SECURITY DEFINER: the runtime reads the index and never
-- writes it. Deferred to COMMIT, when a save's pins (inserted after its head
-- moved) and an approval's copied pins (inserted before the publication
-- pointer moved) all exist. Idempotent and differential: rows that already
-- match stay untouched, so the repeated runs of one transaction (one per
-- changed document row and per indexed pin) write only once.
CREATE FUNCTION public.refresh_reference_edges() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE affected uuid;
BEGIN
 IF TG_TABLE_SCHEMA<>'public' OR TG_WHEN<>'AFTER' OR TG_LEVEL<>'ROW' OR TG_OP NOT IN ('INSERT','UPDATE') THEN RAISE EXCEPTION 'unsupported reference edge trigger' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='documents' THEN affected:=NEW.id;
 ELSIF TG_TABLE_NAME='revision_dependencies' THEN SELECT r.document_id INTO affected FROM public.revisions r WHERE r.id=NEW.revision_id;
 ELSIF TG_TABLE_NAME='publication_dependencies' THEN SELECT p.document_id INTO affected FROM public.publications p WHERE p.id=NEW.publication_id;
 ELSE RAISE EXCEPTION 'unsupported reference edge source' USING ERRCODE='23514';
 END IF;
 IF affected IS NULL THEN RETURN NULL; END IF;
 DELETE FROM public.reference_edges e WHERE e.source_document_id=affected AND NOT EXISTS(
   SELECT 1 FROM public.reference_edges_of(affected) w
    WHERE w.role=e.role AND w.target_document_id=e.target_document_id AND w.kind=e.kind
      AND w.revision_id IS NOT DISTINCT FROM e.revision_id AND w.publication_id IS NOT DISTINCT FROM e.publication_id);
 INSERT INTO public.reference_edges(source_document_id, role, target_document_id, kind, revision_id, publication_id)
 SELECT w.source_document_id, w.role, w.target_document_id, w.kind, w.revision_id, w.publication_id
   FROM public.reference_edges_of(affected) w
 ON CONFLICT (source_document_id, role, target_document_id) DO NOTHING;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER refresh_reference_edges AFTER INSERT OR UPDATE OF head_revision_id, publication_id ON public.documents DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.refresh_reference_edges();
CREATE CONSTRAINT TRIGGER refresh_reference_edges AFTER INSERT ON public.revision_dependencies DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('diagram','doc')) EXECUTE FUNCTION public.refresh_reference_edges();
CREATE CONSTRAINT TRIGGER refresh_reference_edges AFTER INSERT ON public.publication_dependencies DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('diagram','doc')) EXECUTE FUNCTION public.refresh_reference_edges();

REVOKE ALL ON public.reference_edges FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reference_edges_of(uuid), public.refresh_reference_edges() FROM PUBLIC;

-- Owner inbox (DG-143 step 3): one row per event on a part that one of the
-- recipient's documents uses, written by the runtime in the transaction that
-- republishes ('part-republished', the new publication) or trashes
-- ('part-withdrawn', the last current publication) the part. The runtime
-- keeps at most the newest 500 rows per recipient and checks every row again
-- when it lists it, so a row grants nothing by itself. read_at is null while
-- unread. Ids come from the runtime (no sequence).
--
-- No foreign key names the using document, for the reason given above for
-- reference_edges: the row is written while the approval or trash holds its
-- own document FOR UPDATE, and a key check would take a share lock on a
-- using document another transaction may hold FOR UPDATE. The publication is
-- an immutable row of the part, so its key takes no lock anyone waits on.
-- The recipient key's share lock on the subject row conflicts with the
-- administration aggregate's lock (subjects ... FOR UPDATE, taken by an
-- administrator's suspension or role change): the insert waits for that
-- transaction to commit, or it for the insert's. Those transactions lock no
-- document, inbox or mark row, so this is a wait, not a deadlock.
CREATE TABLE public.notification_entries (
  id uuid PRIMARY KEY,
  recipient_id uuid NOT NULL REFERENCES public.subjects(id),
  document_id uuid NOT NULL,
  part_document_id uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('part-republished','part-withdrawn','override-source-changed')),
  publication_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_at timestamptz,
  CHECK (document_id <> part_document_id),
  FOREIGN KEY (part_document_id, publication_id) REFERENCES public.publications(document_id, id)
);
-- The inbox lists, counts and trims one recipient's rows, newest first.
CREATE INDEX notification_entries_recipient ON public.notification_entries(recipient_id, created_at DESC, id DESC);
CREATE INDEX notification_entries_unread ON public.notification_entries(recipient_id, created_at DESC, id DESC) WHERE read_at IS NULL;

REVOKE ALL ON public.notification_entries FROM PUBLIC;

-- Reader change marks (DG-143 step 4): per reader and using document, the
-- identity of each part the reader last saw there (status, revision and, for
-- a published or withdrawn part, the publication). The visit route compares
-- the live parts with these rows, then replaces the rows of the parts the
-- reader may read now, keeps the rows of parts the reader cannot read now and
-- drops the rows of parts no longer embedded. A row grants nothing by itself:
-- every visit authorizes the using document and each part again.
--
-- No foreign key names the using document, for the reason given above for
-- reference_edges and notification_entries. The revision and the publication
-- are immutable rows, so their keys take no lock anyone waits on. The reader
-- key's share lock on the subject row waits for, or holds up, an
-- administrator's suspension or role change of that person (subjects ...
-- FOR UPDATE), as for notification_entries: a wait, not a deadlock. A
-- publication's revision
-- may belong to the document its proposal was submitted from, so the revision
-- key names revisions(id) only.
CREATE TABLE public.reader_marks (
  reader_id uuid NOT NULL REFERENCES public.subjects(id),
  document_id uuid NOT NULL,
  part_document_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('published','draft','withdrawn')),
  revision_id uuid NOT NULL REFERENCES public.revisions(id),
  publication_id uuid,
  visited_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (reader_id, document_id, part_document_id),
  CHECK (document_id <> part_document_id),
  CHECK ((status = 'draft') = (publication_id IS NULL)),
  FOREIGN KEY (part_document_id, publication_id) REFERENCES public.publications(document_id, id)
);

REVOKE ALL ON public.reader_marks FROM PUBLIC;
