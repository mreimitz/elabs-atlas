-- rollback: add-only
-- DG-615 (milestones 3 and 4): one person's form answers. An answer is a row
-- written through a form (via_form set); its person is created_by. "My
-- answers" and the administrator's erase of one person's answers read them by
-- person, then by table (server/managed/table-rows.mjs answerStores,
-- answerPage, answerIds). A partial index on the hash-partitioned parent, as
-- migration 149 creates table_rows_order: PostgreSQL builds it on each of the
-- 32 partitions. Team-list rows (via_form NULL) stay out of it.
CREATE INDEX table_rows_answers ON public.table_rows (created_by, store_id)
  WHERE via_form IS NOT NULL;
