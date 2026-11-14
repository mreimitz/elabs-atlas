-- Durable closure survives logical restore even if creation_xid is reused.
-- Exclude parent writers until backfill and deferred triggers are installed.
LOCK TABLE public.documents, public.revisions, public.publications IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public.document_manifest_seals (document_id uuid PRIMARY KEY REFERENCES public.documents(id));
CREATE TABLE public.revision_manifest_seals (revision_id uuid PRIMARY KEY REFERENCES public.revisions(id));
CREATE TABLE public.publication_manifest_seals (publication_id uuid PRIMARY KEY REFERENCES public.publications(id));
INSERT INTO public.document_manifest_seals SELECT id FROM public.documents;
INSERT INTO public.revision_manifest_seals SELECT id FROM public.revisions;
INSERT INTO public.publication_manifest_seals SELECT id FROM public.publications;

-- Even an over-granted DML role may only close a current creation transaction.
-- Early closure is safe; immutable seals cannot be removed or reopened.
CREATE FUNCTION public.check_manifest_seal_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 IF TG_TABLE_NAME='document_manifest_seals' THEN
  IF NOT EXISTS(SELECT 1 FROM public.documents WHERE id=NEW.document_id AND creation_xid=pg_current_xact_id()) THEN RAISE EXCEPTION 'document seal requires creation transaction' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='revision_manifest_seals' THEN
  IF NOT EXISTS(SELECT 1 FROM public.revisions WHERE id=NEW.revision_id AND creation_xid=pg_current_xact_id()) THEN RAISE EXCEPTION 'revision seal requires creation transaction' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='publication_manifest_seals' THEN
  IF NOT EXISTS(SELECT 1 FROM public.publications WHERE id=NEW.publication_id AND creation_xid=pg_current_xact_id()) THEN RAISE EXCEPTION 'publication seal requires creation transaction' USING ERRCODE='23514'; END IF;
 ELSE RAISE EXCEPTION 'unsupported manifest seal' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER valid_seal BEFORE INSERT ON public.document_manifest_seals FOR EACH ROW EXECUTE FUNCTION public.check_manifest_seal_insert();
CREATE TRIGGER valid_seal BEFORE INSERT ON public.revision_manifest_seals FOR EACH ROW EXECUTE FUNCTION public.check_manifest_seal_insert();
CREATE TRIGGER valid_seal BEFORE INSERT ON public.publication_manifest_seals FOR EACH ROW EXECUTE FUNCTION public.check_manifest_seal_insert();
CREATE TRIGGER immutable_seal BEFORE UPDATE OR DELETE ON public.document_manifest_seals FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_seal BEFORE UPDATE OR DELETE ON public.revision_manifest_seals FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_seal BEFORE UPDATE OR DELETE ON public.publication_manifest_seals FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();

-- Trigger-only SECURITY DEFINER allows runtime to have SELECT, never seal DML.
-- At commit these keys/FKs refer only to this transaction's new parents. They
-- acquire no cross-resource mutable-domain locks after the terminal outbox lock.
CREATE FUNCTION public.commit_manifest_seal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
 IF TG_TABLE_SCHEMA<>'public' OR TG_OP<>'INSERT' OR TG_WHEN<>'AFTER' THEN RAISE EXCEPTION 'unsupported seal trigger' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='documents' THEN
  INSERT INTO public.document_manifest_seals(document_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
 ELSIF TG_TABLE_NAME='revisions' THEN
  INSERT INTO public.revision_manifest_seals(revision_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
 ELSIF TG_TABLE_NAME='publications' THEN
  INSERT INTO public.publication_manifest_seals(publication_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
 ELSE RAISE EXCEPTION 'unsupported seal parent' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER commit_manifest_seal AFTER INSERT ON public.documents DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.commit_manifest_seal();
CREATE CONSTRAINT TRIGGER commit_manifest_seal AFTER INSERT ON public.revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.commit_manifest_seal();
CREATE CONSTRAINT TRIGGER commit_manifest_seal AFTER INSERT ON public.publications DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.commit_manifest_seal();

CREATE OR REPLACE FUNCTION public.seal_revision_child() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.revisions WHERE id=NEW.revision_id AND creation_xid=pg_current_xact_id()) OR EXISTS(SELECT 1 FROM public.revision_manifest_seals WHERE revision_id=NEW.revision_id) THEN RAISE EXCEPTION 'revision manifest sealed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.seal_publication_child() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.publications WHERE id=NEW.publication_id AND creation_xid=pg_current_xact_id()) OR EXISTS(SELECT 1 FROM public.publication_manifest_seals WHERE publication_id=NEW.publication_id) THEN RAISE EXCEPTION 'publication manifest sealed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.check_origin() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.documents WHERE id=NEW.document_id AND visibility='private' AND creation_xid=pg_current_xact_id()) OR EXISTS(SELECT 1 FROM public.document_manifest_seals WHERE document_id=NEW.document_id) THEN RAISE EXCEPTION 'origin sealed or not private' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON public.document_manifest_seals, public.revision_manifest_seals, public.publication_manifest_seals FROM PUBLIC;
REVOKE ALL ON FUNCTION public.check_manifest_seal_insert(), public.commit_manifest_seal(), public.seal_revision_child(), public.seal_publication_child(), public.check_origin() FROM PUBLIC;
