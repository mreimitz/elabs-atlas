-- rollback: add-only
-- The row store of user tables (DG-584; draft contract of RS-45, section 4.2).
-- A table's definition stays YAML in revisions; its rows live here, beside
-- it, so an edit of one cell is one row write instead of a new revision.
--
-- table_stores: one store per table document. The store has an id of its own,
--   so a move or a publication changes one pointer. change_seq numbers the
--   store's changes without gaps; row_count and bytes are what the limits of
--   the contract, section 4.5, are checked against (rows and bytes a table,
--   rows a workspace through tenant_id).
-- table_rows: the rows, hash-partitioned by store into 32 partitions, so a
--   whole-table query scans the one partition holding its table. position is
--   a fractional number, so a row moves with one write; cells is one jsonb
--   object keyed by column key. A value that does not fit its column is kept
--   as typed, as {"v": <as typed>, "bad": true}. Never an index inside cells
--   (measured unnecessary at one million rows, docs/findings/
--   2026-12-18-table-store-1m-measurement.md).
-- table_row_changes: every change of a row, append-only, seq gapless per
--   store (the same statement that writes the row takes the next number from
--   table_stores.change_seq). before and after hold only the cells changed
--   (the whole row for an added or deleted one). Kept 90 days (decision 6);
--   a removed column's cells are kept here when they leave cells.
-- table_links: one entry per linked row of a link column, with the index for
--   the other direction; rebuildable from cells.
--
-- Older code never reads or writes these tables: add-only. Checksums 001-148
-- are unchanged.
CREATE TABLE public.table_stores (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  document_id uuid NOT NULL UNIQUE REFERENCES public.documents(id),
  change_seq bigint NOT NULL DEFAULT 0 CHECK (change_seq >= 0),
  row_count bigint NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  bytes bigint NOT NULL DEFAULT 0 CHECK (bytes >= 0),
  -- The highest position a row was given; a row added without one goes
  -- after it. Kept here, under the store row lock, so two appends at once
  -- never read the same end of the table.
  tail numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX table_stores_tenant ON public.table_stores(tenant_id);

CREATE TABLE public.table_rows (
  store_id uuid NOT NULL REFERENCES public.table_stores(id),
  id uuid NOT NULL,
  position numeric NOT NULL,
  cells jsonb NOT NULL CHECK (jsonb_typeof(cells) = 'object'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  via_form uuid,
  private_answer boolean NOT NULL DEFAULT false,
  PRIMARY KEY (store_id, id)
) PARTITION BY HASH (store_id);
-- The 32 partitions, table_rows_p0 to table_rows_p31.
DO $$ BEGIN
  FOR i IN 0..31 LOOP
    EXECUTE format('CREATE TABLE %I.%I PARTITION OF public.table_rows FOR VALUES WITH (MODULUS 32, REMAINDER %s)', 'public', 'table_rows_p' || i, i);
  END LOOP;
END $$;
-- Pages and keyset cursors: (position, id) of the last row read.
CREATE INDEX table_rows_order ON public.table_rows(store_id, position, id);

CREATE TABLE public.table_row_changes (
  store_id uuid NOT NULL REFERENCES public.table_stores(id),
  seq bigint NOT NULL CHECK (seq > 0),
  row_id uuid NOT NULL,
  actor uuid NOT NULL,
  via text NOT NULL CHECK (via IN ('browser', 'mcp', 'form', 'import')),
  before jsonb CHECK (before IS NULL OR jsonb_typeof(before) = 'object'),
  after jsonb CHECK (after IS NULL OR jsonb_typeof(after) = 'object'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (store_id, seq)
);
-- A row's last changes (90 days) and the author of a cell's current value.
CREATE INDEX table_row_changes_row ON public.table_row_changes(store_id, row_id, seq);
CREATE INDEX table_row_changes_at ON public.table_row_changes(at);
-- Append-only: a change is never rewritten. The 90-day shortening and the
-- erasure of the contract, section 4.4, delete with the migration credential.
CREATE TRIGGER immutable_record BEFORE UPDATE ON public.table_row_changes
  FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();

CREATE TABLE public.table_links (
  store_id uuid NOT NULL REFERENCES public.table_stores(id),
  row_id uuid NOT NULL,
  column_key text NOT NULL CHECK (column_key ~ '^[A-Za-z][A-Za-z0-9_]{0,63}$'),
  target_store_id uuid NOT NULL REFERENCES public.table_stores(id),
  target_row_id uuid NOT NULL,
  PRIMARY KEY (store_id, row_id, column_key, target_row_id)
);
CREATE INDEX table_links_back ON public.table_links(target_store_id, target_row_id);
