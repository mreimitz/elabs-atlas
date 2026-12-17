-- rollback: add-only
-- Short-lived links that carry a theme package's files past the model
-- (DG-551). An AI session asks over MCP for a link, sends or fetches the
-- files by plain HTTP, and names only the link's id in its next call.
--
-- design_transfers: one row per link. token_hash is the SHA-256 of the link's
-- random token; the token itself is never stored. The row names the person and
-- the personal API key that asked, and actor holds what the server needs to
-- check both again at every use (never the person's groups: those are read
-- from the key's row at the time of use). A link lasts 15 minutes at most.
--
-- design_transfer_files: the files a link takes or gives, each once. file is
-- 'bundle' (the package's description, whose text is kept in content) or the
-- SHA-256 of a picture, whose bytes are in theme_artwork. used_at is set once.
--
-- Rows hold no history: links older than 15 minutes are deleted when the next
-- link is made, their files with them. They are not backed up. Additive: checksums 001-140
-- and every existing row are unchanged.
CREATE TABLE public.design_transfers (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  direction text NOT NULL CHECK (direction IN ('import', 'export')),
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  api_key_id uuid NOT NULL REFERENCES public.api_keys(id),
  actor jsonb NOT NULL CHECK (jsonb_typeof(actor) = 'object' AND NOT actor ? 'groupIds'),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '15 minutes')
);
CREATE INDEX design_transfers_age ON public.design_transfers (tenant_id, created_at);
CREATE INDEX design_transfers_subject ON public.design_transfers (subject_id, created_at);

CREATE TABLE public.design_transfer_files (
  transfer_id uuid NOT NULL REFERENCES public.design_transfers(id) ON DELETE CASCADE,
  file text NOT NULL CHECK (file = 'bundle' OR file ~ '^[a-f0-9]{64}$'),
  content text CHECK (content IS NULL OR (file = 'bundle' AND octet_length(content) BETWEEN 1 AND 4194304)),
  used_at timestamptz,
  PRIMARY KEY (transfer_id, file)
);

-- A file is used once, and its name and link never change. Runs with the
-- caller's rights and only as a trigger: the runtime needs no EXECUTE on it.
CREATE FUNCTION public.guard_design_transfer_file() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
  IF OLD.used_at IS NOT NULL OR NEW.used_at IS NULL
    OR NEW.transfer_id <> OLD.transfer_id OR NEW.file <> OLD.file THEN
    RAISE EXCEPTION 'design transfer file is used once' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER used_once BEFORE UPDATE ON public.design_transfer_files FOR EACH ROW EXECUTE FUNCTION public.guard_design_transfer_file();
REVOKE ALL ON FUNCTION public.guard_design_transfer_file() FROM PUBLIC;
REVOKE ALL ON public.design_transfers, public.design_transfer_files FROM PUBLIC;
