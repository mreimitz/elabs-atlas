-- rollback: add-only
-- DG-594: a table's changes (table_row_changes, migration 149) are kept for a
-- number of days, 90 by default and never fewer (decision 6 of RS-45: a row's
-- changes and a table's restore to a moment reach back 90 days), and then
-- deleted by a daily job (server/managed/table-changes-prune.mjs). How many
-- days is the operator's setting ATLAS_TABLE_CHANGES_DAYS (config.mjs).
--
-- The one delete path of the runtime is prune_table_row_changes(keep_days,
-- batch): SECURITY DEFINER, owned by the migrator, refusing a keep_days below
-- 90 or above 3650 (22023), with the batch clamped to 1..1000. atlas_runtime
-- holds no DELETE on table_row_changes; it may only EXECUTE this function
-- (infra/azure/sql/20-runtime-grants.sql), which the daily job
-- "table-changes" calls in bounded batches, one short statement per
-- transaction, the oldest changes first, skipping rows another transaction
-- holds. The erasure of the contract, section 4.4, is not this path.
--
-- Additive for older releases: they never delete changes and read them as
-- before; a change older than the kept days is simply no longer there.
-- Rollback: deploy the previous release; pruned changes stay deleted.
CREATE FUNCTION public.prune_table_row_changes(keep_days integer, batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE deleted integer; BEGIN
 IF keep_days IS NULL OR keep_days < 90 OR keep_days > 3650 THEN
  RAISE EXCEPTION 'table changes are kept 90 to 3650 days' USING ERRCODE='22023';
 END IF;
 DELETE FROM public.table_row_changes c USING (
  SELECT store_id, seq FROM public.table_row_changes
  WHERE at < clock_timestamp() - make_interval(days => keep_days)
  ORDER BY at
  LIMIT greatest(1, least(coalesce(batch, 1), 1000))
  FOR UPDATE SKIP LOCKED) old
 WHERE c.store_id=old.store_id AND c.seq=old.seq;
 GET DIAGNOSTICS deleted = ROW_COUNT;
 RETURN deleted;
END $$;
REVOKE ALL ON FUNCTION public.prune_table_row_changes(integer, integer) FROM PUBLIC;
