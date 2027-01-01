-- rollback: add-only
-- DG-592 slice D2: a workbook made from an imported Excel or CSV file.
--
-- The rows of a file arrive page by page, for minutes, in stores that belong
-- to the import and to no document. One short last transaction makes the
-- workbook and hands it these stores; its work does not grow with the rows.
--
-- table_stores.kind 'import' with import_id: such a waiting store. It has no
--   document, no publication and no source, so a reader that starts from a
--   document, a folder or a publication never comes to it. A waiting store
--   becomes a table's own (kind 'table', import_id null) or is deleted; no
--   other store ever becomes a waiting one (guard_waiting_store). import_id
--   has no cascade: an import whose rows still wait cannot be deleted, so no
--   row is ever left without the import that says how old it is.
--
-- table_stores_owner_check (181) is replaced. Its three branches are word for
--   word as they were; 'import' is new, and every other kind must have no
--   import_id. It answers true or false for every value, never NULL.
--
-- table_imports: two states after 'ready'. 'committing': a server process
--   writes the rows and renews lease_until; the plan stays, and finished_at
--   stays the time the plan was finished. 'done': result names the workbook
--   (documentId) and holds counts; plan and file_name are gone. result is
--   jsonb, not a column with the document's id, because an older release's
--   Trash purge refuses to run when it finds a document column it does not
--   know. commit_key and commit_fingerprint recognise a repeated request.
--
-- drop_import_rows(import, most): the only way the runtime deletes a waiting
--   store, some of its entries a call. It touches stores of kind 'import'
--   of that one import and nothing else. It answers how many entries it
--   deleted; fewer than asked for means that nothing of the import is left.
--   Changes of rows are append-only for the runtime, so it needs this
--   function, as it needs drop_table_copies for copies.
--
-- drop_table_copies (174) is replaced with the same signature and grants: it
--   refuses a waiting store as it refuses a table's own.
--
-- Add-only: older code runs on this schema, with one thing to know. It finds
-- no waiting store through a document, but it deletes none either: rows that
-- wait when somebody goes back stay, count toward the workspace's rows, and
-- their import cannot be deleted, until a release that knows schema 186 runs
-- again; its clean-up goes by the times in table_imports. An older release's
-- row dump holds them as stores of a kind its own restore refuses: restore
-- such a dump with the newer release, which leaves them out. So let imports
-- finish, or stop them, before going back (docs/managed-runbooks.md).

ALTER TABLE public.table_stores
  ADD COLUMN import_id uuid
    CONSTRAINT table_stores_import_fkey REFERENCES public.table_imports(id),
  DROP CONSTRAINT table_stores_kind_check,
  ADD CONSTRAINT table_stores_kind_check
    CHECK (kind IN ('table', 'copy', 'source', 'numbers', 'import')),
  DROP CONSTRAINT table_stores_owner_check,
  ADD CONSTRAINT table_stores_owner_check CHECK (
    (kind = 'import') = (import_id IS NOT NULL)
    AND CASE kind
      WHEN 'import' THEN document_id IS NULL AND shown_in IS NULL
        AND source_store_id IS NULL AND proposal_id IS NULL AND shown_columns IS NULL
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
CREATE INDEX table_stores_import ON public.table_stores(import_id) WHERE import_id IS NOT NULL;

-- Only for a change of these two columns, so an ordinary row write, which
-- updates the counters of its store, never pays for it.
CREATE FUNCTION public.guard_waiting_store() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
  IF (OLD.kind = 'import' AND NEW.kind NOT IN ('import', 'table'))
    OR (OLD.kind <> 'import' AND NEW.kind = 'import')
    OR (NEW.import_id IS NOT NULL AND NEW.import_id IS DISTINCT FROM OLD.import_id) THEN
    RAISE EXCEPTION 'a waiting store becomes a table and nothing else' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_waiting_store() FROM PUBLIC;
CREATE TRIGGER waiting_store BEFORE UPDATE OF kind, import_id ON public.table_stores
  FOR EACH ROW EXECUTE FUNCTION public.guard_waiting_store();

-- The checks of 182 that name the states and stages have no names of their
-- own there, so they are found by what they say: one on state, one on stage,
-- and the one on what goes with each state.
DO $$ DECLARE found text; n integer := 0; BEGIN
  FOR found IN
    SELECT k.conname FROM pg_constraint k
     WHERE k.conrelid = 'public.table_imports'::regclass AND k.contype = 'c'
       AND (pg_get_constraintdef(k.oid) LIKE '%''uploading''%'
         OR pg_get_constraintdef(k.oid) LIKE '%''comparing''%')
  LOOP
    EXECUTE format('ALTER TABLE public.table_imports DROP CONSTRAINT %I', found);
    n := n + 1;
  END LOOP;
  IF n <> 3 THEN
    RAISE EXCEPTION 'table_imports: expected three checks on its states, found %', n;
  END IF;
END $$;

ALTER TABLE public.table_imports
  ALTER COLUMN file_name DROP NOT NULL,
  ADD COLUMN commit_key uuid,
  ADD COLUMN commit_fingerprint text
    CONSTRAINT table_imports_commit_fingerprint_check
      CHECK (commit_fingerprint IS NULL OR commit_fingerprint ~ '^sha256:[0-9a-f]{64}$'),
  ADD COLUMN rows_written bigint NOT NULL DEFAULT 0
    CONSTRAINT table_imports_rows_written_check CHECK (rows_written >= 0),
  ADD COLUMN result jsonb
    CONSTRAINT table_imports_result_check
      CHECK (result IS NULL OR (jsonb_typeof(result) = 'object' AND octet_length(result::text) <= 4096)),
  ADD CONSTRAINT table_imports_state_check
    CHECK (state IN ('uploading', 'planning', 'ready', 'committing', 'done', 'failed')),
  ADD CONSTRAINT table_imports_stage_check
    CHECK (stage IS NULL OR stage IN ('reading', 'comparing', 'writing')),
  ADD CONSTRAINT table_imports_state_fields_check CHECK (
    CASE state
      WHEN 'uploading' THEN lease_until IS NULL AND stage IS NULL AND plan IS NULL AND error IS NULL AND finished_at IS NULL
      WHEN 'planning' THEN lease_until IS NOT NULL AND stage IS NOT NULL AND stage <> 'writing' AND received_bytes = byte_size AND plan IS NULL AND error IS NULL AND finished_at IS NULL
      WHEN 'ready' THEN lease_until IS NULL AND stage IS NULL AND received_bytes = byte_size AND plan IS NOT NULL AND error IS NULL AND finished_at IS NOT NULL
      WHEN 'committing' THEN lease_until IS NOT NULL AND stage IS NOT NULL AND stage = 'writing' AND received_bytes = byte_size AND plan IS NOT NULL AND error IS NULL AND finished_at IS NOT NULL
      WHEN 'done' THEN lease_until IS NULL AND stage IS NULL AND received_bytes = byte_size AND plan IS NULL AND error IS NULL AND finished_at IS NOT NULL
      ELSE lease_until IS NULL AND stage IS NULL AND plan IS NULL AND error IS NOT NULL AND finished_at IS NOT NULL
    END
    AND (file_name IS NULL) = (state = 'done')
    AND (result IS NOT NULL) = (state = 'done')
    AND (commit_key IS NULL) = (commit_fingerprint IS NULL)
    AND CASE
      WHEN state IN ('uploading', 'planning', 'ready') THEN commit_key IS NULL AND rows_written = 0
      WHEN state IN ('committing', 'done') THEN commit_key IS NOT NULL
      ELSE true
    END);

-- 182's function, which now also knows the way from a plan to a workbook.
CREATE OR REPLACE FUNCTION public.guard_table_import() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
  IF NEW.id <> OLD.id OR NEW.created_by <> OLD.created_by OR NEW.folder_id <> OLD.folder_id
    OR NEW.byte_size <> OLD.byte_size
    OR NEW.fingerprint <> OLD.fingerprint OR NEW.created_at <> OLD.created_at
    -- The file's name only goes away, in the step that makes the workbook.
    OR (NEW.file_name IS DISTINCT FROM OLD.file_name
      AND NOT (NEW.file_name IS NULL AND OLD.state = 'committing' AND NEW.state = 'done'))
    -- The key only goes away, and a row without one gets no more time.
    OR (NEW.idempotency_key IS NOT NULL AND NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key)
    OR (OLD.idempotency_key IS NULL AND NEW.expires_at > OLD.expires_at)
    -- The choices are taken once.
    OR ((NEW.commit_key, NEW.commit_fingerprint) IS DISTINCT FROM (OLD.commit_key, OLD.commit_fingerprint)
      AND NOT (OLD.state = 'ready' AND NEW.state = 'committing'))
    OR NEW.rows_written < OLD.rows_written
    OR NOT (
      (OLD.state = 'uploading' AND NEW.state IN ('uploading', 'planning'))
      OR (OLD.state = 'planning' AND NEW.state IN ('planning', 'ready', 'failed'))
      -- The plan and its time stay until the workbook is made or given up.
      OR (OLD.state IN ('ready', 'committing') AND NEW.state = 'committing'
        AND (NEW.plan, NEW.finished_at, NEW.rows_read, NEW.rows_compared)
          IS NOT DISTINCT FROM (OLD.plan, OLD.finished_at, OLD.rows_read, OLD.rows_compared))
      OR (OLD.state = 'committing' AND NEW.state IN ('done', 'failed'))
      -- A finished one keeps its outcome.
      OR (OLD.state IN ('ready', 'done', 'failed') AND NEW.state = OLD.state
        AND (NEW.plan, NEW.error, NEW.result, NEW.finished_at, NEW.rows_read, NEW.rows_compared, NEW.rows_written)
          IS NOT DISTINCT FROM (OLD.plan, OLD.error, OLD.result, OLD.finished_at, OLD.rows_read, OLD.rows_compared, OLD.rows_written))
    )
    OR NEW.received_bytes < OLD.received_bytes THEN
    RAISE EXCEPTION 'table import moves forward only' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_table_import() FROM PUBLIC;

CREATE FUNCTION public.drop_import_rows(p_import uuid, p_most integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE waiting uuid[]; gone integer := 0; n integer; BEGIN
 IF p_import IS NULL OR p_most IS NULL OR p_most < 1 OR p_most > 50000 THEN
  RAISE EXCEPTION 'name the import and how many entries to delete' USING ERRCODE='22023';
 END IF;
 -- Held until the end, so none of them becomes a document's meanwhile.
 SELECT array_agg(held.id) INTO waiting FROM (
  SELECT st.id FROM public.table_stores st
   WHERE st.import_id = p_import AND st.kind = 'import'
   ORDER BY st.id FOR UPDATE) held;
 IF waiting IS NULL THEN RETURN 0; END IF;
 DELETE FROM public.table_links k
  WHERE (k.store_id, k.row_id, k.column_key, k.target_row_id) IN (
   SELECT l.store_id, l.row_id, l.column_key, l.target_row_id FROM public.table_links l
    WHERE l.store_id = ANY(waiting) LIMIT p_most);
 GET DIAGNOSTICS gone = ROW_COUNT;
 IF gone < p_most THEN
  DELETE FROM public.table_row_changes h
   WHERE (h.store_id, h.seq) IN (
    SELECT c.store_id, c.seq FROM public.table_row_changes c
     WHERE c.store_id = ANY(waiting) LIMIT p_most - gone);
  GET DIAGNOSTICS n = ROW_COUNT;
  gone := gone + n;
 END IF;
 IF gone < p_most THEN
  DELETE FROM public.table_rows t
   WHERE (t.store_id, t.id) IN (
    SELECT r.store_id, r.id FROM public.table_rows r
     WHERE r.store_id = ANY(waiting) LIMIT p_most - gone);
  GET DIAGNOSTICS n = ROW_COUNT;
  gone := gone + n;
 END IF;
 -- Only stores of this import can be linked to from its rows, so nothing
 -- points at them any more.
 IF gone < p_most THEN
  DELETE FROM public.table_stores st WHERE st.id = ANY(waiting) AND st.kind = 'import';
 END IF;
 RETURN gone;
END $$;
REVOKE ALL ON FUNCTION public.drop_import_rows(uuid, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.drop_table_copies(p_stores uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE dropped integer; BEGIN
 IF p_stores IS NULL OR array_position(p_stores, NULL) IS NOT NULL THEN
  RAISE EXCEPTION 'name the copies' USING ERRCODE='22023';
 END IF;
 PERFORM 1 FROM public.table_stores st WHERE st.id=ANY(p_stores) ORDER BY st.id FOR UPDATE;
 IF EXISTS (SELECT 1 FROM public.table_stores st WHERE st.id=ANY(p_stores) AND st.kind IN ('table', 'import')) THEN
  RAISE EXCEPTION 'a table''s own rows are never dropped' USING ERRCODE='22023';
 END IF;
 DELETE FROM public.table_links k WHERE k.store_id=ANY(p_stores) OR k.target_store_id=ANY(p_stores);
 DELETE FROM public.table_offer_dismissals o WHERE o.store_id=ANY(p_stores) OR o.target_store_id=ANY(p_stores);
 DELETE FROM public.table_row_changes h WHERE h.store_id=ANY(p_stores);
 DELETE FROM public.table_rows t WHERE t.store_id=ANY(p_stores);
 DELETE FROM public.table_stores st WHERE st.id=ANY(p_stores);
 GET DIAGNOSTICS dropped = ROW_COUNT;
 RETURN dropped;
END $$;
REVOKE ALL ON FUNCTION public.drop_table_copies(uuid[]) FROM PUBLIC;
