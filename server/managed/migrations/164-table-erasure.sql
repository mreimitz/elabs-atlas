-- rollback: add-only
-- DG-615: erasing table rows and answers for good (RS-45 contract, section
-- 4.4), built and switched off (owner 2026-12-19): nothing calls the erase
-- path unless the operator sets ATLAS_TABLE_ERASURE=on (config.mjs), and the
-- owner switches it on only after the retention rules (gate G-RETENTION) are
-- approved.
--
-- table_erasures: one receipt for each erased row: its store, its row id, the
--   workspace, who erased it and when. No content: never a cell, a column
--   name or a title. Kept so an erasure can be applied again after a backup
--   brought the row back (the restore guide). Append-only: a receipt is never
--   rewritten or deleted (immutable_record), and has no foreign key, so it
--   outlives the table it names. The runtime only reads it; receipts are
--   written by erase_table_rows alone.
--
-- erase_table_rows(store, rows, actor): the one erase path. SECURITY DEFINER,
--   owned by the migrator, because the runtime holds no DELETE on
--   table_row_changes (append-only, migration 149). For 1 to 500 row ids of
--   one store it deletes, in one statement, each row (a private answer
--   included), every change of it, every link entry from it and every link
--   entry to it from any table, takes the deleted rows off the store's
--   counters, and writes a receipt for each id that had any of these. An id
--   with nothing left writes no receipt, so erasing again changes nothing.
--   It answers the number of ids erased. It checks no rights: its caller
--   (eraseRows in server/managed/table-rows.mjs) runs it behind the guarded
--   statement every table write uses, and only when the switch is on.
--   Changes keep no gapless seq after an erasure: the numbers of the erased
--   row's changes are gone, the store's change_seq is unchanged.
--
-- Shown states (table_shown_states, DG-588) do not exist yet; the item that
-- adds them extends this function so an erasure reaches them too.
--
-- Additive for older releases: they never read or write these. Rollback:
-- deploy the previous release; erased rows stay erased.
CREATE TABLE public.table_erasures (
  store_id uuid NOT NULL,
  row_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  actor uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (store_id, row_id)
);
CREATE INDEX table_erasures_tenant ON public.table_erasures(tenant_id, at);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.table_erasures
  FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.table_erasures FROM PUBLIC;

CREATE FUNCTION public.erase_table_rows(p_store uuid, p_rows uuid[], p_actor uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE tenant uuid; erased integer; BEGIN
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
   WHERE st.id=p_store),
 e AS (
   INSERT INTO public.table_erasures(store_id, row_id, tenant_id, actor)
   SELECT p_store, gone.id, tenant, p_actor FROM gone
   ON CONFLICT (store_id, row_id) DO NOTHING)
 SELECT count(*)::int INTO erased FROM gone;
 RETURN erased;
END $$;
REVOKE ALL ON FUNCTION public.erase_table_rows(uuid, uuid[], uuid) FROM PUBLIC;
