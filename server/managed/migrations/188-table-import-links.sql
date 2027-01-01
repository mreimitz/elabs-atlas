-- rollback: add-only
-- DG-592 slice D3: a short-lived link that takes the parts of one Excel or CSV
-- import, so that an AI session sends a file by plain HTTP, past the model.
--
-- table_import_links: at most one row an import; a fresh link replaces it, and
-- the parts that arrived stay with the import. token_hash is the SHA-256 of the
-- link's random token; the token itself is never stored. The row names the
-- person and the personal API key that asked, and actor holds the sign-in check
-- the key had then, with its own times. Never the person's groups: those are
-- read from the key's row at every part. A link lasts 15 minutes at most.
--
-- A link ends with its time, with a fresh one, and when the import is stopped,
-- finished, expired or deleted. Rows hold no history: those older than 15
-- minutes are deleted when somebody makes the next link. They are not backed up.
--
-- Add-only: an older release never reads the table, and a link it finds there
-- takes nothing, because that release has no route for it. Its deletion of an
-- import deletes the link with it.
CREATE TABLE public.table_import_links (
  import_id uuid PRIMARY KEY REFERENCES public.table_imports(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  api_key_id uuid NOT NULL REFERENCES public.api_keys(id),
  actor jsonb NOT NULL CHECK (jsonb_typeof(actor) = 'object' AND NOT actor ? 'groupIds'),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '15 minutes')
);
CREATE INDEX table_import_links_age ON public.table_import_links (tenant_id, created_at);
REVOKE ALL ON public.table_import_links FROM PUBLIC;
