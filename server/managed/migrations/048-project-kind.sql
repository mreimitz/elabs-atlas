-- Project files (DG-260, RS-23 contract §11): a stored document may be a
-- project file, kind 'project', whose source is a small YAML profile
-- (profile-descriptor.mjs with the project key table). Its pins follow its
-- ws/ references (asset-kinds.mjs `references: "follow"`), and another
-- project, or later a document's ::project directive (DG-261), may pin it
-- under the new pin kind 'project'. Additive: the stored-kind checks of 039,
-- the dependency kind checks, the exact-source trigger, the reference index
-- of 030 and the export_parts name check of 030 gain 'project' and nothing
-- else, so every existing row satisfies them unchanged and migrations
-- 001-047 keep their checksums. No backfill: no 'project' document or pin
-- exists before this migration.
--
-- One profile file per folder (contract §2, RS-22 §3): a partial unique
-- index over the live project files of a folder, so every entry point
-- (create, copy, move, import, restore, approval) is refused atomically even
-- when two transactions race past the runtime's own check.
--
-- The application and follow tables and their notification events
-- (contract §5) are DG-262's; this migration adds none of them.
--
-- Exclude writers until every check, function and trigger is in place; the
-- tables are locked in one statement, as in 027, 030 and 039.
LOCK TABLE public.documents, public.revisions, public.publications, public.revision_dependencies, public.publication_dependencies, public.proposal_display_metadata, public.publication_display_metadata, public.reference_edges IN SHARE ROW EXCLUSIVE MODE;

-- The three stored-kind checks of 039.
ALTER TABLE public.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE public.documents
  ADD CONSTRAINT documents_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','presentation','presentation-template','project'));
ALTER TABLE public.proposal_display_metadata DROP CONSTRAINT proposal_display_metadata_submitted_kind_check;
ALTER TABLE public.proposal_display_metadata
  ADD CONSTRAINT proposal_display_metadata_submitted_kind_check CHECK (submitted_kind IN ('diagram','component','catalog-entry','doc','image','presentation','presentation-template','project'));
ALTER TABLE public.publication_display_metadata DROP CONSTRAINT publication_display_metadata_kind_check;
ALTER TABLE public.publication_display_metadata
  ADD CONSTRAINT publication_display_metadata_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','presentation','presentation-template','project'));

CREATE UNIQUE INDEX documents_one_project_per_folder ON public.documents(folder_id) WHERE kind='project' AND deleted_at IS NULL;

-- The two dependency kind checks of 030. A 'project' pin uses the hash
-- meaning 'yaml-bytes' (the SHA-256 of the exact stored profile bytes).
ALTER TABLE public.revision_dependencies DROP CONSTRAINT revision_dependencies_kind_check;
ALTER TABLE public.revision_dependencies
  ADD CONSTRAINT revision_dependencies_kind_check CHECK (kind IN ('diagram','catalog','doc','image','project'));
ALTER TABLE public.publication_dependencies DROP CONSTRAINT publication_dependencies_kind_check;
ALTER TABLE public.publication_dependencies
  ADD CONSTRAINT publication_dependencies_kind_check CHECK (kind IN ('diagram','catalog','doc','image','project'));

-- The exact-source trigger function of 030, replaced in place so its two
-- triggers, its owner and its revoked PUBLIC execute stay as they are. A
-- 'project' pin names an exact revision of a document of kind 'project'.
CREATE OR REPLACE FUNCTION public.check_dependency_source() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE source_revision uuid; BEGIN
 IF TG_TABLE_NAME='revision_dependencies' THEN source_revision:=NEW.dependency_revision_id; ELSE source_revision:=NEW.revision_id; END IF;
 IF NEW.kind IN('diagram','doc','image','project') AND NOT EXISTS(SELECT 1 FROM revisions r JOIN documents d ON d.id=r.document_id WHERE r.id=source_revision AND r.document_id=NEW.document_id AND r.content_hash=NEW.content_hash AND NEW.content_hash='sha256:'||encode(sha256(r.source_bytes),'hex') AND NEW.hash_meaning='yaml-bytes' AND ((NEW.kind='diagram' AND d.kind IN('diagram','component')) OR (NEW.kind='doc' AND d.kind='doc') OR (NEW.kind='image' AND d.kind='image') OR (NEW.kind='project' AND d.kind='project'))) THEN RAISE EXCEPTION 'dependency exact source mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- The reverse index of 027/030 indexes 'project' pins as well.
ALTER TABLE public.reference_edges DROP CONSTRAINT reference_edges_kind_check;
ALTER TABLE public.reference_edges
  ADD CONSTRAINT reference_edges_kind_check CHECK (kind IN ('diagram','doc','image','project'));

CREATE OR REPLACE FUNCTION public.reference_edges_of(document uuid) RETURNS TABLE(source_document_id uuid, role text, target_document_id uuid, kind text, revision_id uuid, publication_id uuid) LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT d.id, 'head'::text, p.document_id, min(p.kind), d.head_revision_id, NULL::uuid
   FROM public.documents d JOIN public.revision_dependencies p ON p.revision_id=d.head_revision_id
  WHERE d.id=$1 AND p.kind IN ('diagram','doc','image','project')
  GROUP BY d.id, p.document_id, d.head_revision_id
 UNION ALL
 SELECT d.id, 'publication'::text, p.document_id, min(p.kind), NULL::uuid, d.publication_id
   FROM public.documents d JOIN public.publication_dependencies p ON p.publication_id=d.publication_id
  WHERE d.id=$1 AND p.kind IN ('diagram','doc','image','project')
  GROUP BY d.id, p.document_id, d.publication_id
$$;

DROP TRIGGER refresh_reference_edges ON public.revision_dependencies;
DROP TRIGGER refresh_reference_edges ON public.publication_dependencies;
CREATE CONSTRAINT TRIGGER refresh_reference_edges AFTER INSERT ON public.revision_dependencies DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('diagram','doc','image','project')) EXECUTE FUNCTION public.refresh_reference_edges();
CREATE CONSTRAINT TRIGGER refresh_reference_edges AFTER INSERT ON public.publication_dependencies DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('diagram','doc','image','project')) EXECUTE FUNCTION public.refresh_reference_edges();

-- The export record of 030 may list a ::project part (DG-261) under the
-- name 'project'. Last, for the deadlock reason 030 gives.
ALTER TABLE public.export_parts DROP CONSTRAINT export_parts_name_check;
ALTER TABLE public.export_parts
  ADD CONSTRAINT export_parts_name_check CHECK (name IN ('diagram','story','element','catalog','include','image','project'));
