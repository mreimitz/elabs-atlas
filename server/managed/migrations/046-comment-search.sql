-- DG-216: comment search.
--
-- Workspace search finds comment entries by a substring of their text, the
-- way DG-245 finds documents: every query word must occur (case-insensitive)
-- somewhere in the entry. The index is a trigram GIN index on the lower-cased
-- body, so `lower(body) LIKE '%word%'` selects candidates through it instead
-- of reading every entry. pg_trgm and schema `extensions` exist since
-- migration 044, which fails on a server that does not allow the extension.
--
-- Deleted entries (body '' and `deleted_at` set) are left out of the index;
-- the search never returns them. Who may read which thread is decided by the
-- server (server/managed/comment-search.mjs, DG-203's comment policy), never
-- by this index.
CREATE INDEX comment_entries_body_trgm ON public.comment_entries
  USING gin (lower(body) extensions.gin_trgm_ops)
  WITH (fastupdate = off)
  WHERE deleted_at IS NULL;
