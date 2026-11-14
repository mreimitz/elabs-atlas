-- Catalog pin index, once per document (DG-258 fix): 058's
-- refresh_catalog_reference_edges() is a deferred FOR EACH ROW trigger on
-- revision_catalog_snapshots, so a save with N catalog snapshots recomputed
-- the same document N times at COMMIT, and each recompute's DELETE called
-- catalog_reference_edges_of() again for every edge row it checked: the
-- commit grew with the cube of N and a 512-snapshot save hit the ordinary
-- statement timeout.
--
-- The function is replaced in place (same name, signature, owner, SECURITY
-- DEFINER, search path and checks; the two 058 triggers keep calling it):
-- 1. A transaction-local marker (`atlas.catalog_reference_edges_done`, the
--    ids of the documents already recomputed, as `,<id>,` items) lets each
--    document be recomputed once: deferred events fire after the writes that
--    queued them, so the first one already sees the final head, publication
--    and snapshots, and the rest of that document's events skip.
-- 2. The recompute calls catalog_reference_edges_of() once, into an array,
--    then deletes the rows not in it and inserts the missing ones (ON
--    CONFLICT DO NOTHING).
-- A new BEFORE statement-level trigger clears the marker ahead of every
-- write that queues an event (documents insert or head/publication update,
-- snapshot insert). So when deferred events fire before COMMIT (SET
-- CONSTRAINTS ALL IMMEDIATE, the dry run) and the transaction writes again,
-- that write's events recompute again. It is BEFORE because in immediate
-- mode a statement's row events fire ahead of its AFTER statement triggers.
-- A savepoint rollback reverts the marker with the events it discards. The
-- table, its backfill and its rows are unchanged: 058's definition of a
-- source's rows still holds at every COMMIT. Additive: migrations 001-061
-- keep their checksums.
CREATE OR REPLACE FUNCTION public.refresh_catalog_reference_edges() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE affected uuid; done text; wanted public.catalog_reference_edges[];
BEGIN
 IF TG_TABLE_SCHEMA<>'public' OR TG_WHEN<>'AFTER' OR TG_LEVEL<>'ROW' OR TG_OP NOT IN ('INSERT','UPDATE') THEN RAISE EXCEPTION 'unsupported catalog reference edge trigger' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='documents' THEN affected:=NEW.id;
 ELSIF TG_TABLE_NAME='revision_catalog_snapshots' THEN SELECT r.document_id INTO affected FROM public.revisions r WHERE r.id=NEW.revision_id;
 ELSE RAISE EXCEPTION 'unsupported catalog reference edge source' USING ERRCODE='23514';
 END IF;
 IF affected IS NULL THEN RETURN NULL; END IF;
 done:=coalesce(nullif(current_setting('atlas.catalog_reference_edges_done', true), ''), ',');
 IF strpos(done, ','||affected::text||',')>0 THEN RETURN NULL; END IF;
 PERFORM set_config('atlas.catalog_reference_edges_done', done||affected::text||',', true);
 SELECT coalesce(array_agg(ROW(w.source_document_id, w.role, w.reference, w.revision_id, w.publication_id)::public.catalog_reference_edges), '{}')
   INTO wanted FROM public.catalog_reference_edges_of(affected) w;
 DELETE FROM public.catalog_reference_edges e WHERE e.source_document_id=affected AND NOT EXISTS(
   SELECT 1 FROM unnest(wanted) w
    WHERE w.role=e.role AND w.reference=e.reference
      AND w.revision_id IS NOT DISTINCT FROM e.revision_id AND w.publication_id IS NOT DISTINCT FROM e.publication_id);
 INSERT INTO public.catalog_reference_edges(source_document_id, role, reference, revision_id, publication_id)
 SELECT w.source_document_id, w.role, w.reference, w.revision_id, w.publication_id
   FROM unnest(wanted) w
 ON CONFLICT (source_document_id, role, reference) DO NOTHING;
 RETURN NULL;
END $$;

-- Per statement: one call per write statement, whatever its row count, and
-- only a set marker is reset.
CREATE FUNCTION public.reset_catalog_reference_edges_done() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_TABLE_SCHEMA<>'public' OR TG_WHEN<>'BEFORE' OR TG_LEVEL<>'STATEMENT' OR TG_OP NOT IN ('INSERT','UPDATE') OR TG_TABLE_NAME NOT IN ('documents','revision_catalog_snapshots') THEN RAISE EXCEPTION 'unsupported catalog reference edge reset' USING ERRCODE='23514'; END IF;
 IF coalesce(current_setting('atlas.catalog_reference_edges_done', true), '')<>'' THEN
  PERFORM set_config('atlas.catalog_reference_edges_done', '', true);
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER reset_catalog_reference_edges_done BEFORE INSERT OR UPDATE OF head_revision_id, publication_id ON public.documents FOR EACH STATEMENT EXECUTE FUNCTION public.reset_catalog_reference_edges_done();
CREATE TRIGGER reset_catalog_reference_edges_done BEFORE INSERT ON public.revision_catalog_snapshots FOR EACH STATEMENT EXECUTE FUNCTION public.reset_catalog_reference_edges_done();

REVOKE ALL ON FUNCTION public.refresh_catalog_reference_edges(), public.reset_catalog_reference_edges_done() FROM PUBLIC;
