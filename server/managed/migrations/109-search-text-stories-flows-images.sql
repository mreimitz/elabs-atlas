-- DG-478 (RS-38 findings F1 and F2): stories, diagram narration, flow labels
-- and image descriptions become searchable.
--
-- Until now the search index text (`document_search_text.body_text`, migration
-- 044) read a story (kind `story`) as YAML, so only its front matter was
-- indexed and no slide text or speaker note was; it left out a diagram's story
-- step `text` and every flow `label` (kinds `diagram` and `component`, both
-- written in the Atlas dialect); and it left out an Image asset descriptor's
-- `alt`, `caption` and `credit` (kind `image`). The server now reads those
-- fields (src/spec/search-fields.ts, src/spec/story-search-fields.ts); this
-- migration marks every existing row of a document of those four kinds as not
-- extracted, so that:
--
-- - each such row is a search candidate at once (an unextracted row always
--   is) and is matched against its full text, so no such document is missed
--   while the rows are rebuilt;
-- - the server's startup step (server/managed/search-text.mjs
--   `backfillSearchText`, its repair pass, under the backfill's advisory
--   lock) rewrites each row with the new text and marks it extracted again.
--
-- Only `extracted` changes, and only on derived rows; no document, revision
-- or other table changes, and no grant. An older server that rewrote such a
-- row would mark it extracted with the old text; the rows of a document saved
-- after this release always carry the new text.
UPDATE public.document_search_text t
SET extracted = false
FROM public.documents d
WHERE d.id = t.document_id
  AND d.kind IN ('diagram', 'component', 'story', 'image')
  AND t.extracted;
