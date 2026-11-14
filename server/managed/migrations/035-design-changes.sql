-- Design changes (DG-178, owner decisions 2026-10-19: administrators change the
-- design pieces and page designs directly, no approval; the earlier version is
-- kept so a change can be undone). Additive: checksums 001-034 and every
-- existing row are unchanged.
--
-- Both tables are append-only logs, one per tenant and key; the latest row of
-- a key (latest created_at; writers of one key are serialized, so
-- clock_timestamp() orders them) is the current state, and a tenant without rows uses the
-- release's own (public/icons/design/<slug>.svg, the design's placements in
-- code). `undoes` names the row an undo took back: the services read a key's
-- rows as a stack (a change pushes, an undo pops), so undo walks back through
-- every earlier version and never needs to delete one.
--
-- hosted_design_art: a piece's picture. image_bytes null is "the release's
-- picture again" (Restore original).
CREATE TABLE public.hosted_design_art (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  slug text NOT NULL CONSTRAINT hosted_design_art_slug CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  media_type text CONSTRAINT hosted_design_art_media_type CHECK (media_type IN ('image/svg+xml', 'image/png')),
  image_bytes bytea CONSTRAINT hosted_design_art_size CHECK (octet_length(image_bytes) BETWEEN 1 AND 524288),
  revision text CONSTRAINT hosted_design_art_revision CHECK (revision ~ '^[a-f0-9]{64}$'),
  undoes uuid REFERENCES public.hosted_design_art(id),
  actor_id uuid NOT NULL REFERENCES public.subjects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT hosted_design_art_picture CHECK (
    (image_bytes IS NULL AND media_type IS NULL AND revision IS NULL)
    OR (image_bytes IS NOT NULL AND media_type IS NOT NULL AND revision IS NOT NULL))
);
CREATE INDEX hosted_design_art_key ON public.hosted_design_art(tenant_id, slug, created_at);
CREATE INDEX hosted_design_art_revision ON public.hosted_design_art(tenant_id, slug, revision);
-- hosted_design_layouts: where a page design puts its pictures (the placement
-- list the services validate). placements null is "the release's layout again".
CREATE TABLE public.hosted_design_layouts (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  design_id text NOT NULL CONSTRAINT hosted_design_layouts_design CHECK (design_id ~ '^[a-z][a-z0-9-]{0,63}$'),
  placements jsonb CONSTRAINT hosted_design_layouts_placements CHECK (
    placements IS NULL OR (jsonb_typeof(placements) = 'array' AND octet_length(placements::text) <= 65536)),
  undoes uuid REFERENCES public.hosted_design_layouts(id),
  actor_id uuid NOT NULL REFERENCES public.subjects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX hosted_design_layouts_key ON public.hosted_design_layouts(tenant_id, design_id, created_at);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.hosted_design_art FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.hosted_design_art FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.hosted_design_layouts FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.hosted_design_layouts FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.hosted_design_art FROM PUBLIC;
REVOKE ALL ON public.hosted_design_layouts FROM PUBLIC;
