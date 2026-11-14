-- DG-323 deliverable B (RS-27 concept §3.3, §3.6 and §7): the DG-178 design
-- changes fold into the default theme and their tables freeze. Additive:
-- checksums 001-081 and every existing row are unchanged.
--
-- Freeze: the four DG-178 tables (schemas 35 and 50) refuse every insert from
-- now on, whoever writes. Their rows stay as history: the fold reads them once
-- per tenant, and GET /api/catalog/design-art keeps serving their pictures by
-- content hash (a folded theme names a picture as sha256:<revision>). Updates,
-- deletes and truncates were already refused (immutable_record and
-- immutable_truncate). Writes now go through Design (a theme revision,
-- reviewed and published).
CREATE FUNCTION public.forbid_frozen_design_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'design changes now go through Design' USING ERRCODE='42501';
END;
$$;
REVOKE ALL ON FUNCTION public.forbid_frozen_design_insert() FROM PUBLIC;
CREATE TRIGGER frozen_design BEFORE INSERT ON public.hosted_design_art FOR EACH ROW EXECUTE FUNCTION public.forbid_frozen_design_insert();
CREATE TRIGGER frozen_design BEFORE INSERT ON public.hosted_design_layouts FOR EACH ROW EXECUTE FUNCTION public.forbid_frozen_design_insert();
CREATE TRIGGER frozen_design BEFORE INSERT ON public.hosted_design_pieces FOR EACH ROW EXECUTE FUNCTION public.forbid_frozen_design_insert();
CREATE TRIGGER frozen_design BEFORE INSERT ON public.hosted_design_seeds FOR EACH ROW EXECUTE FUNCTION public.forbid_frozen_design_insert();

-- design_artwork_folds: one permanent row per tenant once its frozen design
-- changes were folded into its default theme (the starter run's fold,
-- server/managed/design-fold.mjs). `theme_publication_id` is the publication
-- the fold approved, or null when the tenant had nothing to fold (or the
-- theme already carried it). A tenant with a row is never folded again, so a
-- piece an administrator later changes in Design is never put back.
CREATE TABLE public.design_artwork_folds (
  tenant_id uuid PRIMARY KEY,
  theme_document_id uuid NOT NULL REFERENCES public.documents(id),
  theme_publication_id uuid REFERENCES public.publications(id),
  actor_id uuid NOT NULL REFERENCES public.subjects(id),
  request_id text NOT NULL CHECK (length(request_id) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.design_artwork_folds FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.design_artwork_folds FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.design_artwork_folds FROM PUBLIC;
