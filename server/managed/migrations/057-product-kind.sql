-- Product files (DG-256, RS-22 contract §8 and §13): a stored document may
-- be a product file, kind 'product', whose source is a small YAML profile
-- (profile-descriptor.mjs with the product key table). Its pins follow its
-- ws/ references (asset-kinds.mjs `references: "follow"`): images,
-- diagrams, Markdown documents and, for `defaults.presentation`, a
-- Presentation, so the pin kind 'presentation' joins the dependency checks
-- with the pin kind 'product' (a parent's `children`, later a document's
-- ::product directive, DG-258). Additive: the stored-kind checks, the
-- dependency kind checks, the exact-source trigger, the reference index and
-- the export_parts name check of 048 gain these and nothing else, so every
-- existing row satisfies them unchanged and migrations 001-056 keep their
-- checksums. No backfill: no 'product' document or pin, and no
-- 'presentation' pin, exists before this migration.
--
-- One product file per folder (contract §3): a partial unique index over
-- the live product files of a folder, so every entry point (create, copy,
-- move, import, restore, approval) is refused atomically even when two
-- transactions race past the runtime's own check.
--
-- Exclude writers until every check, function and trigger is in place; the
-- tables are locked in one statement, as in 027, 030, 039 and 048.
LOCK TABLE public.documents, public.revisions, public.publications, public.revision_dependencies, public.publication_dependencies, public.proposal_display_metadata, public.publication_display_metadata, public.reference_edges IN SHARE ROW EXCLUSIVE MODE;

-- The three stored-kind checks of 048.
ALTER TABLE public.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE public.documents
  ADD CONSTRAINT documents_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','presentation','presentation-template','project','product'));
ALTER TABLE public.proposal_display_metadata DROP CONSTRAINT proposal_display_metadata_submitted_kind_check;
ALTER TABLE public.proposal_display_metadata
  ADD CONSTRAINT proposal_display_metadata_submitted_kind_check CHECK (submitted_kind IN ('diagram','component','catalog-entry','doc','image','presentation','presentation-template','project','product'));
ALTER TABLE public.publication_display_metadata DROP CONSTRAINT publication_display_metadata_kind_check;
ALTER TABLE public.publication_display_metadata
  ADD CONSTRAINT publication_display_metadata_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','presentation','presentation-template','project','product'));

CREATE UNIQUE INDEX documents_one_product_per_folder ON public.documents(folder_id) WHERE kind='product' AND deleted_at IS NULL;

-- The two dependency kind checks of 048. A 'product' pin, and the
-- 'presentation' pin of a product's defaults.presentation, use the hash
-- meaning 'yaml-bytes' (the SHA-256 of the exact stored source bytes).
ALTER TABLE public.revision_dependencies DROP CONSTRAINT revision_dependencies_kind_check;
ALTER TABLE public.revision_dependencies
  ADD CONSTRAINT revision_dependencies_kind_check CHECK (kind IN ('diagram','catalog','doc','image','project','presentation','product'));
ALTER TABLE public.publication_dependencies DROP CONSTRAINT publication_dependencies_kind_check;
ALTER TABLE public.publication_dependencies
  ADD CONSTRAINT publication_dependencies_kind_check CHECK (kind IN ('diagram','catalog','doc','image','project','presentation','product'));

-- The exact-source trigger function of 048, replaced in place so its two
-- triggers, its owner and its revoked PUBLIC execute stay as they are. A
-- 'presentation' or 'product' pin names an exact revision of a document of
-- that kind.
CREATE OR REPLACE FUNCTION public.check_dependency_source() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE source_revision uuid; BEGIN
 IF TG_TABLE_NAME='revision_dependencies' THEN source_revision:=NEW.dependency_revision_id; ELSE source_revision:=NEW.revision_id; END IF;
 IF NEW.kind IN('diagram','doc','image','project','presentation','product') AND NOT EXISTS(SELECT 1 FROM revisions r JOIN documents d ON d.id=r.document_id WHERE r.id=source_revision AND r.document_id=NEW.document_id AND r.content_hash=NEW.content_hash AND NEW.content_hash='sha256:'||encode(sha256(r.source_bytes),'hex') AND NEW.hash_meaning='yaml-bytes' AND ((NEW.kind='diagram' AND d.kind IN('diagram','component')) OR (NEW.kind='doc' AND d.kind='doc') OR (NEW.kind='image' AND d.kind='image') OR (NEW.kind='project' AND d.kind='project') OR (NEW.kind='presentation' AND d.kind='presentation') OR (NEW.kind='product' AND d.kind='product'))) THEN RAISE EXCEPTION 'dependency exact source mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- The reverse index of 027/030/048 indexes both new pin kinds as well.
ALTER TABLE public.reference_edges DROP CONSTRAINT reference_edges_kind_check;
ALTER TABLE public.reference_edges
  ADD CONSTRAINT reference_edges_kind_check CHECK (kind IN ('diagram','doc','image','project','presentation','product'));

CREATE OR REPLACE FUNCTION public.reference_edges_of(document uuid) RETURNS TABLE(source_document_id uuid, role text, target_document_id uuid, kind text, revision_id uuid, publication_id uuid) LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT d.id, 'head'::text, p.document_id, min(p.kind), d.head_revision_id, NULL::uuid
   FROM public.documents d JOIN public.revision_dependencies p ON p.revision_id=d.head_revision_id
  WHERE d.id=$1 AND p.kind IN ('diagram','doc','image','project','presentation','product')
  GROUP BY d.id, p.document_id, d.head_revision_id
 UNION ALL
 SELECT d.id, 'publication'::text, p.document_id, min(p.kind), NULL::uuid, d.publication_id
   FROM public.documents d JOIN public.publication_dependencies p ON p.publication_id=d.publication_id
  WHERE d.id=$1 AND p.kind IN ('diagram','doc','image','project','presentation','product')
  GROUP BY d.id, p.document_id, d.publication_id
$$;

DROP TRIGGER refresh_reference_edges ON public.revision_dependencies;
DROP TRIGGER refresh_reference_edges ON public.publication_dependencies;
CREATE CONSTRAINT TRIGGER refresh_reference_edges AFTER INSERT ON public.revision_dependencies DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('diagram','doc','image','project','presentation','product')) EXECUTE FUNCTION public.refresh_reference_edges();
CREATE CONSTRAINT TRIGGER refresh_reference_edges AFTER INSERT ON public.publication_dependencies DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('diagram','doc','image','project','presentation','product')) EXECUTE FUNCTION public.refresh_reference_edges();

-- The export record of 048 may list a ::product part (DG-258) under the
-- name 'product'. Last, for the deadlock reason 030 gives.
ALTER TABLE public.export_parts DROP CONSTRAINT export_parts_name_check;
ALTER TABLE public.export_parts
  ADD CONSTRAINT export_parts_name_check CHECK (name IN ('diagram','story','element','catalog','include','image','project','product'));
