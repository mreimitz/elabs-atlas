-- rollback: add-only
-- DG-487: the recent work read (GET /api/v1/me/recent) finds the documents a
-- person saved revisions of, and the newest revision of each, without scanning
-- every revision: a skip scan over the person's distinct documents, then one
-- probe per document. `revision_kind` rides along so both are index-only
-- scans and the read can tell a save through the hosted MCP (kind `mcp`) from
-- the person's own. Additive: no row, constraint or existing index changes,
-- and older code never reads the index.
CREATE INDEX revisions_actor_document
  ON public.revisions(actor_id, document_id, created_at DESC)
  INCLUDE (revision_kind);
