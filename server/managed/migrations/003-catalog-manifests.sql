-- Additive catalog storage. No registration, content or bootstrap is inferred.
ALTER TABLE publications ADD CONSTRAINT publication_exact_source UNIQUE(id,document_id,revision_document_id,revision_id);
ALTER TABLE revisions ADD CONSTRAINT revision_exact_hash UNIQUE(document_id,id,content_hash);
ALTER TABLE revision_dependencies ADD COLUMN source_publication_id uuid, ADD COLUMN source_target_document_id uuid;
ALTER TABLE publication_dependencies ADD COLUMN source_publication_id uuid, ADD COLUMN source_target_document_id uuid;
ALTER TABLE revision_dependencies ADD CONSTRAINT dependency_authority_pair CHECK((source_publication_id IS NULL)=(source_target_document_id IS NULL)), ADD CONSTRAINT dependency_exact_publication FOREIGN KEY(source_publication_id,source_target_document_id,document_id,dependency_revision_id) REFERENCES publications(id,document_id,revision_document_id,revision_id);
ALTER TABLE publication_dependencies ADD CONSTRAINT dependency_authority_pair CHECK((source_publication_id IS NULL)=(source_target_document_id IS NULL)), ADD CONSTRAINT dependency_exact_publication FOREIGN KEY(source_publication_id,source_target_document_id,document_id,revision_id) REFERENCES publications(id,document_id,revision_document_id,revision_id);
CREATE FUNCTION check_dependency_source() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE source_revision uuid; BEGIN
 IF TG_TABLE_NAME='revision_dependencies' THEN source_revision:=NEW.dependency_revision_id; ELSE source_revision:=NEW.revision_id; END IF;
 IF NEW.kind='diagram' AND NOT EXISTS(SELECT 1 FROM revisions r JOIN documents d ON d.id=r.document_id WHERE r.id=source_revision AND r.document_id=NEW.document_id AND r.content_hash=NEW.content_hash AND NEW.content_hash='sha256:'||encode(sha256(r.source_bytes),'hex') AND d.kind IN('diagram','component') AND NEW.hash_meaning='yaml-bytes') THEN RAISE EXCEPTION 'dependency exact source mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER exact_dependency BEFORE INSERT ON revision_dependencies FOR EACH ROW EXECUTE FUNCTION check_dependency_source();
CREATE TRIGGER exact_dependency BEFORE INSERT ON publication_dependencies FOR EACH ROW EXECUTE FUNCTION check_dependency_source();
CREATE FUNCTION valid_catalog_descriptor(role text,vendor text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$ SELECT role='hierarchy' AND vendor IS NULL OR role IN('vendor','parts') AND vendor IS NOT NULL AND length(vendor)<=64 AND vendor ~ '^[a-z0-9][a-z0-9-]{0,63}$' AND vendor NOT IN('lucide','.','..') $$;
CREATE TABLE catalog_source_descriptors(document_id uuid PRIMARY KEY REFERENCES documents(id),format text NOT NULL CHECK(format='atlas-catalog-v1'),role text NOT NULL,vendor text,CHECK(valid_catalog_descriptor(role,vendor)),UNIQUE(document_id,role,vendor));
CREATE FUNCTION check_catalog_descriptor() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM documents WHERE id=NEW.document_id AND kind='catalog-entry' AND creation_xid=pg_current_xact_id()) OR EXISTS(SELECT 1 FROM document_manifest_seals WHERE document_id=NEW.document_id) THEN RAISE EXCEPTION 'catalog descriptor sealed or wrong kind' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER sealed_descriptor BEFORE INSERT ON catalog_source_descriptors FOR EACH ROW EXECUTE FUNCTION check_catalog_descriptor();
CREATE TRIGGER immutable_descriptor BEFORE UPDATE OR DELETE ON catalog_source_descriptors FOR EACH ROW EXECUTE FUNCTION forbid_immutable_change();
CREATE FUNCTION require_catalog_descriptor() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.kind='catalog-entry' AND NOT EXISTS(SELECT 1 FROM catalog_source_descriptors WHERE document_id=NEW.id) THEN RAISE EXCEPTION 'catalog descriptor required' USING ERRCODE='23514'; END IF;
 IF NEW.kind='catalog-entry' AND EXISTS(SELECT 1 FROM copy_origins o JOIN catalog_source_descriptors own ON own.document_id=o.document_id LEFT JOIN catalog_source_descriptors src ON src.document_id=o.source_document_id WHERE o.document_id=NEW.id AND (src.document_id IS NULL OR (own.format,own.role,own.vendor) IS DISTINCT FROM (src.format,src.role,src.vendor))) THEN RAISE EXCEPTION 'catalog derivative descriptor mismatch' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER catalog_descriptor_required AFTER INSERT ON documents DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_catalog_descriptor();
CREATE TABLE catalog_registrations(role text NOT NULL,vendor text,document_id uuid NOT NULL UNIQUE REFERENCES catalog_source_descriptors(document_id),generation uuid NOT NULL,CHECK(valid_catalog_descriptor(role,vendor)),UNIQUE NULLS NOT DISTINCT(role,vendor));
CREATE FUNCTION check_catalog_registration() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM documents d JOIN catalog_source_descriptors c ON c.document_id=d.id WHERE d.id=NEW.document_id AND d.visibility='shared' AND c.role=NEW.role AND c.vendor IS NOT DISTINCT FROM NEW.vendor) THEN RAISE EXCEPTION 'registration requires exact shared catalog descriptor' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER valid_registration BEFORE INSERT OR UPDATE ON catalog_registrations FOR EACH ROW EXECUTE FUNCTION check_catalog_registration();
CREATE TABLE revision_catalog_manifests(revision_id uuid PRIMARY KEY REFERENCES revisions(id),version integer NOT NULL CHECK(version=2),registration_snapshot jsonb NOT NULL CHECK(jsonb_typeof(registration_snapshot)='object' AND registration_snapshot->>'version'='1' AND registration_snapshot->>'complete'='true' AND length(registration_snapshot->>'generation')>0 AND jsonb_typeof(registration_snapshot->'slots')='array'));
CREATE FUNCTION canonical_catalog_json(value jsonb) RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$ DECLARE output text; BEGIN
 CASE jsonb_typeof(value)
 WHEN 'object' THEN SELECT '{'||COALESCE(string_agg(to_jsonb(key)::text||':'||canonical_catalog_json(val),',' ORDER BY key COLLATE "C"),'')||'}' INTO output FROM jsonb_each(value) AS fields(key,val);
 WHEN 'array' THEN SELECT '['||COALESCE(string_agg(canonical_catalog_json(val),',' ORDER BY ordinal),'')||']' INTO output FROM jsonb_array_elements(value) WITH ORDINALITY AS fields(val,ordinal);
 ELSE output:=value::text;
 END CASE; RETURN output;
END $$;
CREATE FUNCTION valid_catalog_metadata(value jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$ DECLARE key text; val jsonb; partkey text; partval jsonb; BEGIN
 IF jsonb_typeof(value)<>'object' OR jsonb_typeof(value->'name') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
 FOR key,val IN SELECT * FROM jsonb_each(value) LOOP
  IF key=ANY(ARRAY['name','legacyName','folder','vendor','slug','label','layoutRole','capability','description','documentation','docs','kind','icon','iconPath']) THEN IF jsonb_typeof(val)<>'string' THEN RETURN false; END IF;
  ELSIF key=ANY(ARRAY['curated','generic','docsUnverified']) THEN IF jsonb_typeof(val)<>'boolean' THEN RETURN false; END IF;
  ELSIF key=ANY(ARRAY['tags','aliases']) THEN IF jsonb_typeof(val)<>'array' THEN RETURN false; END IF; IF EXISTS(SELECT 1 FROM jsonb_array_elements(val) item WHERE jsonb_typeof(item)<>'string') THEN RETURN false; END IF;
  ELSIF key='part' THEN
   IF jsonb_typeof(val)<>'object' THEN RETURN false; END IF;
   FOR partkey,partval IN SELECT * FROM jsonb_each(val) LOOP
    IF partkey='subtitle' THEN IF jsonb_typeof(partval)<>'string' THEN RETURN false; END IF;
    ELSIF partkey='badges' THEN IF jsonb_typeof(partval)<>'array' THEN RETURN false; END IF; IF EXISTS(SELECT 1 FROM jsonb_array_elements(partval) item WHERE jsonb_typeof(item)<>'string') THEN RETURN false; END IF;
    ELSE RETURN false; END IF;
   END LOOP;
  ELSE RETURN false; END IF;
 END LOOP; RETURN true;
END $$;
CREATE TABLE revision_catalog_snapshots(revision_id uuid NOT NULL REFERENCES revision_catalog_manifests(revision_id),reference text NOT NULL CHECK(reference LIKE 'catalog/%'),position integer NOT NULL CHECK(position>=0),requested_references jsonb NOT NULL CHECK(jsonb_typeof(requested_references)='array'),catalog_entry jsonb NOT NULL CHECK(valid_catalog_metadata(catalog_entry)),canonical_metadata text NOT NULL,metadata_hash text NOT NULL CHECK(metadata_hash ~ '^sha256:[a-f0-9]{64}$'),adapter_version text NOT NULL CHECK(adapter_version='atlas-catalog-v1'),icon_index_hash text NOT NULL CHECK(icon_index_hash ~ '^sha256:[a-f0-9]{64}$'),provenance text NOT NULL CHECK(provenance IN('builtin','managed-catalog')),PRIMARY KEY(revision_id,reference),CHECK(reference='catalog/'||(catalog_entry->>'name')),UNIQUE(revision_id,position),CHECK(canonical_metadata=canonical_catalog_json(catalog_entry)),CHECK(metadata_hash='sha256:'||encode(sha256(convert_to(canonical_metadata,'UTF8')),'hex')));
CREATE TABLE revision_catalog_sources(revision_id uuid NOT NULL,reference text NOT NULL,position integer NOT NULL CHECK(position>=0),role text NOT NULL,vendor text,document_id uuid NOT NULL REFERENCES catalog_source_descriptors(document_id),source_revision_id uuid NOT NULL,content_hash text NOT NULL CHECK(content_hash ~ '^sha256:[a-f0-9]{64}$'),source_publication_id uuid,source_target_document_id uuid,CHECK(valid_catalog_descriptor(role,vendor)),CHECK((source_publication_id IS NULL)=(source_target_document_id IS NULL)),FOREIGN KEY(revision_id,reference) REFERENCES revision_catalog_snapshots(revision_id,reference),FOREIGN KEY(document_id,source_revision_id,content_hash) REFERENCES revisions(document_id,id,content_hash),FOREIGN KEY(source_publication_id,source_target_document_id,document_id,source_revision_id) REFERENCES publications(id,document_id,revision_document_id,revision_id),UNIQUE(revision_id,reference,position),UNIQUE NULLS NOT DISTINCT(revision_id,reference,role,vendor));
CREATE FUNCTION check_catalog_source() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM revisions r WHERE r.document_id=NEW.document_id AND r.id=NEW.source_revision_id AND NEW.content_hash='sha256:'||encode(sha256(r.source_bytes),'hex')) OR NOT EXISTS(SELECT 1 FROM catalog_source_descriptors c WHERE c.document_id=NEW.document_id AND c.role=NEW.role AND c.vendor IS NOT DISTINCT FROM NEW.vendor) OR NOT EXISTS(SELECT 1 FROM revision_catalog_snapshots WHERE revision_id=NEW.revision_id AND reference=NEW.reference AND provenance='managed-catalog') OR NOT EXISTS(SELECT 1 FROM revision_catalog_manifests m CROSS JOIN LATERAL jsonb_array_elements(m.registration_snapshot->'slots') slot WHERE m.revision_id=NEW.revision_id AND slot->'descriptor'->>'format'='atlas-catalog-v1' AND slot->'descriptor'->>'role'=NEW.role AND slot->'descriptor'->>'vendor' IS NOT DISTINCT FROM NEW.vendor AND slot->>'documentId'=COALESCE(NEW.source_target_document_id,NEW.document_id)::text) THEN RAISE EXCEPTION 'catalog source descriptor or provenance mismatch' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER valid_catalog_source BEFORE INSERT ON revision_catalog_sources FOR EACH ROW EXECUTE FUNCTION check_catalog_source();
CREATE FUNCTION check_catalog_manifest() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE s record; required jsonb; slot jsonb; required_role text; required_vendor text; BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.revision_catalog_manifests WHERE revision_id=NEW.revision_id) THEN RETURN NEW; END IF;
 FOR s IN SELECT snap.*,m.registration_snapshot FROM public.revision_catalog_snapshots snap JOIN public.revision_catalog_manifests m USING(revision_id) WHERE snap.revision_id=NEW.revision_id LOOP
  IF s.provenance='managed-catalog' AND NOT EXISTS(SELECT 1 FROM public.revision_catalog_sources p WHERE p.revision_id=s.revision_id AND p.reference=s.reference) THEN RAISE EXCEPTION 'managed catalog snapshot requires sources' USING ERRCODE='23514'; END IF;
  required:=jsonb_build_array(jsonb_build_object('role','hierarchy','vendor',NULL));
  required_vendor:=COALESCE(s.catalog_entry->>'vendor',split_part(s.catalog_entry->>'name','/',1));
  IF required_vendor<>'lucide' THEN required:=required||jsonb_build_array(jsonb_build_object('role',CASE WHEN s.catalog_entry ? 'part' THEN 'parts' ELSE 'vendor' END,'vendor',required_vendor)); END IF;
  required_vendor:=split_part(s.catalog_entry->>'icon','/',1);
  IF s.catalog_entry ? 'part' AND required_vendor IS NOT NULL AND required_vendor<>'lucide' THEN required:=required||jsonb_build_array(jsonb_build_object('role','vendor','vendor',required_vendor)); END IF;
  FOR slot IN SELECT * FROM jsonb_array_elements(required) LOOP
   required_role:=slot->>'role';required_vendor:=slot->>'vendor';
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s.registration_snapshot->'slots') registered WHERE registered->'descriptor'->>'role'=required_role AND registered->'descriptor'->>'vendor' IS NOT DISTINCT FROM required_vendor AND (registered->'documentId'='null'::jsonb OR EXISTS(SELECT 1 FROM public.revision_catalog_sources p WHERE p.revision_id=s.revision_id AND p.reference=s.reference AND p.role=required_role AND p.vendor IS NOT DISTINCT FROM required_vendor AND COALESCE(p.source_target_document_id,p.document_id)::text=registered->>'documentId'))) THEN RAISE EXCEPTION 'catalog contributing source closure incomplete' USING ERRCODE='23514'; END IF;
  END LOOP;
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.revision_dependencies WHERE revision_id=NEW.revision_id AND kind='catalog') THEN RAISE EXCEPTION 'v2 manifest cannot retain legacy catalog pin' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER complete_catalog_manifest AFTER INSERT ON revision_catalog_manifests DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_catalog_manifest();
-- One check per manifest, plus one SELECT-only check at permanent revision
-- closure. Targeted SET CONSTRAINTS may run the first early; the permanent seal
-- always revalidates final children before closing. Both scans are linear.
CREATE TRIGGER catalog_revision_closure BEFORE INSERT ON public.revision_manifest_seals FOR EACH ROW EXECUTE FUNCTION public.check_catalog_manifest();
DO $$ DECLARE name text; BEGIN FOREACH name IN ARRAY ARRAY['revision_catalog_manifests','revision_catalog_snapshots','revision_catalog_sources'] LOOP EXECUTE format('CREATE TRIGGER sealed_catalog BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION seal_revision_child()',name); EXECUTE format('CREATE TRIGGER immutable_catalog BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_immutable_change()',name); END LOOP; END $$;
REVOKE ALL ON catalog_source_descriptors,catalog_registrations,revision_catalog_manifests,revision_catalog_snapshots,revision_catalog_sources FROM PUBLIC;
REVOKE ALL ON FUNCTION valid_catalog_descriptor(text,text),check_catalog_descriptor(),require_catalog_descriptor(),check_catalog_registration(),check_catalog_source(),check_catalog_manifest(),canonical_catalog_json(jsonb),valid_catalog_metadata(jsonb),check_dependency_source() FROM PUBLIC;
