-- rollback: add-only
-- DG-593: an erased row also leaves the cells it was shown in.
-- (185 is a placeholder: the number is settled when this lands.)
--
-- The fixed copy a published chart shows (table_stores.source_document_id set,
-- migration 177) holds values read from other tables: the name of a linked row,
-- a value looked up through it, also over two tables, or a formula over either.
-- Until now an erasure reached such a copy only by its own rows.
--
-- The origins of a cell: a table_links entry whose store_id is such a copy says
--   that the cell (row_id, column_key) was worked out with the row
--   (target_store_id, target_row_id). One entry for each row on the way, so a
--   value looked up over two tables names both. target_store_id is always the
--   table's own store, never a copy of it. A sum, an average and a count have
--   none and stay, also over one row; the largest and the smallest value are
--   one row's value and have theirs. The entry holds no value and no name. No
--   new table or column.
-- empty_copied_cells(copy, store, rows): empties every cell of one copy that one
--   of these rows is an origin of, as a whole, takes all origins of these cells
--   away and corrects the copy's bytes. It answers which of the rows were an
--   origin. The caller holds the copy. The two functions below call it as
--   their owner; the server calls it before it deletes rows, with its own
--   rights (SECURITY INVOKER; the grant is in 20-runtime-grants.sql).
-- erase_table_rows: the text of 174 (174-table-publishing.sql, the newest),
--   and the cells these rows are an origin of. A row known only as an origin
--   gets its receipt too, as one known only by a link always did.
-- reapply_table_erasures: the text of 180 (180-table-copy-erasures.sql, the
--   newest), and the same for every receipt, so a copy brought back from a row
--   dump does not show an erased row's value. A second call still answers 0.
--   Both keep their signature, and with it their owner and grants.
--
-- Lock order: the table's own store, then all copies in one list by id, those
-- of the table and those with an origin in it alike.
--
-- A copy taken before this has no origins and none are filled in: nothing says
-- which rows a stored value came from. It loses the table's own rows, as
-- before, and keeps the values of others until it is taken anew. No release has
-- taken such a copy yet. Older code calls both functions as before: add-only.
CREATE FUNCTION public.empty_copied_cells(p_copy uuid, p_store uuid, p_rows uuid[]) RETURNS uuid[]
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE named uuid[]; BEGIN
 WITH hit AS (
   SELECT k.row_id, k.column_key, k.target_row_id FROM public.table_links k
   WHERE k.store_id=p_copy AND k.target_store_id=p_store AND k.target_row_id=ANY(p_rows)
     AND EXISTS (SELECT 1 FROM public.table_stores cp WHERE cp.id=p_copy AND cp.source_document_id IS NOT NULL)),
 cell AS (SELECT row_id, array_agg(DISTINCT column_key) AS keys FROM hit GROUP BY row_id),
 o AS (
   DELETE FROM public.table_links k USING cell
   WHERE k.store_id=p_copy AND k.row_id=cell.row_id AND k.column_key=ANY(cell.keys)),
 was AS (
   SELECT t.id, octet_length(t.cells::text) AS size
   FROM public.table_rows t JOIN cell ON cell.row_id=t.id WHERE t.store_id=p_copy),
 emptied AS (
   UPDATE public.table_rows t SET cells=t.cells - cell.keys FROM cell
   WHERE t.store_id=p_copy AND t.id=cell.row_id
   RETURNING t.id, octet_length(t.cells::text) AS size),
 s AS (
   UPDATE public.table_stores st
   SET bytes=st.bytes - (SELECT COALESCE(sum(was.size - emptied.size), 0) FROM was JOIN emptied ON emptied.id=was.id)
   WHERE st.id=p_copy AND EXISTS (SELECT 1 FROM cell))
 SELECT coalesce(array_agg(DISTINCT hit.target_row_id), '{}') INTO named FROM hit;
 RETURN named;
END $$;
REVOKE ALL ON FUNCTION public.empty_copied_cells(uuid, uuid, uuid[]) FROM PUBLIC;

-- 174's function, with the cells before its deletes.
CREATE OR REPLACE FUNCTION public.erase_table_rows(p_store uuid, p_rows uuid[], p_actor uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE tenant uuid; erased integer; copies uuid[]; copied uuid; named uuid[] := '{}'; deleted uuid[]; talked uuid[]; BEGIN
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
 -- Every copy this reaches, held at once. The cells first: below, the entries
 -- that name these rows go. None is added meanwhile, as a copy is taken under
 -- the stores of every table it reads.
 SELECT coalesce(array_agg(x.id ORDER BY x.id), '{}') INTO copies FROM (
   SELECT st.id FROM public.table_stores st
   WHERE st.id IN (
     SELECT cp.id FROM public.table_stores cp WHERE cp.source_store_id=p_store
     UNION SELECT k.store_id FROM public.table_links k
       JOIN public.table_stores cp ON cp.id=k.store_id AND cp.source_document_id IS NOT NULL
      WHERE k.target_store_id=p_store AND k.target_row_id=ANY(p_rows))
   ORDER BY st.id FOR NO KEY UPDATE OF st) x;
 FOREACH copied IN ARRAY copies LOOP
  named := named || public.empty_copied_cells(copied, p_store, p_rows);
 END LOOP;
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
 gone AS (SELECT id FROM r UNION SELECT row_id FROM c UNION SELECT row_id FROM l UNION SELECT unnest(named)),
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
 FOR copied IN SELECT st.id FROM public.table_stores st WHERE st.id=ANY(copies) AND st.source_store_id=p_store ORDER BY st.id LOOP
  PERFORM public.erase_table_rows(copied, p_rows, p_actor);
 END LOOP;
 RETURN erased;
END $$;

-- 180's function, with the cells of each copy.
CREATE OR REPLACE FUNCTION public.reapply_table_erasures(p_tenant uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE copies boolean; store uuid; source uuid; origin uuid; origins uuid[]; named uuid[]; ids uuid[]; deleted uuid[]; talked uuid[]; found_ids integer; total integer := 0; BEGIN
 IF p_tenant IS NULL THEN
  RAISE EXCEPTION 'name the workspace' USING ERRCODE='22023';
 END IF;
 FOREACH copies IN ARRAY ARRAY[false, true] LOOP
  FOR store, source IN
    SELECT st.id, st.source_store_id FROM public.table_stores st
    WHERE st.tenant_id=p_tenant AND (st.kind<>'table')=copies
      AND (EXISTS (SELECT 1 FROM public.table_erasures e
          WHERE e.store_id IN (st.id, st.source_store_id) AND e.tenant_id=p_tenant)
        OR (st.source_document_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.table_links k
          JOIN public.table_erasures e ON e.store_id=k.target_store_id AND e.row_id=k.target_row_id AND e.tenant_id=p_tenant
          WHERE k.store_id=st.id)))
    ORDER BY st.id
    FOR NO KEY UPDATE OF st
  LOOP
   -- The cells of a copy that an erased row of any table is an origin of.
   named := '{}';
   FOR origin, origins IN
     SELECT k.target_store_id, array_agg(DISTINCT k.target_row_id) FROM public.table_links k
     JOIN public.table_stores cp ON cp.id=k.store_id AND cp.source_document_id IS NOT NULL
     JOIN public.table_erasures e ON e.store_id=k.target_store_id AND e.row_id=k.target_row_id AND e.tenant_id=p_tenant
     WHERE k.store_id=store GROUP BY k.target_store_id
   LOOP
    named := named || public.empty_copied_cells(store, origin, origins);
   END LOOP;
   SELECT coalesce(array_agg(DISTINCT e.row_id), '{}') INTO ids FROM public.table_erasures e
    WHERE e.store_id IN (store, source) AND e.tenant_id=p_tenant;
   PERFORM 1 FROM public.comment_threads t
    WHERE t.document_id=ANY(public.table_store_documents(store)) AND t.anchor->>'kind'='row' AND t.anchor->>'rowId' = ANY(ids::text[])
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
        -- A copy's origins stay for its own turn, which empties their cells.
        OR (k.target_store_id=store AND k.target_row_id=ANY(ids)
          AND NOT EXISTS (SELECT 1 FROM public.table_stores cp WHERE cp.id=k.store_id AND cp.source_document_id IS NOT NULL))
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
   FROM (SELECT unnest(deleted) UNION SELECT unnest(talked) UNION SELECT unnest(named)) f;
   total := total + found_ids;
  END LOOP;
 END LOOP;
 RETURN total;
END $$;
