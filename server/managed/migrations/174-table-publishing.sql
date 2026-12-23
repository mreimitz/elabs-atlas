-- rollback: add-only
-- DG-588: tables in Public. A publication of a table either moves the table's
-- own row store to the published document (one pointer, document_id), or
-- shows a copy of its rows. Every copy is a row store like any other, so
-- sorting, filters, sums, pages and links read it with the same statements.
--
-- table_stores.kind:
--   'table'    a table's own rows (every store before this migration).
--   'copy'     a fixed copy of a whole table, taken when a publication was
--              sent. Read only: no row write accepts it (table-rows.mjs).
--   'source'   what a published table shows of a table its readers may not
--              open: only the rows in use, only the columns shown.
--   'numbers'  the added-up values a published table shows of such a table:
--              one row per row of the published table, no source rows.
-- document_id: the document whose rows these are. Null for a store that is
--   no document's own rows: every copy Atlas makes is found by shown_in.
-- shown_in: the document a copy goes with, so the Trash purge removes it:
--   the sent draft until the approval, then the published document.
-- source_store_id, proposal_id: where a copy came from. No foreign keys: the
--   source may be purged while the copy lives on.
-- shown_columns: the reduced definition of a 'source' or 'numbers' store.
-- history_from: the change number the store had when it moved to Public.
--   Changes up to it were made before the move and stay with the publisher.
--
-- table_publication_answers: what the author answered for a proposal: the
--   way its tables go to Public and each question about a source table.
--   One row a proposal, written with it, never changed.
--
-- erase_table_rows (166) is replaced with the same signature and grants: the
--   erased rows also leave every copy taken from the store, each with its
--   own receipt, so reapply_table_erasures covers the copies unchanged.
-- erase_row_comments (166) likewise: the comments on a row go from every
--   document that shows it (table_store_documents).
-- drop_table_copies(stores): removes copies whose proposal was withdrawn or
--   declined, or that a newer publication replaced. It refuses a table's own
--   store, so the runtime needs no DELETE on table_stores.
--
-- Older code never makes such a store and joins stores to documents by
-- document_id, so a store without one is invisible to it: add-only.
ALTER TABLE public.table_stores
  ALTER COLUMN document_id DROP NOT NULL,
  ADD COLUMN kind text NOT NULL DEFAULT 'table'
    CONSTRAINT table_stores_kind_check CHECK (kind IN ('table', 'copy', 'source', 'numbers')),
  ADD COLUMN shown_in uuid CONSTRAINT table_stores_shown_in_fkey REFERENCES public.documents(id),
  ADD COLUMN source_store_id uuid,
  ADD COLUMN proposal_id uuid,
  ADD COLUMN shown_columns jsonb
    CONSTRAINT table_stores_shown_columns_check
      CHECK (shown_columns IS NULL OR jsonb_typeof(shown_columns) = 'object'),
  ADD COLUMN history_from bigint NOT NULL DEFAULT 0
    CONSTRAINT table_stores_history_from_check CHECK (history_from >= 0),
  ADD CONSTRAINT table_stores_owner_check CHECK (
    CASE kind
      WHEN 'table' THEN document_id IS NOT NULL AND shown_in IS NULL
        AND source_store_id IS NULL AND proposal_id IS NULL AND shown_columns IS NULL
      WHEN 'copy' THEN shown_in IS NOT NULL AND source_store_id IS NOT NULL
        AND proposal_id IS NOT NULL AND shown_columns IS NULL
        AND (document_id IS NULL OR document_id = shown_in)
      ELSE document_id IS NULL AND shown_in IS NOT NULL AND source_store_id IS NOT NULL
        AND proposal_id IS NOT NULL AND shown_columns IS NOT NULL
    END);
CREATE INDEX table_stores_source ON public.table_stores(source_store_id) WHERE source_store_id IS NOT NULL;
CREATE INDEX table_stores_shown_in ON public.table_stores(shown_in) WHERE shown_in IS NOT NULL;
CREATE INDEX table_stores_proposal ON public.table_stores(proposal_id) WHERE proposal_id IS NOT NULL;

CREATE TABLE public.table_publication_answers (
  proposal_id uuid PRIMARY KEY REFERENCES public.proposals(id),
  answers jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON public.table_publication_answers FROM PUBLIC;

CREATE FUNCTION public.drop_table_copies(p_stores uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE dropped integer; BEGIN
 IF p_stores IS NULL OR array_position(p_stores, NULL) IS NOT NULL THEN
  RAISE EXCEPTION 'name the copies' USING ERRCODE='22023';
 END IF;
 PERFORM 1 FROM public.table_stores st WHERE st.id=ANY(p_stores) ORDER BY st.id FOR UPDATE;
 IF EXISTS (SELECT 1 FROM public.table_stores st WHERE st.id=ANY(p_stores) AND st.kind='table') THEN
  RAISE EXCEPTION 'a table''s own rows are never dropped' USING ERRCODE='22023';
 END IF;
 DELETE FROM public.table_links k WHERE k.store_id=ANY(p_stores) OR k.target_store_id=ANY(p_stores);
 DELETE FROM public.table_offer_dismissals o WHERE o.store_id=ANY(p_stores) OR o.target_store_id=ANY(p_stores);
 DELETE FROM public.table_row_changes h WHERE h.store_id=ANY(p_stores);
 DELETE FROM public.table_rows t WHERE t.store_id=ANY(p_stores);
 DELETE FROM public.table_stores st WHERE st.id=ANY(p_stores);
 GET DIAGNOSTICS dropped = ROW_COUNT;
 RETURN dropped;
END $$;
REVOKE ALL ON FUNCTION public.drop_table_copies(uuid[]) FROM PUBLIC;

-- The documents a store's rows are commented on in: its own, and the drafts of
-- it when it is in Public (a table that moved keeps its earlier comments on
-- the draft). Nobody comments on a row of a copy (comment-anchors-table.mjs).
CREATE FUNCTION public.table_store_documents(p_store uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(array_agg(x.id), '{}') FROM (
  SELECT st.document_id AS id FROM public.table_stores st WHERE st.id=p_store AND st.document_id IS NOT NULL
  UNION SELECT d.id FROM public.table_stores st JOIN public.documents d ON d.published_as=st.document_id WHERE st.id=p_store) x
$$;
REVOKE ALL ON FUNCTION public.table_store_documents(uuid) FROM PUBLIC;

-- 166's function, over every one of those documents.
CREATE OR REPLACE FUNCTION public.erase_row_comments(p_store uuid, p_rows uuid[]) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE docs uuid[]; tenant uuid; threads uuid[]; pictures uuid[]; free uuid[];
 unused text; run uuid; touched uuid[]; BEGIN
 SELECT st.tenant_id INTO tenant FROM public.table_stores st WHERE st.id=p_store;
 IF NOT FOUND OR p_rows IS NULL OR cardinality(p_rows) = 0 THEN
  RETURN '{}';
 END IF;
 docs := public.table_store_documents(p_store);
 -- The row threads of every document that shows these rows, locked.
 SELECT coalesce(array_agg(x.id), '{}') INTO threads FROM (
   SELECT t.id FROM public.comment_threads t
   WHERE t.document_id=ANY(docs) AND t.anchor->>'kind'='row'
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

-- 166's function, with the copies at its end.
CREATE OR REPLACE FUNCTION public.erase_table_rows(p_store uuid, p_rows uuid[], p_actor uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE tenant uuid; erased integer; copied uuid; deleted uuid[]; talked uuid[]; BEGIN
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
 PERFORM 1 FROM public.comment_threads t
  WHERE t.document_id=ANY(public.table_store_documents(p_store)) AND t.anchor->>'kind'='row' AND t.anchor->>'rowId' = ANY(p_rows::text[])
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
 -- DG-588: the same rows in every copy taken from this store, after it: a
 -- copy is taken under this store's lock, so none is made meanwhile.
 FOR copied IN SELECT st.id FROM public.table_stores st WHERE st.source_store_id=p_store ORDER BY st.id LOOP
  PERFORM public.erase_table_rows(copied, p_rows, p_actor);
 END LOOP;
 RETURN erased;
END $$;
