-- DG-328 deliverable B1 (RS-27 concept §3.3): the byte store of theme
-- artwork. Additive: checksums 001-093 and every existing row are unchanged;
-- the frozen DG-178 tables (migration 082) are not touched.
--
-- theme_artwork: one row per picture a theme may name, keyed by the tenant
-- and the SHA-256 of its bytes (a theme names it as sha256:<content_hash>).
-- A picture is an SVG or a PNG of at most 512 KiB that passed the catalog
-- image checks (server/catalog-core.mjs parseImageUpload, DG-178) before it
-- was stored. Uploading identical bytes again inserts nothing (ON CONFLICT
-- DO NOTHING), so the upload is idempotent. Rows are immutable: a theme stops
-- naming a picture through a new theme revision, never by deleting bytes,
-- so every approved theme version keeps drawing.
CREATE TABLE public.theme_artwork (
  tenant_id uuid NOT NULL,
  content_hash text NOT NULL CHECK (content_hash ~ '^[a-f0-9]{64}$'),
  media_type text NOT NULL CHECK (media_type IN ('image/svg+xml', 'image/png')),
  image_bytes bytea NOT NULL CHECK (octet_length(image_bytes) BETWEEN 1 AND 524288),
  uploaded_by uuid NOT NULL REFERENCES public.subjects(id),
  request_id text NOT NULL CHECK (length(request_id) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, content_hash),
  CHECK (content_hash = encode(sha256(image_bytes), 'hex'))
);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.theme_artwork FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.theme_artwork FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.theme_artwork FROM PUBLIC;
