-- rollback: add-only
-- DG-615: erasing a table row erases the comments on it. A row comment is a
-- thread anchored {kind: 'row', rowId} on the table's own document (DG-584,
-- migration 151). Erasing the row, or applying its receipt again after a
-- restore, now also deletes every such thread with all that hangs from it:
-- its entries (bodies, replies, suggestions), its people and read marks, its
-- notifications, the published copy of its place (columns of the thread) and
-- the pictures its entries show, bytes included.
--
-- Where a comment picture lives: comment_pictures links the picture to its
-- document; its metadata is an asset_objects row and its bytes an
-- asset_bytes row in this database. There is no object store: deleting those
-- rows deletes the bytes. A picture is removed with its asset only when
-- nothing else names that asset (every other foreign key into asset_objects
-- is checked, as the Trash purge's removeUnusedAssets does); a picture whose
-- asset something else still names loses only its comment link.
--
-- asset_objects and asset_bytes refuse every DELETE (immutable_record). This
-- migration adds a second, narrow unlock to forbid_immutable_change(): a row
-- DELETE on asset_objects or asset_bytes passes inside a transaction that
-- inserted its own table_erasure_runs receipt and named it in the setting
-- atlas.erasure_run. Only erase_row_comments() writes such a receipt, only
-- when it removes at least one picture, and it clears the setting before it
-- returns. The Trash purge's unlock and its list of tables are unchanged
-- (the whole list of migration 148, in the same order). The runtime holds no
-- privilege on table_erasure_runs and no DELETE on either asset table, so it
-- can never use the unlock itself.
--
-- table_erasure_runs: one receipt per call that removed pictures: an id, the
--   workspace, the table store and how many pictures went. No content.
--   Append-only (immutable_record), no foreign key, never in a backup.
--
-- erase_row_comments(store, rows): deletes the row threads of the store's
--   document whose rowId is one of the rows, with the above, and answers the
--   row ids that had a thread. It locks the threads first, so a reply being
--   written commits before the erase reads its picture, and none can be
--   added after. Not granted to anyone: erase_table_rows and
--   reapply_table_erasures call it as its owner.
--
-- erase_table_rows (164) and reapply_table_erasures (165) are replaced with
--   the same signatures (their grants stay) and call it after they delete the
--   rows. A row id with only a comment left counts as erased, writes a
--   receipt (erase) or counts as found (reapply). reapply matches threads by
--   the receipt's row id, whether or not the restore brought the row back.
--
-- Additive for older releases: older code never reads table_erasure_runs or
-- sets atlas.erasure_run. Rollback: deploy the previous release; erased
-- comments stay erased.
CREATE TABLE public.table_erasure_runs (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  store_id uuid NOT NULL,
  pictures integer NOT NULL CHECK (pictures > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  creation_xid xid8 NOT NULL DEFAULT pg_current_xact_id()
);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.table_erasure_runs
  FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_seal BEFORE TRUNCATE ON public.table_erasure_runs
  FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.table_erasure_runs FROM PUBLIC;

-- 148's function with the second unlock after the first. The first unlock's
-- table list is 148's, unchanged.
CREATE OR REPLACE FUNCTION public.forbid_immutable_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE run text; BEGIN
 IF TG_OP='DELETE' AND TG_LEVEL='ROW' AND TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME = ANY(ARRAY[
   'asset_bytes','asset_objects','asset_uploads','catalog_source_descriptors',
   'chart_conversions','revision_conversions',
   'content_theme_publications','copy_origins','document_block_revisions',
   'document_import_sources','document_manifest_seals',
   'document_publication_designs','export_part_seals','export_parts','exports',
   'proposal_display_metadata','proposal_manifest_seals',
   'publication_dependencies','publication_display_metadata',
   'publication_manifest_seals','publications','review_approval_receipts',
   'revision_assets','revision_block_pins','revision_catalog_manifests',
   'revision_catalog_snapshots','revision_catalog_sources',
   'revision_dependencies','revision_digests','revision_manifest_seals',
   'revision_override_bases','revision_summary_edits','revisions',
   'story_publication_templates','template_migration_diagnostics',
   'template_review_stories']) THEN
  run := current_setting('atlas.purge_run', true);
  IF run ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   AND EXISTS(SELECT 1 FROM public.trash_purges p
    WHERE p.id=run::uuid AND p.creation_xid=pg_current_xact_id()) THEN
   RETURN OLD;
  END IF;
 END IF;
 -- DG-615: the pictures of an erased row's comments.
 IF TG_OP='DELETE' AND TG_LEVEL='ROW' AND TG_TABLE_SCHEMA='public'
   AND TG_TABLE_NAME IN ('asset_bytes','asset_objects') THEN
  run := current_setting('atlas.erasure_run', true);
  IF run ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   AND EXISTS(SELECT 1 FROM public.table_erasure_runs r
    WHERE r.id=run::uuid AND r.creation_xid=pg_current_xact_id()) THEN
   RETURN OLD;
  END IF;
 END IF;
 RAISE EXCEPTION 'immutable record' USING ERRCODE='23514';
END $$;

CREATE FUNCTION public.erase_row_comments(p_store uuid, p_rows uuid[]) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE doc uuid; tenant uuid; threads uuid[]; pictures uuid[]; free uuid[];
 unused text; run uuid; touched uuid[]; BEGIN
 SELECT st.document_id, st.tenant_id INTO doc, tenant FROM public.table_stores st WHERE st.id=p_store;
 IF NOT FOUND OR p_rows IS NULL OR cardinality(p_rows) = 0 THEN
  RETURN '{}';
 END IF;
 -- The row threads of this table's own document, locked.
 SELECT coalesce(array_agg(x.id), '{}') INTO threads FROM (
   SELECT t.id FROM public.comment_threads t
   WHERE t.document_id=doc AND t.anchor->>'kind'='row'
     AND t.anchor->>'rowId' = ANY(p_rows::text[])
   ORDER BY t.id FOR UPDATE) x;
 IF cardinality(threads) = 0 THEN
  RETURN '{}';
 END IF;
 SELECT coalesce(array_agg(DISTINCT e.picture_id), '{}') INTO pictures
 FROM public.comment_entries e
 WHERE e.thread_id = ANY(threads) AND e.picture_id IS NOT NULL;
 -- An asset goes only when nothing but its comment link names it: every
 -- single-column foreign key into asset_objects(id) except comment_pictures.
 SELECT string_agg(format('NOT EXISTS (SELECT 1 FROM %s x WHERE x.%I=a.id)',
          c.conrelid::regclass, att.attname), ' AND ' ORDER BY c.conname)
   INTO unused
 FROM pg_constraint c
 JOIN pg_attribute att ON att.attrelid=c.conrelid AND att.attnum=c.conkey[1]
 JOIN pg_attribute ref ON ref.attrelid=c.confrelid AND ref.attnum=c.confkey[1]
 WHERE c.contype='f' AND c.confrelid='public.asset_objects'::regclass
   AND cardinality(c.conkey)=1 AND ref.attname='id'
   AND c.conrelid <> 'public.comment_pictures'::regclass;
 EXECUTE format(
   'SELECT coalesce(array_agg(y.id), ''{}'') FROM (SELECT a.id FROM public.asset_objects a WHERE a.id = ANY($1) AND %s ORDER BY a.id FOR UPDATE) y',
   coalesce(unused, 'true'))
   INTO free USING pictures;
 IF cardinality(free) > 0 THEN
  run := gen_random_uuid();
  INSERT INTO public.table_erasure_runs(id, tenant_id, store_id, pictures)
  VALUES (run, tenant, p_store, cardinality(free));
  PERFORM set_config('atlas.erasure_run', run::text, true);
 END IF;
 WITH n AS (
   DELETE FROM public.notification_entries x WHERE x.thread_id = ANY(threads) RETURNING 1),
 p AS (
   DELETE FROM public.comment_participants x WHERE x.thread_id = ANY(threads) RETURNING 1),
 e AS (
   DELETE FROM public.comment_entries x WHERE x.thread_id = ANY(threads) RETURNING 1),
 th AS (
   DELETE FROM public.comment_threads x WHERE x.id = ANY(threads)
   RETURNING (x.anchor->>'rowId')::uuid AS row_id),
 cp AS (
   DELETE FROM public.comment_pictures x WHERE x.asset_id = ANY(pictures) RETURNING 1),
 b AS (
   DELETE FROM public.asset_bytes x USING public.asset_objects a
   WHERE a.id = ANY(free) AND x.object_key=a.object_key RETURNING 1),
 o AS (
   DELETE FROM public.asset_objects x WHERE x.id = ANY(free) RETURNING 1)
 SELECT coalesce(array_agg(DISTINCT th.row_id), '{}') INTO touched FROM th;
 IF run IS NOT NULL THEN
  PERFORM set_config('atlas.erasure_run', '', true);
 END IF;
 RETURN touched;
END $$;
REVOKE ALL ON FUNCTION public.erase_row_comments(uuid, uuid[]) FROM PUBLIC;

-- 164's function; the row comments go after the rows, so a comment being
-- written on a row (which holds that row, comment-anchors-table.mjs) commits
-- before the erase reads its threads. The rows' threads are locked first,
-- before the rows: a comment moved to another row (reattach) holds its thread
-- and then the target row, so taking the threads first keeps the same order
-- and the two never deadlock (DG-615 S4 review L1). A thread moved onto an
-- erased row after this lock is found by erase_row_comments.
CREATE OR REPLACE FUNCTION public.erase_table_rows(p_store uuid, p_rows uuid[], p_actor uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE tenant uuid; erased integer; deleted uuid[]; talked uuid[]; BEGIN
 IF p_store IS NULL OR p_actor IS NULL OR p_rows IS NULL
    OR cardinality(p_rows) < 1 OR cardinality(p_rows) > 500
    OR array_position(p_rows, NULL) IS NOT NULL THEN
  RAISE EXCEPTION 'erase 1 to 500 rows of one table' USING ERRCODE='22023';
 END IF;
 SELECT st.tenant_id INTO tenant FROM public.table_stores st WHERE st.id=p_store FOR NO KEY UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'no such table store' USING ERRCODE='22023';
 END IF;
 -- The receipt names a person of the table's own workspace only.
 PERFORM 1 FROM public.subjects su WHERE su.id=p_actor AND su.tenant_id=tenant;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'the actor is not a person of this table''s workspace' USING ERRCODE='22023';
 END IF;
 PERFORM 1 FROM public.comment_threads t JOIN public.table_stores st ON st.document_id=t.document_id
  WHERE st.id=p_store AND t.anchor->>'kind'='row' AND t.anchor->>'rowId' = ANY(p_rows::text[])
  ORDER BY t.id FOR UPDATE OF t;
 WITH r AS (
   DELETE FROM public.table_rows t WHERE t.store_id=p_store AND t.id=ANY(p_rows)
   RETURNING t.id, octet_length(t.cells::text) AS size),
 c AS (
   DELETE FROM public.table_row_changes h WHERE h.store_id=p_store AND h.row_id=ANY(p_rows)
   RETURNING h.row_id),
 l AS (
   DELETE FROM public.table_links k
   WHERE (k.store_id=p_store AND k.row_id=ANY(p_rows))
      OR (k.target_store_id=p_store AND k.target_row_id=ANY(p_rows))
   RETURNING CASE WHEN k.store_id=p_store AND k.row_id=ANY(p_rows) THEN k.row_id ELSE k.target_row_id END AS row_id),
 gone AS (SELECT id FROM r UNION SELECT row_id FROM c UNION SELECT row_id FROM l),
 s AS (
   UPDATE public.table_stores st
   SET row_count=st.row_count - (SELECT count(*) FROM r),
       bytes=st.bytes - (SELECT COALESCE(sum(size), 0) FROM r)
   WHERE st.id=p_store)
 SELECT coalesce(array_agg(id), '{}') INTO deleted FROM gone;
 talked := public.erase_row_comments(p_store, p_rows);
 WITH gone AS (SELECT unnest(deleted) AS id UNION SELECT unnest(talked)),
 e AS (
   INSERT INTO public.table_erasures(store_id, row_id, tenant_id, actor)
   SELECT p_store, gone.id, tenant, p_actor FROM gone
   ON CONFLICT (store_id, row_id) DO NOTHING)
 SELECT count(*)::int INTO erased FROM gone;
 RETURN erased;
END $$;

-- 165's function; the comments of each receipt's row go too, matched by the
-- receipt's row id, their threads locked before the rows as above.
CREATE OR REPLACE FUNCTION public.reapply_table_erasures(p_tenant uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE store uuid; ids uuid[]; deleted uuid[]; talked uuid[]; found_ids integer; total integer := 0; BEGIN
 IF p_tenant IS NULL THEN
  RAISE EXCEPTION 'name the workspace' USING ERRCODE='22023';
 END IF;
 FOR store IN
   SELECT st.id FROM public.table_stores st
   WHERE st.tenant_id=p_tenant
     AND EXISTS (SELECT 1 FROM public.table_erasures e WHERE e.store_id=st.id AND e.tenant_id=p_tenant)
   ORDER BY st.id
   FOR NO KEY UPDATE OF st
 LOOP
  SELECT array_agg(e.row_id) INTO ids FROM public.table_erasures e
   WHERE e.store_id=store AND e.tenant_id=p_tenant;
  PERFORM 1 FROM public.comment_threads t JOIN public.table_stores st ON st.document_id=t.document_id
   WHERE st.id=store AND t.anchor->>'kind'='row' AND t.anchor->>'rowId' = ANY(ids::text[])
   ORDER BY t.id FOR UPDATE OF t;
  WITH r AS (
    DELETE FROM public.table_rows t WHERE t.store_id=store AND t.id=ANY(ids)
    RETURNING t.id, octet_length(t.cells::text) AS size),
  c AS (
    DELETE FROM public.table_row_changes h WHERE h.store_id=store AND h.row_id=ANY(ids)
    RETURNING h.row_id),
  l AS (
    DELETE FROM public.table_links k
    WHERE (k.store_id=store AND k.row_id=ANY(ids))
       OR (k.target_store_id=store AND k.target_row_id=ANY(ids))
    RETURNING CASE WHEN k.store_id=store AND k.row_id=ANY(ids) THEN k.row_id ELSE k.target_row_id END AS row_id),
  gone AS (SELECT id FROM r UNION SELECT row_id FROM c UNION SELECT row_id FROM l),
  s AS (
    UPDATE public.table_stores st
    SET row_count=st.row_count - (SELECT count(*) FROM r),
        bytes=st.bytes - (SELECT COALESCE(sum(size), 0) FROM r)
    WHERE st.id=store)
  SELECT coalesce(array_agg(id), '{}') INTO deleted FROM gone;
  talked := public.erase_row_comments(store, ids);
  SELECT count(*)::int INTO found_ids
  FROM (SELECT unnest(deleted) UNION SELECT unnest(talked)) f;
  total := total + found_ids;
 END LOOP;
 RETURN total;
END $$;
