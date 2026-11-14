-- Story kinds (DG-287, RS-26 study 9, owner decisions S19 and S20): the two
-- presentation kinds are renamed in place, 'presentation' to 'story' and
-- 'presentation-template' to 'story-template', and so is the product pin
-- kind 'presentation' of 057 (a product's defaults.presentation, whose key
-- is kept by the supervisor decision of 2026-11-01, now pins a story). No
-- compatibility alias: after this migration no check takes either old name.
--
-- Every stored row is renamed, so a developer database with test content
-- survives; in production the only row is the seeded corporate brand
-- template. Renamed: documents.kind, proposal_display_metadata
-- .submitted_kind, publication_display_metadata.kind,
-- folder_publication_items.kind (037, a folder request's item kind, read
-- back for display), the pin kind of revision_dependencies and
-- publication_dependencies, and the derived reference_edges.kind. Audit and
-- event outbox rows stay as written: they are history.
--
-- A document's kind is identity (guard_document_identity) and the dependency
-- and display rows are immutable records, so their triggers are off for this
-- transaction only, as in 031 and 042, and on again below before the locks
-- are released. The stored-kind checks are dropped before the rows change
-- and added back with the new names after. The functions and triggers of
-- 057 that list kinds literally are replaced in place (same names,
-- signatures, owners and privileges). Migrations 001-077 keep their
-- checksums.
LOCK TABLE public.documents, public.revisions, public.publications, public.revision_dependencies, public.publication_dependencies, public.proposal_display_metadata, public.publication_display_metadata, public.reference_edges, public.folder_publication_items IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE public.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE public.proposal_display_metadata DROP CONSTRAINT proposal_display_metadata_submitted_kind_check;
ALTER TABLE public.publication_display_metadata DROP CONSTRAINT publication_display_metadata_kind_check;
ALTER TABLE public.revision_dependencies DROP CONSTRAINT revision_dependencies_kind_check;
ALTER TABLE public.publication_dependencies DROP CONSTRAINT publication_dependencies_kind_check;
ALTER TABLE public.reference_edges DROP CONSTRAINT reference_edges_kind_check;

ALTER TABLE public.documents DISABLE TRIGGER USER;
ALTER TABLE public.proposal_display_metadata DISABLE TRIGGER immutable_record;
ALTER TABLE public.publication_display_metadata DISABLE TRIGGER immutable_record;
ALTER TABLE public.revision_dependencies DISABLE TRIGGER immutable_record;
ALTER TABLE public.publication_dependencies DISABLE TRIGGER immutable_record;
ALTER TABLE public.folder_publication_items DISABLE TRIGGER immutable_record;

UPDATE public.documents
  SET kind = CASE kind WHEN 'presentation' THEN 'story' ELSE 'story-template' END
  WHERE kind IN ('presentation','presentation-template');
UPDATE public.proposal_display_metadata
  SET submitted_kind = CASE submitted_kind WHEN 'presentation' THEN 'story' ELSE 'story-template' END
  WHERE submitted_kind IN ('presentation','presentation-template');
UPDATE public.publication_display_metadata
  SET kind = CASE kind WHEN 'presentation' THEN 'story' ELSE 'story-template' END
  WHERE kind IN ('presentation','presentation-template');
UPDATE public.folder_publication_items
  SET kind = CASE kind WHEN 'presentation' THEN 'story' ELSE 'story-template' END
  WHERE kind IN ('presentation','presentation-template');
UPDATE public.revision_dependencies SET kind = 'story' WHERE kind = 'presentation';
UPDATE public.publication_dependencies SET kind = 'story' WHERE kind = 'presentation';
UPDATE public.reference_edges SET kind = 'story' WHERE kind = 'presentation';

ALTER TABLE public.folder_publication_items ENABLE TRIGGER immutable_record;
ALTER TABLE public.publication_dependencies ENABLE TRIGGER immutable_record;
ALTER TABLE public.revision_dependencies ENABLE TRIGGER immutable_record;
ALTER TABLE public.publication_display_metadata ENABLE TRIGGER immutable_record;
ALTER TABLE public.proposal_display_metadata ENABLE TRIGGER immutable_record;
ALTER TABLE public.documents ENABLE TRIGGER USER;

-- The six kind checks of 057 with the new names.
ALTER TABLE public.documents
  ADD CONSTRAINT documents_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product'));
ALTER TABLE public.proposal_display_metadata
  ADD CONSTRAINT proposal_display_metadata_submitted_kind_check CHECK (submitted_kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product'));
ALTER TABLE public.publication_display_metadata
  ADD CONSTRAINT publication_display_metadata_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product'));
ALTER TABLE public.revision_dependencies
  ADD CONSTRAINT revision_dependencies_kind_check CHECK (kind IN ('diagram','catalog','doc','image','project','story','product'));
ALTER TABLE public.publication_dependencies
  ADD CONSTRAINT publication_dependencies_kind_check CHECK (kind IN ('diagram','catalog','doc','image','project','story','product'));
ALTER TABLE public.reference_edges
  ADD CONSTRAINT reference_edges_kind_check CHECK (kind IN ('diagram','doc','image','project','story','product'));

-- The exact-source trigger function of 057: a 'story' pin names an exact
-- revision of a document of kind 'story'.
CREATE OR REPLACE FUNCTION public.check_dependency_source() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE source_revision uuid; BEGIN
 IF TG_TABLE_NAME='revision_dependencies' THEN source_revision:=NEW.dependency_revision_id; ELSE source_revision:=NEW.revision_id; END IF;
 IF NEW.kind IN('diagram','doc','image','project','story','product') AND NOT EXISTS(SELECT 1 FROM revisions r JOIN documents d ON d.id=r.document_id WHERE r.id=source_revision AND r.document_id=NEW.document_id AND r.content_hash=NEW.content_hash AND NEW.content_hash='sha256:'||encode(sha256(r.source_bytes),'hex') AND NEW.hash_meaning='yaml-bytes' AND ((NEW.kind='diagram' AND d.kind IN('diagram','component')) OR (NEW.kind='doc' AND d.kind='doc') OR (NEW.kind='image' AND d.kind='image') OR (NEW.kind='project' AND d.kind='project') OR (NEW.kind='story' AND d.kind='story') OR (NEW.kind='product' AND d.kind='product'))) THEN RAISE EXCEPTION 'dependency exact source mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.reference_edges_of(document uuid) RETURNS TABLE(source_document_id uuid, role text, target_document_id uuid, kind text, revision_id uuid, publication_id uuid) LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT d.id, 'head'::text, p.document_id, min(p.kind), d.head_revision_id, NULL::uuid
   FROM public.documents d JOIN public.revision_dependencies p ON p.revision_id=d.head_revision_id
  WHERE d.id=$1 AND p.kind IN ('diagram','doc','image','project','story','product')
  GROUP BY d.id, p.document_id, d.head_revision_id
 UNION ALL
 SELECT d.id, 'publication'::text, p.document_id, min(p.kind), NULL::uuid, d.publication_id
   FROM public.documents d JOIN public.publication_dependencies p ON p.publication_id=d.publication_id
  WHERE d.id=$1 AND p.kind IN ('diagram','doc','image','project','story','product')
  GROUP BY d.id, p.document_id, d.publication_id
$$;

DROP TRIGGER refresh_reference_edges ON public.revision_dependencies;
DROP TRIGGER refresh_reference_edges ON public.publication_dependencies;
CREATE CONSTRAINT TRIGGER refresh_reference_edges AFTER INSERT ON public.revision_dependencies DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('diagram','doc','image','project','story','product')) EXECUTE FUNCTION public.refresh_reference_edges();
CREATE CONSTRAINT TRIGGER refresh_reference_edges AFTER INSERT ON public.publication_dependencies DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('diagram','doc','image','project','story','product')) EXECUTE FUNCTION public.refresh_reference_edges();
