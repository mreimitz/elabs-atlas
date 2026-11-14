-- DG-245: the hosted search index.
--
-- `document_search_text` holds, per document, the searchable text of at most
-- two revisions: its head (`source` 'head') and its current publication's
-- revision (`source` 'publication', only once the document is published). The
-- primary key bounds the table at two rows per document, however many
-- revisions (autosaves) a document has.
--
-- `title_text` is the document's title folded by the content engine's
-- `normalizeText` (the head row: `documents.title`, rewritten on every rename;
-- the publication row: the publication's frozen display title). `body_text`
-- is the engine's `searchIndexText` of the revision source: every field the
-- full-text matcher reads besides the title, each folded the same way, one
-- per line. `search_text`, the indexed column, is both joined by a newline;
-- a query word never contains whitespace, so a substring test on it is true
-- exactly when the matcher finds the word in one field. PostgreSQL text holds
-- no NUL and no lone surrogate: the server writes a NUL as a newline and a
-- lone surrogate as U+FFFD.
--
-- The rows are derived data, written by the server in the transaction that
-- saves, publishes or renames (server/managed/search-text.mjs), and rebuilt
-- for existing documents by its startup backfill. `extracted` is false for a
-- row stored without the content engine (title only, lower-cased); the
-- startup step rewrites those. Folder, trash and visibility are not copied:
-- a search joins `documents` for them, so a move, trash or restore writes
-- nothing here. Unlike revisions, rows are updated in place and deleted with
-- their document.
--
-- `search_index_state.backfilled_at` records that every document existing
-- when the backfill started has its rows; later documents get theirs on
-- creation.
--
-- pg_trgm is a trusted extension (PostgreSQL 13+): the database owner, the
-- migrator, may create it once the server allows it (Azure:
-- `azure.extensions` lists PG_TRGM, infra/azure/modules/postgres.bicep). Its
-- objects go into their own schema `extensions`, so schema public keeps only
-- objects the migrator owns (scripts/db-roles-managed.mjs checks that). The
-- runtime needs no privilege on it: LIKE is a built-in operator and an index
-- operator class is used by the planner, not called by the role.
--
-- A server that does not allow pg_trgm fails this migration with SQLSTATE
-- AT044, which scripts/migrate-managed.mjs reports as
-- `migration-extension-unavailable`; the migration runs in one transaction,
-- so nothing of it stays and the schema remains at 43.
CREATE SCHEMA IF NOT EXISTS extensions;
REVOKE ALL ON SCHEMA extensions FROM PUBLIC;
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'pg_trgm cannot be created: %', SQLERRM
    USING ERRCODE = 'AT044',
      HINT = 'Allow the extension on the server (Azure: add PG_TRGM to the azure.extensions parameter), then migrate again.';
END
$$;

CREATE TABLE public.document_search_text (
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('head','publication')),
  revision_id uuid NOT NULL REFERENCES public.revisions(id),
  publication_id uuid REFERENCES public.publications(id),
  title_text text NOT NULL,
  body_text text NOT NULL,
  extracted boolean NOT NULL,
  search_text text GENERATED ALWAYS AS (title_text || E'\n' || body_text) STORED,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (document_id, source),
  CHECK ((source = 'publication') = (publication_id IS NOT NULL))
);
-- fastupdate off: a write goes straight into the index instead of the GIN
-- pending list, so a search never scans an unflushed list and the planner
-- prices the index correctly without waiting for autovacuum. Writes are one
-- row per save, so the slower insert does not matter.
CREATE INDEX document_search_text_trgm ON public.document_search_text USING gin (search_text extensions.gin_trgm_ops) WITH (fastupdate = off);
CREATE INDEX document_search_text_unextracted ON public.document_search_text(document_id) WHERE NOT extracted;
REVOKE ALL ON public.document_search_text FROM PUBLIC;

CREATE TABLE public.search_index_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  backfilled_at timestamptz
);
INSERT INTO public.search_index_state(singleton) VALUES (true);
REVOKE ALL ON public.search_index_state FROM PUBLIC;
