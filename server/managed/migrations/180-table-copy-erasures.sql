-- rollback: add-only
-- DG-593: applying the erasure receipts again also reaches the copies.
--
-- A row dump holds the copies that publications show (table_stores.kind other
-- than 'table', migrations 174 and 177) as they were when it was taken. An
-- erasure writes a receipt for the table's own store, and one for each copy it
-- found at that moment (erase_table_rows, 174). A copy that was not there then,
-- because it was lost or had been replaced, has no receipt of its own: brought
-- back from the dump, it would show the erased row again.
--
-- reapply_table_erasures (166) is replaced with the same signature. Replacing
--   keeps its owner and its grants. New: a copy also loses the rows that a
--   receipt of its source names (source_store_id). The receipts have no foreign
--   key and outlive the source, so this holds when the source is purged, and
--   when the receipts arrive after the copy came back (erasures apply).
--   Also new: the comment threads it locks first are those of every document
--   that shows the rows, as in erase_table_rows (174).
--
-- Lock order: the tables' own stores in id order, then the copies in id order,
-- as a delete or an erasure takes them. It writes no receipt; a second call
-- finds nothing and answers 0. Older code calls it as before: add-only.
CREATE OR REPLACE FUNCTION public.reapply_table_erasures(p_tenant uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE copies boolean; store uuid; source uuid; ids uuid[]; deleted uuid[]; talked uuid[]; found_ids integer; total integer := 0; BEGIN
 IF p_tenant IS NULL THEN
  RAISE EXCEPTION 'name the workspace' USING ERRCODE='22023';
 END IF;
 FOREACH copies IN ARRAY ARRAY[false, true] LOOP
  FOR store, source IN
    SELECT st.id, st.source_store_id FROM public.table_stores st
    WHERE st.tenant_id=p_tenant AND (st.kind<>'table')=copies
      AND EXISTS (SELECT 1 FROM public.table_erasures e
        WHERE e.store_id IN (st.id, st.source_store_id) AND e.tenant_id=p_tenant)
    ORDER BY st.id
    FOR NO KEY UPDATE OF st
  LOOP
   SELECT array_agg(DISTINCT e.row_id) INTO ids FROM public.table_erasures e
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
 END LOOP;
 RETURN total;
END $$;
