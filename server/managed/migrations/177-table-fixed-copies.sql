-- rollback: add-only
-- DG-593: fixed copies of tables for a published document that shows them (a
-- chart, a document, a story, a whiteboard). Such a copy is a row store of
-- kind 'source' (174): only the columns shown and only the rows taken, as
-- plain values, with its reduced definition in shown_columns.
--
-- source_document_id: the table such a copy was taken from, as the published
--   document names it. Null for every other store, also for what a published
--   table shows of another one. No foreign key, as for source_store_id: the
--   source may be purged while the copy lives on.
-- source_view: the id of the view of that table the copy shows, or null for
--   the table without a view. An id is at most 64 characters, as the table
--   format has it. A document may show several tables and several views of
--   one, each with its own rows and columns: one copy a view of a table in
--   each publication, where two copies without a view are the same one.
--
-- shown_in and proposal_id mean what they mean in 174, and shown_in changes
-- from the draft to the published document at the approval; both are in the
-- unique index, so the copies of two publications of one document never meet.
-- A row deleted or erased in the source leaves these copies as it leaves
-- every other: both look for copies by source_store_id.
--
-- Add-only: older code runs on this schema and never sets the columns. What
-- it does not know matters once a release takes such copies: a request it then
-- publishes can lose them (its clean-up takes every copy of the request, and
-- it moves none from a draft), and it cannot read a dump of version 3. Until
-- then there are none. Its trash purge refuses to run on a column it does not
-- know, and removes nothing.
ALTER TABLE public.table_stores
  ADD COLUMN source_document_id uuid,
  ADD COLUMN source_view text,
  ADD CONSTRAINT table_stores_source_document_check
    CHECK (source_document_id IS NULL OR kind = 'source'),
  ADD CONSTRAINT table_stores_source_view_check
    CHECK (source_view IS NULL
      OR (source_document_id IS NOT NULL AND char_length(source_view) BETWEEN 1 AND 64));
CREATE UNIQUE INDEX table_stores_fixed_copy
  ON public.table_stores(shown_in, proposal_id, source_document_id, source_view)
  NULLS NOT DISTINCT
  WHERE source_document_id IS NOT NULL;
