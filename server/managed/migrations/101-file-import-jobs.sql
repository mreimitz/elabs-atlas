-- DG-388 milestone 5 (owner decision 2026-11-24): an import started over MCP
-- (file_import) runs as a job; file_import_status reads it. Additive:
-- checksums 001-100 and every existing row are unchanged.
--
-- file_import_jobs: one row per started import, read only by the person who
-- started it. A job is running while its web server process renews
-- lease_until; the process writes done (the new draft and its report) or
-- failed (the public error) once. A running job whose lease has passed was
-- lost with its process (a restart or a crash) and is read as failed
-- "interrupted", written so by the status read. (created_by,
-- idempotency_key) makes a retried start return the same job; fingerprint
-- tells a retry from a different import under the same key.
--
-- A job moves only forward: running to running (a renewed lease) or to done
-- or failed, never back and never between done and failed; who started it,
-- where, what and when never change. Rows are deleted seven days after they
-- were created (the start of a later import purges them), so the table
-- holds no history: the draft and its audit row are the record.
CREATE TABLE public.file_import_jobs (
  id uuid PRIMARY KEY,
  created_by uuid NOT NULL REFERENCES public.subjects(id),
  folder_id uuid NOT NULL,
  file_name text NOT NULL CHECK (
    length(file_name) BETWEEN 1 AND 255
    AND file_name = btrim(file_name)
    AND file_name !~ '[/\\[:cntrl:]]'
  ),
  idempotency_key uuid NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^sha256:[0-9a-f]{64}$'),
  state text NOT NULL CHECK (state IN ('running', 'done', 'failed')),
  lease_until timestamptz NOT NULL,
  document_id uuid REFERENCES public.documents(id),
  revision_id uuid,
  result jsonb CHECK (result IS NULL OR jsonb_typeof(result) = 'object'),
  error jsonb CHECK (error IS NULL OR jsonb_typeof(error) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  UNIQUE (created_by, idempotency_key),
  CHECK (
    (state = 'running' AND document_id IS NULL AND revision_id IS NULL AND result IS NULL AND error IS NULL AND finished_at IS NULL)
    OR (state = 'done' AND document_id IS NOT NULL AND revision_id IS NOT NULL AND result IS NOT NULL AND error IS NULL AND finished_at IS NOT NULL)
    OR (state = 'failed' AND document_id IS NULL AND revision_id IS NULL AND result IS NULL AND error IS NOT NULL AND finished_at IS NOT NULL)
  )
);
CREATE INDEX file_import_jobs_running ON public.file_import_jobs (created_by) WHERE state = 'running';
CREATE INDEX file_import_jobs_created ON public.file_import_jobs (created_at);

-- Runs with the caller's rights and only as a trigger: the runtime needs no
-- EXECUTE on it.
CREATE FUNCTION public.guard_file_import_job() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
  IF OLD.state <> 'running'
    OR NEW.id <> OLD.id OR NEW.created_by <> OLD.created_by OR NEW.folder_id <> OLD.folder_id
    OR NEW.file_name <> OLD.file_name OR NEW.idempotency_key <> OLD.idempotency_key
    OR NEW.fingerprint <> OLD.fingerprint OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'file import job is final' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER forward_only BEFORE UPDATE ON public.file_import_jobs FOR EACH ROW EXECUTE FUNCTION public.guard_file_import_job();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.file_import_jobs FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON FUNCTION public.guard_file_import_job() FROM PUBLIC;
REVOKE ALL ON public.file_import_jobs FROM PUBLIC;
