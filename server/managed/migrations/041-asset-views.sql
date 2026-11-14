-- DG-205: one row per real opening of an asset, split by channel. The `user`
-- channel is a person opening the asset in the web app (viewer, presentation
-- mode, review, or embedded in another document: source `embed:<documentId>`);
-- the `mcp` channel is a read through the hosted MCP endpoint (api_key_id and
-- tool recorded, source null). A re-open by the same viewer on the same
-- channel within 30 minutes extends the row (last_seen_at, duration_s) rather
-- than adding one; the service decides that, the table only holds the rows.
-- `own` marks the owner's own views of their draft; every count leaves them
-- out. Additive: checksums 001-038 and every existing row are unchanged.
CREATE TABLE public.asset_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.documents(id),
  publication_id uuid,
  revision_id uuid REFERENCES public.revisions(id),
  viewer_id uuid NOT NULL REFERENCES public.subjects(id),
  channel text NOT NULL CHECK (channel IN ('user','mcp')),
  source text,
  api_key_id uuid,
  tool text,
  own boolean NOT NULL DEFAULT false,
  started_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  duration_s integer NOT NULL DEFAULT 0 CHECK (duration_s >= 0),
  FOREIGN KEY (document_id, publication_id) REFERENCES public.publications(document_id, id),
  CHECK (last_seen_at >= started_at),
  CHECK (
    (channel = 'user' AND api_key_id IS NULL AND tool IS NULL
      AND source ~ '^(viewer|presentation|review|embed:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$')
    OR
    (channel = 'mcp' AND source IS NULL AND api_key_id IS NOT NULL
      AND tool ~ '^[a-z][a-z0-9_]{0,63}$')
  )
);
CREATE INDEX asset_views_document ON public.asset_views(document_id, started_at DESC);
CREATE INDEX asset_views_dedup ON public.asset_views(viewer_id, document_id, channel, last_seen_at DESC);
REVOKE ALL ON public.asset_views FROM PUBLIC;
