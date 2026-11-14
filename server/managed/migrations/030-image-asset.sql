-- Image assets (DG-145 step 1): a stored document may be an Image asset, kind
-- 'image', whose source is a small YAML descriptor and whose every revision
-- links exactly one image object (revision_assets). A document may pin an
-- Image asset under the new pin kind 'image', and the reverse index records
-- those pins. Additive: the stored-kind checks of 024, the dependency kind
-- checks of 025, the reference_edges kind check of 027 and (last, below) the
-- export_parts name check of 029 gain 'image' and nothing else, so every
-- existing row satisfies them unchanged and migrations 001-029 keep their
-- checksums. No backfill: no 'image' document or pin exists before this
-- migration.
--
-- Exclude writers of documents, revisions, publications, pins and display
-- metadata until every check, function and trigger below is in place. The
-- tables are locked in one statement, as in 027, so a running runtime's
-- append cannot interleave with a later lock.
LOCK TABLE public.documents, public.revisions, public.publications, public.revision_dependencies, public.publication_dependencies, public.proposal_display_metadata, public.publication_display_metadata, public.reference_edges IN SHARE ROW EXCLUSIVE MODE;

-- The three stored-kind checks of 024 (constraint names are PostgreSQL's
-- generated names for the inline column checks of 001 and 004).
ALTER TABLE public.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE public.documents
  ADD CONSTRAINT documents_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image'));
ALTER TABLE public.proposal_display_metadata DROP CONSTRAINT proposal_display_metadata_submitted_kind_check;
ALTER TABLE public.proposal_display_metadata
  ADD CONSTRAINT proposal_display_metadata_submitted_kind_check CHECK (submitted_kind IN ('diagram','component','catalog-entry','doc','image'));
ALTER TABLE public.publication_display_metadata DROP CONSTRAINT publication_display_metadata_kind_check;
ALTER TABLE public.publication_display_metadata
  ADD CONSTRAINT publication_display_metadata_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image'));

-- The two dependency kind checks of 025. An 'image' pin uses the hash meaning
-- 'yaml-bytes' (the SHA-256 of the exact stored descriptor bytes); the 001
-- rule (kind='catalog')=(hash_meaning='catalog-metadata') stays as it is.
ALTER TABLE public.revision_dependencies DROP CONSTRAINT revision_dependencies_kind_check;
ALTER TABLE public.revision_dependencies
  ADD CONSTRAINT revision_dependencies_kind_check CHECK (kind IN ('diagram','catalog','doc','image'));
ALTER TABLE public.publication_dependencies DROP CONSTRAINT publication_dependencies_kind_check;
ALTER TABLE public.publication_dependencies
  ADD CONSTRAINT publication_dependencies_kind_check CHECK (kind IN ('diagram','catalog','doc','image'));

-- The exact-source trigger function of 003/025, replaced in place so its two
-- triggers, its owner and its revoked PUBLIC execute stay as they are. A
-- 'diagram' pin still names an exact revision of a diagram or component, a
-- 'doc' pin one of a document of kind 'doc', and an 'image' pin one of a
-- document of kind 'image'. All three hash the exact stored source bytes.
CREATE OR REPLACE FUNCTION public.check_dependency_source() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE source_revision uuid; BEGIN
 IF TG_TABLE_NAME='revision_dependencies' THEN source_revision:=NEW.dependency_revision_id; ELSE source_revision:=NEW.revision_id; END IF;
 IF NEW.kind IN('diagram','doc','image') AND NOT EXISTS(SELECT 1 FROM revisions r JOIN documents d ON d.id=r.document_id WHERE r.id=source_revision AND r.document_id=NEW.document_id AND r.content_hash=NEW.content_hash AND NEW.content_hash='sha256:'||encode(sha256(r.source_bytes),'hex') AND NEW.hash_meaning='yaml-bytes' AND ((NEW.kind='diagram' AND d.kind IN('diagram','component')) OR (NEW.kind='doc' AND d.kind='doc') OR (NEW.kind='image' AND d.kind='image'))) THEN RAISE EXCEPTION 'dependency exact source mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- The reverse index of 027 indexes 'image' pins as well: its kind check, its
-- one definition reference_edges_of (replaced in place, so its owner and its
-- revoked PUBLIC execute stay), and the two pin triggers, recreated with the
-- wider WHEN clause. The documents trigger has no kind condition and stays.
-- refresh_reference_edges() itself names no kind and is unchanged.
ALTER TABLE public.reference_edges DROP CONSTRAINT reference_edges_kind_check;
ALTER TABLE public.reference_edges
  ADD CONSTRAINT reference_edges_kind_check CHECK (kind IN ('diagram','doc','image'));

CREATE OR REPLACE FUNCTION public.reference_edges_of(document uuid) RETURNS TABLE(source_document_id uuid, role text, target_document_id uuid, kind text, revision_id uuid, publication_id uuid) LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT d.id, 'head'::text, p.document_id, min(p.kind), d.head_revision_id, NULL::uuid
   FROM public.documents d JOIN public.revision_dependencies p ON p.revision_id=d.head_revision_id
  WHERE d.id=$1 AND p.kind IN ('diagram','doc','image')
  GROUP BY d.id, p.document_id, d.head_revision_id
 UNION ALL
 SELECT d.id, 'publication'::text, p.document_id, min(p.kind), NULL::uuid, d.publication_id
   FROM public.documents d JOIN public.publication_dependencies p ON p.publication_id=d.publication_id
  WHERE d.id=$1 AND p.kind IN ('diagram','doc','image')
  GROUP BY d.id, p.document_id, d.publication_id
$$;

DROP TRIGGER refresh_reference_edges ON public.revision_dependencies;
DROP TRIGGER refresh_reference_edges ON public.publication_dependencies;
CREATE CONSTRAINT TRIGGER refresh_reference_edges AFTER INSERT ON public.revision_dependencies DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('diagram','doc','image')) EXECUTE FUNCTION public.refresh_reference_edges();
CREATE CONSTRAINT TRIGGER refresh_reference_edges AFTER INSERT ON public.publication_dependencies DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('diagram','doc','image')) EXECUTE FUNCTION public.refresh_reference_edges();

-- The export record of 029 lists a `ws/` Image asset as a part named 'image'
-- (DG-145 review B5): the name check of export_parts gains 'image' and
-- nothing else, so every recorded part satisfies it unchanged. The constraint
-- name is PostgreSQL's generated name for 029's inline column check. The
-- table is not in the lock statement above: an export transaction reads
-- documents before it inserts its parts, so taking export_parts first could
-- deadlock with it. This ALTER comes last, while this migration already holds
-- ACCESS EXCLUSIVE on documents, so no export is between the two; adding the
-- check validates the existing rows without rewriting or updating them.
ALTER TABLE public.export_parts DROP CONSTRAINT export_parts_name_check;
ALTER TABLE public.export_parts
  ADD CONSTRAINT export_parts_name_check CHECK (name IN ('diagram','story','element','catalog','include','image'));
