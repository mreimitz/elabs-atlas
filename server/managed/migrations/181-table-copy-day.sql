-- rollback: add-only
-- DG-593: a fixed copy of a whole table that was read from an older copy keeps
-- the day its rows are from.
--
-- table_stores.shown_columns (174) may now hold exactly {"asOf": "<time>"} on
--   a store of kind 'copy': the day of the oldest copy its rows passed through.
--   Null stays the usual case: the rows were read from the table itself, and
--   created_at is their day. On 'source' and 'numbers' stores it stays the
--   reduced definition, beside which the same key may stand.
--
-- table_stores_owner_check (174) is replaced. Only its 'copy' branch changes;
--   the other two are word for word as they were. A check that comes out as
--   NULL counts as passed, so the new part answers true or false for every
--   value: a missing key, a JSON null, an empty object, any other key and a
--   value that is no object are all refused. Every store before this has null
--   on a copy, so all of them pass, and none is changed: a copy made from
--   another copy before this keeps showing its own day.
--
-- Add-only: older code runs on this schema. It never writes the key. It reads
-- such a store as any other copy and shows created_at, the day it was taken,
-- so the rows look newer than they are; nothing is lost. Its row restore
-- refuses a dump that holds such a store, and writes nothing.
ALTER TABLE public.table_stores
  DROP CONSTRAINT table_stores_owner_check,
  ADD CONSTRAINT table_stores_owner_check CHECK (
    CASE kind
      WHEN 'table' THEN document_id IS NOT NULL AND shown_in IS NULL
        AND source_store_id IS NULL AND proposal_id IS NULL AND shown_columns IS NULL
      WHEN 'copy' THEN shown_in IS NOT NULL AND source_store_id IS NOT NULL
        AND proposal_id IS NOT NULL
        AND CASE
          WHEN shown_columns IS NULL THEN true
          WHEN jsonb_typeof(shown_columns) = 'object'
            THEN jsonb_typeof(shown_columns->'asOf') IS NOT DISTINCT FROM 'string'
              AND shown_columns - 'asOf' = '{}'::jsonb
          ELSE false
        END
        AND (document_id IS NULL OR document_id = shown_in)
      ELSE document_id IS NULL AND shown_in IS NOT NULL AND source_store_id IS NOT NULL
        AND proposal_id IS NOT NULL AND shown_columns IS NOT NULL
    END);
