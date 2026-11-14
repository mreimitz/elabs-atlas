-- Additive B2 upgrade. Permanent content/seal tables and creation XIDs are unchanged.
LOCK TABLE documents,folders IN SHARE ROW EXCLUSIVE MODE;
CREATE OR REPLACE FUNCTION guard_document_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF (NEW.id,NEW.kind,NEW.visibility,NEW.created_at,NEW.creation_xid) IS DISTINCT FROM (OLD.id,OLD.kind,OLD.visibility,OLD.created_at,OLD.creation_xid) OR (OLD.visibility='private' AND NEW.owner_id IS DISTINCT FROM OLD.owner_id) THEN RAISE EXCEPTION 'document identity immutable' USING ERRCODE='23514'; END IF;
 IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'document version must advance' USING ERRCODE='23514'; END IF;
 IF NEW.owner_id IS DISTINCT FROM OLD.owner_id AND NOT EXISTS(SELECT 1 FROM subjects n JOIN subjects o ON n.tenant_id=o.tenant_id WHERE n.id=NEW.owner_id AND o.id=OLD.owner_id) THEN RAISE EXCEPTION 'owner tenant mismatch' USING ERRCODE='23514'; END IF;
 IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL AND EXISTS(SELECT 1 FROM publications WHERE revision_document_id=OLD.id AND document_id<>OLD.id) THEN RAISE EXCEPTION 'retained publication container' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
CREATE FUNCTION guard_folder_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.id IS DISTINCT FROM OLD.id OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'folder identity/version invalid' USING ERRCODE='23514'; END IF; RETURN NEW; END $$;
CREATE TRIGGER folder_version BEFORE UPDATE ON folders FOR EACH ROW EXECUTE FUNCTION guard_folder_version();
CREATE FUNCTION require_folder_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM audit WHERE resource_id=NEW.id AND resource_version=NEW.version AND creation_xid=pg_current_xact_id()) THEN RAISE EXCEPTION 'folder audit required' USING ERRCODE='23514'; END IF; RETURN NULL; END $$;
CREATE CONSTRAINT TRIGGER folder_audit AFTER INSERT OR UPDATE ON folders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_folder_audit();
CREATE TABLE move_previews (
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL,actor_id uuid NOT NULL REFERENCES subjects(id),session_id uuid NOT NULL REFERENCES sessions(id),
 session_version bigint NOT NULL CHECK(session_version>0),identity_version text NOT NULL CHECK(length(identity_version) BETWEEN 1 AND 256),
 policy_epoch bigint NOT NULL CHECK(policy_epoch>=0),resource_kind text NOT NULL CHECK(resource_kind IN('folder','document')),
 resource_id uuid NOT NULL,resource_version bigint NOT NULL CHECK(resource_version>0),destination_folder_id uuid NOT NULL REFERENCES folders(id),
 destination_version bigint NOT NULL CHECK(destination_version>0),proof_digest text NOT NULL CHECK(proof_digest ~ '^sha256:[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),CHECK(expires_at>created_at AND expires_at<=created_at+interval '5 minutes')
);
CREATE INDEX move_previews_expiry ON move_previews(expires_at,id);
CREATE INDEX move_previews_actor ON move_previews(tenant_id,actor_id,session_id,id);
CREATE FUNCTION guard_live_publication_container() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 PERFORM id FROM documents WHERE id=NEW.revision_document_id FOR SHARE;
 IF EXISTS(SELECT 1 FROM documents WHERE id=NEW.revision_document_id AND deleted_at IS NOT NULL) THEN RAISE EXCEPTION 'publication container deleted' USING ERRCODE='23514'; END IF; RETURN NEW; END $$;
CREATE TRIGGER live_publication_container BEFORE INSERT ON publications FOR EACH ROW EXECUTE FUNCTION guard_live_publication_container();
