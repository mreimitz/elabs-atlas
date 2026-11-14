-- Who may see a folder published to Public (owner request 2026-11-06): the
-- person publishing a folder chooses "Everyone in Atlas" or "Only people I
-- choose". A publication now records that choice with its snapshot:
-- reader_ids is NULL for everyone, or the people (subjects of the same
-- tenant, at most 50, never the requester, no repeats) who may read the
-- Public folder the publication creates. On approval the new Public folder
-- becomes a hidden boundary: only those people, its owners (the requester
-- and the owners of the Public folder above, who stay co-owners), and
-- administrators see it.
--
-- The column is added nullable, so every earlier publication reads as
-- "everyone", which is what it was. Nothing existing is rewritten.
ALTER TABLE public.folder_publications ADD COLUMN reader_ids uuid[];
ALTER TABLE public.folder_publications ADD CONSTRAINT folder_publication_readers_shape
  CHECK (reader_ids IS NULL OR (cardinality(reader_ids) BETWEEN 1 AND 50 AND array_position(reader_ids, NULL) IS NULL AND NOT (requester_id = ANY(reader_ids))));

-- A new publication is submitted, at version 1, by a requester of its
-- tenant; every chosen reader is a distinct subject of the same tenant.
CREATE OR REPLACE FUNCTION public.guard_folder_publication_initial() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.status<>'submitted' OR NEW.version<>1 OR NEW.decision_actor_id IS NOT NULL OR NEW.creation_xid<>pg_current_xact_id() OR NOT EXISTS(SELECT 1 FROM public.subjects s WHERE s.id=NEW.requester_id AND s.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'initial folder publication required' USING ERRCODE='23514'; END IF;
 IF NEW.reader_ids IS NOT NULL AND (
   (SELECT count(DISTINCT r) FROM unnest(NEW.reader_ids) r) <> cardinality(NEW.reader_ids)
   OR (SELECT count(*) FROM public.subjects s WHERE s.id=ANY(NEW.reader_ids) AND s.tenant_id=NEW.tenant_id) <> cardinality(NEW.reader_ids))
 THEN RAISE EXCEPTION 'folder publication readers must be distinct people of the tenant' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- One decision, from 'submitted': the snapshot, now with its readers,
-- never changes; the rest is unchanged from migration 037.
CREATE OR REPLACE FUNCTION public.guard_folder_publication_decision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'folder publication version must advance' USING ERRCODE='23514'; END IF;
 IF (NEW.id,NEW.tenant_id,NEW.mode,NEW.requester_id,NEW.source_folder_id,NEW.destination_folder_id,NEW.public_folder_id,NEW.summary,NEW.created_at,NEW.creation_xid,NEW.reader_ids) IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.mode,OLD.requester_id,OLD.source_folder_id,OLD.destination_folder_id,OLD.public_folder_id,OLD.summary,OLD.created_at,OLD.creation_xid,OLD.reader_ids) THEN RAISE EXCEPTION 'folder publication snapshot immutable' USING ERRCODE='23514'; END IF;
 IF OLD.status<>'submitted' OR NEW.status NOT IN('approved','rejected','withdrawn') THEN RAISE EXCEPTION 'invalid folder publication transition' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.subjects s WHERE s.id=NEW.decision_actor_id AND s.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'decision tenant mismatch' USING ERRCODE='23514'; END IF;
 IF NEW.mode='direct' AND (NEW.decision_actor_id<>NEW.requester_id OR NEW.creation_xid<>pg_current_xact_id()) THEN RAISE EXCEPTION 'direct publication is its requester''s, at once' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
