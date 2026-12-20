-- rollback: add-only
-- DG-615 milestone 5: an erasure holds after a restore. A backup taken before
-- an erasure still holds the erased row; a restore must not bring it back.
--
-- A receipt is a promise already made, and it must hold even if the switch is
-- later turned off: neither function here reads ATLAS_TABLE_ERASURE, and
-- neither asks whether the person who erased the row still exists. The
-- receipt itself is the authority; both functions check only that it, and the
-- table it names, belong to the workspace being restored.
--
-- reapply_table_erasures(tenant): for every table store of the workspace that
--   has receipts, deletes again what a receipt names and the restore brought
--   back: the row (a private answer included), every change of it, every link
--   entry from it and every link entry to it from any table; it lowers the
--   store's row_count and bytes by the rows it deleted. It writes no receipt
--   (the receipt is there already) and answers the number of receipts that
--   found anything, so a second run answers 0. Called by the row dump restore
--   (scripts/restore-table-rows.mjs) after the stores are filled, and by its
--   receipts mode after a restore to a moment.
--
-- restore_table_erasures(tenant, receipts): writes receipts carried over from
--   the database a restore replaced (receipts written after the moment a
--   point-in-time restore went back to are lost with it). 1 to 500 receipts,
--   each {store, row, actor, at}, at no later than now. A receipt naming a
--   store of another workspace, or one already held for another workspace, is
--   refused (22023) and nothing is written. One already held is passed over,
--   so the same file applied twice writes nothing the second time. Answers
--   the number written. The actor is copied as it was; it need not exist.
--
-- Known limit, the same as erase_table_rows: whoever holds the runtime
-- credential can run these and so erase without the switch. The switch is a
-- server setting, not a database right.
--
-- Additive for older releases: they never call these. Rollback: deploy the
-- previous release; re-erased rows stay erased.
CREATE FUNCTION public.reapply_table_erasures(p_tenant uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE store uuid; ids uuid[]; found_ids integer; total integer := 0; BEGIN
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
  SELECT count(*)::int INTO found_ids FROM gone;
  total := total + found_ids;
 END LOOP;
 RETURN total;
END $$;
REVOKE ALL ON FUNCTION public.reapply_table_erasures(uuid) FROM PUBLIC;

CREATE FUNCTION public.restore_table_erasures(p_tenant uuid, p_receipts jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE written integer; BEGIN
 IF p_tenant IS NULL OR p_receipts IS NULL OR jsonb_typeof(p_receipts) <> 'array'
    OR jsonb_array_length(p_receipts) < 1 OR jsonb_array_length(p_receipts) > 500 THEN
  RAISE EXCEPTION 'restore 1 to 500 receipts of one workspace' USING ERRCODE='22023';
 END IF;
 IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_receipts) AS i(store uuid, "row" uuid, actor uuid, at timestamptz)
            WHERE i.store IS NULL OR i."row" IS NULL OR i.actor IS NULL OR i.at IS NULL
               OR i.at > clock_timestamp()) THEN
  RAISE EXCEPTION 'a receipt names a table, a row, who erased it and when, not later than now' USING ERRCODE='22023';
 END IF;
 IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_receipts) AS i(store uuid)
            JOIN public.table_stores st ON st.id=i.store WHERE st.tenant_id<>p_tenant)
    OR EXISTS (SELECT 1 FROM jsonb_to_recordset(p_receipts) AS i(store uuid, "row" uuid)
            JOIN public.table_erasures e ON e.store_id=i.store AND e.row_id=i."row"
            WHERE e.tenant_id<>p_tenant) THEN
  RAISE EXCEPTION 'a receipt belongs to another workspace' USING ERRCODE='22023';
 END IF;
 WITH ins AS (
   INSERT INTO public.table_erasures(store_id, row_id, tenant_id, actor, at)
   SELECT DISTINCT ON (i.store, i."row") i.store, i."row", p_tenant, i.actor, i.at
   FROM jsonb_to_recordset(p_receipts) AS i(store uuid, "row" uuid, actor uuid, at timestamptz)
   ORDER BY i.store, i."row", i.at
   ON CONFLICT (store_id, row_id) DO NOTHING
   RETURNING 1)
 SELECT count(*)::int INTO written FROM ins;
 RETURN written;
END $$;
REVOKE ALL ON FUNCTION public.restore_table_erasures(uuid, jsonb) FROM PUBLIC;
