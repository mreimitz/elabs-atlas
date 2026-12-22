-- rollback: add-only
-- DG-586: a rollup reads the rows linking to a row, by the linking table and
-- its column. The back index answers that alone, so the old one, its first
-- two columns, goes.
CREATE INDEX table_links_target ON public.table_links(target_store_id, target_row_id, store_id, column_key, row_id);
DROP INDEX public.table_links_back;
