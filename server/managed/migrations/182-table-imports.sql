-- rollback: add-only
-- DG-592 slice D1: an Excel or CSV file on its way into Atlas, and the plan
-- worked out from it. Nothing in the workspace is made from these rows; the
-- next slice reads them to make a workbook. Additive: no earlier table,
-- row or function changes.
--
-- table_imports: one row per import, read only by the person who sent the
-- file. It moves forward only: uploading (the parts arrive), planning (a
-- server process works it out and renews lease_until), then ready (plan) or
-- failed (error). A planning row whose lease has passed was lost with its
-- process and is read as failed "interrupted". expires_at is 30 minutes after
-- the last finished step; an expired row reads as not found and is deleted by
-- the clean-up, some of its parts at a time (a file may be hundreds of
-- megabytes). The person's "stop" sets expires_at back to created_at and
-- empties idempotency_key: the import is gone for everybody at once, and the
-- clean-up deletes it. A row without a key never comes back.
--
-- folder_id has no foreign key, as file_import_jobs.folder_id: an unfinished
-- upload never holds back the erasure of a folder, and a read checks the
-- folder first. created_by keeps its key: a removed person's row in subjects
-- stays.
--
-- table_import_parts: the file, in parts of at most 4 MiB (the
-- server sends for 1 MiB each; the last may be shorter).
-- The clean-up deletes those of expired and of failed imports. The file is not
-- kept in asset_bytes, whose rows are never deleted by a request.
--
-- Neither table is in a backup: an import lives for minutes, and its person
-- still has the file.
CREATE TABLE public.table_imports (
  id uuid PRIMARY KEY,
  created_by uuid NOT NULL REFERENCES public.subjects(id),
  folder_id uuid NOT NULL,
  file_name text NOT NULL CHECK (
    length(file_name) BETWEEN 1 AND 255
    AND file_name = btrim(file_name)
    AND file_name !~ '[/\\[:cntrl:]]'
  ),
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  received_bytes bigint NOT NULL DEFAULT 0 CHECK (received_bytes BETWEEN 0 AND byte_size),
  idempotency_key uuid,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^sha256:[0-9a-f]{64}$'),
  state text NOT NULL CHECK (state IN ('uploading', 'planning', 'ready', 'failed')),
  lease_until timestamptz,
  stage text CHECK (stage IN ('reading', 'comparing')),
  rows_read bigint NOT NULL DEFAULT 0 CHECK (rows_read >= 0),
  rows_compared bigint NOT NULL DEFAULT 0 CHECK (rows_compared >= 0),
  plan jsonb CHECK (plan IS NULL OR (jsonb_typeof(plan) = 'object' AND octet_length(plan::text) <= 4194304)),
  error jsonb CHECK (error IS NULL OR (jsonb_typeof(error) = 'object' AND octet_length(error::text) <= 4096)),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at >= created_at),
  finished_at timestamptz,
  UNIQUE (created_by, idempotency_key),
  CHECK (
    (state = 'uploading' AND lease_until IS NULL AND stage IS NULL AND plan IS NULL AND error IS NULL AND finished_at IS NULL)
    OR (state = 'planning' AND lease_until IS NOT NULL AND stage IS NOT NULL AND received_bytes = byte_size AND plan IS NULL AND error IS NULL AND finished_at IS NULL)
    OR (state = 'ready' AND lease_until IS NULL AND stage IS NULL AND received_bytes = byte_size AND plan IS NOT NULL AND error IS NULL AND finished_at IS NOT NULL)
    OR (state = 'failed' AND lease_until IS NULL AND stage IS NULL AND plan IS NULL AND error IS NOT NULL AND finished_at IS NOT NULL)
  )
);
CREATE INDEX table_imports_expiry ON public.table_imports (expires_at, id);

CREATE TABLE public.table_import_parts (
  import_id uuid NOT NULL REFERENCES public.table_imports(id) ON DELETE CASCADE,
  number integer NOT NULL CHECK (number >= 1),
  content_hash text NOT NULL CHECK (content_hash ~ '^sha256:[0-9a-f]{64}$'),
  bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 4194304),
  PRIMARY KEY (import_id, number)
);
-- The file is packed already; PostgreSQL does not try to pack it again.
ALTER TABLE public.table_import_parts ALTER COLUMN bytes SET STORAGE EXTERNAL;

-- Runs with the caller's rights and only as a trigger: the runtime needs no
-- EXECUTE on it.
CREATE FUNCTION public.guard_table_import() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
  IF NEW.id <> OLD.id OR NEW.created_by <> OLD.created_by OR NEW.folder_id <> OLD.folder_id
    OR NEW.file_name <> OLD.file_name OR NEW.byte_size <> OLD.byte_size
    OR NEW.fingerprint <> OLD.fingerprint OR NEW.created_at <> OLD.created_at
    -- The key only goes away, and a row without one gets no more time.
    OR (NEW.idempotency_key IS NOT NULL AND NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key)
    OR (OLD.idempotency_key IS NULL AND NEW.expires_at > OLD.expires_at)
    OR NOT (
      (OLD.state = 'uploading' AND NEW.state IN ('uploading', 'planning'))
      OR (OLD.state = 'planning' AND NEW.state IN ('planning', 'ready', 'failed'))
      -- A finished one keeps its outcome.
      OR (OLD.state IN ('ready', 'failed') AND NEW.state = OLD.state
        AND (NEW.plan, NEW.error, NEW.finished_at, NEW.rows_read, NEW.rows_compared)
          IS NOT DISTINCT FROM (OLD.plan, OLD.error, OLD.finished_at, OLD.rows_read, OLD.rows_compared))
    )
    OR NEW.received_bytes < OLD.received_bytes THEN
    RAISE EXCEPTION 'table import moves forward only' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER forward_only BEFORE UPDATE ON public.table_imports FOR EACH ROW EXECUTE FUNCTION public.guard_table_import();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.table_imports FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_update BEFORE UPDATE ON public.table_import_parts FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.table_import_parts FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON FUNCTION public.guard_table_import() FROM PUBLIC;
REVOKE ALL ON public.table_imports, public.table_import_parts FROM PUBLIC;
