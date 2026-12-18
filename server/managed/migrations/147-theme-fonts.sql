-- rollback: add-only
-- DG-549 (part 1): the font files a theme names. A theme's `typefaces` map
-- names each file of a family as sha256:<content_hash>; this table holds the
-- bytes, one immutable row per tenant and content hash, like theme_artwork
-- (migration 094). A file is a WOFF2, TrueType or OpenType font of at most
-- 8 MiB whose own bytes say so (src/spec/theme-font-rules.mjs) before it is
-- stored. Uploading identical bytes again inserts nothing (ON CONFLICT DO
-- NOTHING), so the upload is idempotent. Rows are immutable: a theme stops
-- naming a font through a new theme revision, never by deleting bytes, so
-- every approved theme version keeps its fonts.
--
-- Additive: one new table. Every existing table and checksum is unchanged,
-- and an older release never reads it.
--
-- Rollback: deploy the previous release; then, as the migrator, DROP TABLE
-- public.theme_fonts and delete this migration's schema_migrations row.
CREATE TABLE public.theme_fonts (
  tenant_id uuid NOT NULL,
  content_hash text NOT NULL CHECK (content_hash ~ '^[a-f0-9]{64}$'),
  media_type text NOT NULL CHECK (media_type IN ('font/woff2', 'font/ttf', 'font/otf')),
  font_bytes bytea NOT NULL CHECK (octet_length(font_bytes) BETWEEN 1 AND 8388608),
  uploaded_by uuid NOT NULL REFERENCES public.subjects(id),
  request_id text NOT NULL CHECK (length(request_id) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, content_hash),
  CHECK (content_hash = encode(sha256(font_bytes), 'hex'))
);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.theme_fonts FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.theme_fonts FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();

REVOKE ALL ON public.theme_fonts FROM PUBLIC;
