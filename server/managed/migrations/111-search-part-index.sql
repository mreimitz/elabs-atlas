-- rollback: no-rollback
-- (Not add-only: a release before 111 rewrites a search row without
-- touching its vectors or part rows, so after a rollback and a new deploy
-- those could describe an older revision, and the repair pass below only
-- rebuilds rows without vectors.)
-- DG-479 (RS-38 contract 1, sections 3 to 5 and 7): the part index and the
-- word lexicon, the storage a ranked search reads (DG-480). No reader uses
-- them yet; the search keeps reading `search_text` (migration 044).
--
-- `document_search_text` (still at most two rows per document: 'head' and
-- 'publication') gains:
--
-- - `head_tsv`: the document title with weight A, every part label with
--   weight B and every part's identifiers with weight C;
-- - `tsv`: the same plus every part body with weight D;
-- - `truncated`: true when the revision had more parts than the index keeps
--   (2,000 part rows), or more text than one vector holds; the rest of its
--   text is then cut from the vectors (it stays in `search_text`).
--
-- Each text enters a vector twice, as exact tokens (`simple`) and as word
-- forms of the search language (`english`, both built into PostgreSQL),
-- always folded by the content engine's `normalizeText`. A NULL vector means
-- "not built yet": every row below starts so, and a row saved without the
-- content engine stays so until the start-up step rebuilds it.
--
-- `document_search_parts` holds one row per part (an element, a flow, a
-- step, the root description, a Markdown section or lead, a slide, a story
-- scene, section or route, a profile or image card), at most 1,200
-- characters of body each (a longer part takes several rows, each with the
-- part's type, id and label), in document order (`ordinal`). `label` and
-- `body` are stored as written, for display; `tsv` holds the label (B), the
-- identifiers (C) and the body (D). `revision_id` is the search row's. A
-- save, publication or rename deletes the rows of its document and source
-- and inserts the new ones in its own transaction; the rows go with their
-- search row (and so with their document).
--
-- `search_lexicon` holds every folded word of 4 to 40 letters any indexed
-- text has, for spelling corrections. Words are only added (a stale word is
-- harmless); it holds no document id.
--
-- Rebuild: every existing row starts without vectors (`tsv IS NULL`), so
-- the start-up step (server/managed/search-text.mjs `backfillSearchText`,
-- its repair pass, under the backfill's advisory lock, in batches) rewrites
-- each with its vectors and part rows. `extracted` is left as it is: the
-- search still reads `search_text`, so until then every row is found exactly
-- as before. `parts_built_at` records that a full repair pass left no row
-- unbuilt.
--
-- GIN indexes keep `fastupdate` off as migration 044's do: a write goes
-- straight into the index, so a search never scans a pending list.
-- No extension is added: full-text search is built in, and the lexicon's
-- trigram index uses pg_trgm from migration 044.
ALTER TABLE public.document_search_text
  ADD COLUMN head_tsv tsvector,
  ADD COLUMN tsv tsvector,
  ADD COLUMN truncated boolean NOT NULL DEFAULT false;
CREATE INDEX document_search_text_head_tsv ON public.document_search_text USING gin (head_tsv) WITH (fastupdate = off);
CREATE INDEX document_search_text_tsv ON public.document_search_text USING gin (tsv) WITH (fastupdate = off);
-- The repair pass's other selection: a row whose vectors are not built.
CREATE INDEX document_search_text_unbuilt ON public.document_search_text(document_id) WHERE tsv IS NULL;

CREATE TABLE public.document_search_parts (
  document_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('head','publication')),
  ordinal integer NOT NULL CHECK (ordinal >= 0 AND ordinal < 2000),
  revision_id uuid NOT NULL,
  part_type text NOT NULL CHECK (part_type IN ('element','flow','step','root','section','lead','slide','scene','route','card')),
  part_id text,
  label text NOT NULL,
  body text NOT NULL,
  tsv tsvector NOT NULL,
  PRIMARY KEY (document_id, source, ordinal),
  FOREIGN KEY (document_id, source) REFERENCES public.document_search_text(document_id, source) ON DELETE CASCADE
);
CREATE INDEX document_search_parts_tsv ON public.document_search_parts USING gin (tsv) WITH (fastupdate = off);
REVOKE ALL ON public.document_search_parts FROM PUBLIC;

CREATE TABLE public.search_lexicon (
  word text PRIMARY KEY CHECK (length(word) BETWEEN 4 AND 40)
);
CREATE INDEX search_lexicon_trgm ON public.search_lexicon USING gin (word extensions.gin_trgm_ops) WITH (fastupdate = off);
REVOKE ALL ON public.search_lexicon FROM PUBLIC;

ALTER TABLE public.search_index_state ADD COLUMN parts_built_at timestamptz;

