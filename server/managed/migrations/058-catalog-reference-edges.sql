-- Catalog pin index (DG-258, RS-22 contract §6, listProductUses via
-- 'catalog'): catalog_reference_edges holds, once per source document, role
-- and catalog reference, each canonical catalog entry reference
-- ('catalog/' || the entry's name) a source's head revision ('head') or
-- current publication ('publication') pins, so the diagrams that draw a
-- product's bound entry can be found from the entry. It is the catalog
-- sibling of reference_edges (027): a catalog pin names an entry, not a
-- document, so it gets its own table instead of a nullable target there.
-- Rows stay while the source is in the trash (readers filter
-- documents.deleted_at), so trash and restore change nothing.
--
-- The table is derived: catalog_reference_edges_of(document) is its one
-- definition, the backfill below fills it from every document's current head
-- and publication (a publication's pins are its revision's snapshots), and
-- refresh_catalog_reference_edges() keeps one source's rows equal to
-- catalog_reference_edges_of in the transaction that changes its head, its
-- current publication or the snapshots of its head. Additive: migrations
-- 001-057 keep their checksums.
--
-- Exclude writers of heads, revisions, publications and snapshots until the
-- backfill and the deferred triggers are installed; the tables are locked in
-- one statement, as in 027, for the deadlock reason it gives.
LOCK TABLE public.documents, public.revisions, public.publications, public.revision_catalog_snapshots IN SHARE ROW EXCLUSIVE MODE;

-- No foreign key names a catalog entry (entries are text in catalog files)
-- and, as in 027, the head revision and the publication are immutable rows of
-- the source itself, so their keys take no lock anyone waits on.
CREATE TABLE public.catalog_reference_edges (
  source_document_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('head','publication')),
  reference text NOT NULL CHECK (reference LIKE 'catalog/%'),
  revision_id uuid,
  publication_id uuid,
  PRIMARY KEY (source_document_id, role, reference),
  CHECK ((role='head') = (revision_id IS NOT NULL) AND (role='publication') = (publication_id IS NOT NULL)),
  FOREIGN KEY (source_document_id, revision_id) REFERENCES public.revisions(document_id, id),
  FOREIGN KEY (source_document_id, publication_id) REFERENCES public.publications(document_id, id)
);
CREATE INDEX catalog_reference_edges_reference ON public.catalog_reference_edges(reference, source_document_id, role);

-- The catalog references one document's current head and current
-- publication pin. A publication's snapshots are those of the revision it
-- publishes (which may belong to the document its proposal came from).
CREATE FUNCTION public.catalog_reference_edges_of(document uuid) RETURNS TABLE(source_document_id uuid, role text, reference text, revision_id uuid, publication_id uuid) LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT DISTINCT d.id, 'head'::text, s.reference, d.head_revision_id, NULL::uuid
   FROM public.documents d JOIN public.revision_catalog_snapshots s ON s.revision_id=d.head_revision_id
  WHERE d.id=$1
 UNION ALL
 SELECT DISTINCT d.id, 'publication'::text, s.reference, NULL::uuid, d.publication_id
   FROM public.documents d JOIN public.publications p ON p.id=d.publication_id
   JOIN public.revision_catalog_snapshots s ON s.revision_id=p.revision_id
  WHERE d.id=$1
$$;

INSERT INTO public.catalog_reference_edges(source_document_id, role, reference, revision_id, publication_id)
SELECT e.source_document_id, e.role, e.reference, e.revision_id, e.publication_id
  FROM public.documents d CROSS JOIN LATERAL public.catalog_reference_edges_of(d.id) e;

-- Trigger-only SECURITY DEFINER, deferred to COMMIT and differential, as
-- refresh_reference_edges (027): a save's snapshots are inserted after its
-- head moved, and an approval's publication names a revision whose
-- snapshots already exist.
CREATE FUNCTION public.refresh_catalog_reference_edges() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE affected uuid;
BEGIN
 IF TG_TABLE_SCHEMA<>'public' OR TG_WHEN<>'AFTER' OR TG_LEVEL<>'ROW' OR TG_OP NOT IN ('INSERT','UPDATE') THEN RAISE EXCEPTION 'unsupported catalog reference edge trigger' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='documents' THEN affected:=NEW.id;
 ELSIF TG_TABLE_NAME='revision_catalog_snapshots' THEN SELECT r.document_id INTO affected FROM public.revisions r WHERE r.id=NEW.revision_id;
 ELSE RAISE EXCEPTION 'unsupported catalog reference edge source' USING ERRCODE='23514';
 END IF;
 IF affected IS NULL THEN RETURN NULL; END IF;
 DELETE FROM public.catalog_reference_edges e WHERE e.source_document_id=affected AND NOT EXISTS(
   SELECT 1 FROM public.catalog_reference_edges_of(affected) w
    WHERE w.role=e.role AND w.reference=e.reference
      AND w.revision_id IS NOT DISTINCT FROM e.revision_id AND w.publication_id IS NOT DISTINCT FROM e.publication_id);
 INSERT INTO public.catalog_reference_edges(source_document_id, role, reference, revision_id, publication_id)
 SELECT w.source_document_id, w.role, w.reference, w.revision_id, w.publication_id
   FROM public.catalog_reference_edges_of(affected) w
 ON CONFLICT (source_document_id, role, reference) DO NOTHING;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER refresh_catalog_reference_edges AFTER INSERT OR UPDATE OF head_revision_id, publication_id ON public.documents DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.refresh_catalog_reference_edges();
CREATE CONSTRAINT TRIGGER refresh_catalog_reference_edges AFTER INSERT ON public.revision_catalog_snapshots DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.refresh_catalog_reference_edges();

REVOKE ALL ON public.catalog_reference_edges FROM PUBLIC;
REVOKE ALL ON FUNCTION public.catalog_reference_edges_of(uuid), public.refresh_catalog_reference_edges() FROM PUBLIC;
