-- rollback: add-only
-- DG-486: comment search uses the words, matching rule and stage ladder of
-- the ranked document search (RS-38 contract 2). Two indexes on the text of
-- entries that are not deleted, each on the entry's folded text: decomposed
-- (NFD), the combining diacritical marks removed (the regular expression's
-- \uXXXX escapes, read by PostgreSQL's regular expressions), lower-cased, as the
-- server folds a query word (server/managed/comment-search.mjs,
-- `commentFoldSql`; a unit test keeps the two expressions equal).
--
-- - comment_entries_body_tsv: the folded text as words, each by its exact
--   token ('simple') and its English word form ('english'), as the document
--   index stores a part (migration 111). Stage `all`, `corrected` and `any`
--   select candidates through it.
-- - comment_entries_fold_trgm: trigrams of the folded text. Stage `infix`
--   (a word anywhere inside a word) selects candidates through it.
--
-- No column, no function and no grant: the indexes are expressions over
-- `body`, so a backup, a restore and the runtime role's column grants are
-- unchanged. Migration 046's index on lower(body) stays for an older build
-- (add-only). Who may read which thread is decided by the server (DG-203's
-- comment policy), never by these indexes.
CREATE INDEX comment_entries_body_tsv ON public.comment_entries
  USING gin ((to_tsvector('simple'::regconfig, lower(regexp_replace(normalize(body, NFD), '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]', '', 'g'))) || to_tsvector('english'::regconfig, lower(regexp_replace(normalize(body, NFD), '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]', '', 'g')))))
  WITH (fastupdate = off)
  WHERE deleted_at IS NULL;
CREATE INDEX comment_entries_fold_trgm ON public.comment_entries
  USING gin (lower(regexp_replace(normalize(body, NFD), '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]', '', 'g')) extensions.gin_trgm_ops)
  WITH (fastupdate = off)
  WHERE deleted_at IS NULL;
