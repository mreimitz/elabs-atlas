-- rollback: add-only
-- DG-591: downloads of tables and workbooks.
--
-- asset_access.download_allowed: whether people who may open a document, but
--   do not own it, may take its tables out as a file. True unless an owner
--   switches it off; a document without a row here allows it. It stands with
--   the document's other sharing setting and moves the same version, so one
--   If-Match covers both. Only the topmost document's value counts: a table
--   inside a workbook, a chart, a document, a story or a whiteboard has none
--   of its own (table-downloads.mjs reads and writes the topmost one only).
--
-- exports.format gains 'xlsx' and 'csv'. Nothing else of the checks, the
--   triggers and the rows of 029 and 054 changes.
--
-- exports.download_plan: what the server planned for a table or a workbook
--   when the download was recorded: which tables and columns, which columns
--   stayed out and why, how many rows. Labels, keys and counts, never a
--   cell. Null for every other export, and for every row before this one.
--   A spreadsheet or a CSV file is only ever of a table or a workbook, so
--   those two formats always carry it.
ALTER TABLE public.asset_access
  ADD COLUMN download_allowed boolean NOT NULL DEFAULT true;

ALTER TABLE public.exports
  DROP CONSTRAINT exports_format_check,
  ADD CONSTRAINT exports_format_check
    CHECK (format IN ('pdf', 'markdown', 'png', 'svg', 'html', 'xlsx', 'csv')),
  ADD COLUMN download_plan jsonb,
  ADD CONSTRAINT export_download_plan CHECK (
    (download_plan IS NULL AND (format IS NULL OR format NOT IN ('xlsx', 'csv')))
    OR (download_plan IS NOT NULL
      AND format IS NOT NULL AND format IN ('html', 'xlsx', 'csv', 'pdf')
      AND jsonb_typeof(download_plan) = 'object'
      AND COALESCE(download_plan->>'kind' IN ('table', 'workbook'), false)
      AND COALESCE(jsonb_typeof(download_plan->'tables') = 'array', false)
      AND octet_length(download_plan::text) <= 4194304)
  );
