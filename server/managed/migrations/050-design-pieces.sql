-- Added and retired design pieces (DG-178, owner decisions 2026-10-19: an
-- administrator adds and retires design pieces directly, no approval; the
-- earlier version is kept so a change can be undone). Additive: checksums
-- 001-049 and every existing row are unchanged.
--
-- hosted_design_seeds: the release's pieces a tenant has received, one row per
-- slug, written once by the services' seed and permanent. A shipped piece
-- shows in a tenant only once seeded, and is seeded once: a piece an
-- administrator retired is never brought back by a later seed or release.
CREATE TABLE public.hosted_design_seeds (
  tenant_id uuid NOT NULL,
  slug text NOT NULL CONSTRAINT hosted_design_seeds_slug CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  seeded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, slug)
);
-- hosted_design_pieces: an append-only log per tenant and slug, read as a
-- stack like hosted_design_art (`undoes` names the row an undo took back). A
-- row with an entry adds the piece (its metadata and the picture it was added
-- with, its "original"); a row without one retires it. A slug without rows is
-- the release's piece when it was seeded, and no piece otherwise.
CREATE TABLE public.hosted_design_pieces (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  slug text NOT NULL CONSTRAINT hosted_design_pieces_slug CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  entry jsonb CONSTRAINT hosted_design_pieces_entry CHECK (
    entry IS NULL OR (jsonb_typeof(entry) = 'object' AND octet_length(entry::text) <= 8192)),
  media_type text CONSTRAINT hosted_design_pieces_media_type CHECK (media_type IN ('image/svg+xml', 'image/png')),
  image_bytes bytea CONSTRAINT hosted_design_pieces_size CHECK (octet_length(image_bytes) BETWEEN 1 AND 524288),
  revision text CONSTRAINT hosted_design_pieces_revision CHECK (revision ~ '^[a-f0-9]{64}$'),
  undoes uuid REFERENCES public.hosted_design_pieces(id),
  actor_id uuid NOT NULL REFERENCES public.subjects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT hosted_design_pieces_picture CHECK (
    (entry IS NULL AND image_bytes IS NULL AND media_type IS NULL AND revision IS NULL)
    OR (entry IS NOT NULL AND image_bytes IS NOT NULL AND media_type IS NOT NULL AND revision IS NOT NULL))
);
CREATE INDEX hosted_design_pieces_key ON public.hosted_design_pieces(tenant_id, slug, created_at);
CREATE INDEX hosted_design_pieces_revision ON public.hosted_design_pieces(tenant_id, slug, revision);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.hosted_design_seeds FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.hosted_design_seeds FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.hosted_design_pieces FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.hosted_design_pieces FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.hosted_design_seeds FROM PUBLIC;
REVOKE ALL ON public.hosted_design_pieces FROM PUBLIC;
