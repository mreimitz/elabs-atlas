-- DG-331: Markdown documents become searchable by their body, headings and
-- heading ids.
--
-- Until now the search index text (`document_search_text.body_text`, migration
-- 044) read every revision as YAML, so a Markdown document (stored kind `doc`)
-- was indexed by its title only. The server now reads a `doc` revision with a
-- Markdown normaliser (src/spec/markdown-search-fields.ts); this migration
-- marks every existing row of a `doc` document as not extracted, so that:
--
-- - each such row is a search candidate at once (an unextracted row always
--   is, `documents.listCandidates` `searchScope`) and is matched against its
--   full text, so no Markdown document is missed while the rows are rebuilt;
-- - the server's startup step (server/managed/search-text.mjs
--   `backfillSearchText`, its repair pass, under the backfill's advisory
--   lock) rewrites each row with the new text and marks it extracted again.
--
-- Only `extracted` changes, and only on derived rows; no document, revision
-- or other table changes. An older server that rewrote such a row would mark
-- it extracted with the old title-only text; the rows of a document saved
-- after this release always carry the new text.
UPDATE public.document_search_text t
SET extracted = false
FROM public.documents d
WHERE d.id = t.document_id
  AND d.kind = 'doc'
  AND t.extracted;
