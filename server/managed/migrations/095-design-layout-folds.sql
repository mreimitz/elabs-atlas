-- DG-328 deliverable F (owner decision 2026-11-19, "Carry them over"): the
-- page layouts a tenant moved with DG-178 (hosted_design_layouts, schema 35,
-- frozen by 082) are copied once into its stored document designs. Additive:
-- checksums 001-094 and every existing row are unchanged; the frozen DG-178
-- tables are only read.
--
-- design_layout_folds: one permanent row per tenant and document design
-- (plain, whitepaper) once the starter run's layout fold
-- (server/managed/design-fold.mjs, foldDesignLayouts) settled that design's
-- frozen layout. `outcome`:
--   folded    a reviewed revision of the stored document design (its art
--             zones) was approved; `publication_id` is that publication;
--   nothing   no layout to carry (restored to the release's, invalid, or the
--             design already carries it);
--   kept      a person had already published other art zones for the
--             design, which stay;
--   declined  a person decided against the fold's proposal.
-- Until a design has a row, GET /api/catalog/design keeps listing its frozen
-- layout and the paged view draws it; from then on the published document
-- design places the art. A row is never written again, so a position an
-- administrator later changes in Design is never put back.
CREATE TABLE public.design_layout_folds (
  tenant_id uuid NOT NULL,
  design_id text NOT NULL CHECK (design_id ~ '^[a-z][a-z0-9-]{0,63}$'),
  outcome text NOT NULL CHECK (outcome IN ('folded', 'nothing', 'kept', 'declined')),
  document_id uuid REFERENCES public.documents(id),
  publication_id uuid REFERENCES public.publications(id),
  actor_id uuid NOT NULL REFERENCES public.subjects(id),
  request_id text NOT NULL CHECK (length(request_id) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, design_id),
  CHECK ((outcome = 'folded') = (publication_id IS NOT NULL)),
  CHECK (outcome = 'nothing' OR document_id IS NOT NULL)
);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.design_layout_folds FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.design_layout_folds FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.design_layout_folds FROM PUBLIC;
