-- Document references (DG-137 step 3): a document's revision records one pin
-- per distinct ws/ reference in its Markdown, and a document can itself be
-- pinned, as the target of ::include, under the new pin kind 'doc'.
-- Additive: both dependency kind checks gain 'doc' and nothing else, so every
-- existing row satisfies them unchanged and migrations 001-024 keep their
-- checksums. A 'doc' pin uses the hash meaning 'yaml-bytes' (the SHA-256 of the
-- exact stored source bytes); the 001 rule (kind='catalog')=(hash_meaning=
-- 'catalog-metadata') stays as it is.
LOCK TABLE public.revision_dependencies, public.publication_dependencies IN SHARE ROW EXCLUSIVE MODE;
-- Constraint names are PostgreSQL's generated names for the inline column
-- checks of 001-foundation.sql.
ALTER TABLE public.revision_dependencies DROP CONSTRAINT revision_dependencies_kind_check;
ALTER TABLE public.revision_dependencies
  ADD CONSTRAINT revision_dependencies_kind_check CHECK (kind IN ('diagram','catalog','doc'));
ALTER TABLE public.publication_dependencies DROP CONSTRAINT publication_dependencies_kind_check;
ALTER TABLE public.publication_dependencies
  ADD CONSTRAINT publication_dependencies_kind_check CHECK (kind IN ('diagram','catalog','doc'));
-- The exact-source trigger of 003-catalog-manifests.sql, replaced in place so
-- its two triggers, its owner and its revoked PUBLIC execute stay as they are.
-- A 'diagram' pin still names an exact revision of a diagram or component; a
-- 'doc' pin names an exact revision of a document of kind 'doc'. Both hash
-- the exact stored source bytes.
CREATE OR REPLACE FUNCTION public.check_dependency_source() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE source_revision uuid; BEGIN
 IF TG_TABLE_NAME='revision_dependencies' THEN source_revision:=NEW.dependency_revision_id; ELSE source_revision:=NEW.revision_id; END IF;
 IF NEW.kind IN('diagram','doc') AND NOT EXISTS(SELECT 1 FROM revisions r JOIN documents d ON d.id=r.document_id WHERE r.id=source_revision AND r.document_id=NEW.document_id AND r.content_hash=NEW.content_hash AND NEW.content_hash='sha256:'||encode(sha256(r.source_bytes),'hex') AND NEW.hash_meaning='yaml-bytes' AND ((NEW.kind='diagram' AND d.kind IN('diagram','component')) OR (NEW.kind='doc' AND d.kind='doc'))) THEN RAISE EXCEPTION 'dependency exact source mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
