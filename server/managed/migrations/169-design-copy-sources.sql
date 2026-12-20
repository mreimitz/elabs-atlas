-- rollback: add-only
-- DG-TBD (RS-50; drafted in DG-608's hand-off, lead call 2026-12-20): a copied
-- design system draft records its source. A copy of a design or theme package
-- ("A copy of", `POST /api/v1/design-drafts` with `asNew`) is a new design
-- with no lineage, so its proposal never leads back to the original. This
-- table keeps, beside that, the publication the copy was taken from, so the
-- theme editor marks each changed colour "was ..." against it and offers
-- "Only changed", as it does for a next version.
--
-- One row per draft document the copy created: the package draft (source:
-- the package publication) and each member draft (source: that member's
-- publication in the copied release), and the draft of a single copied
-- design. A copy of a copied design records the first source: the source
-- recorded for the document it copies, or for the draft that document was
-- published from (content-services.mjs `copiedAsNew`). Written once, in the
-- transaction that creates the draft; never updated.
--
-- The source is a marker, never a permission: whoever reads the draft reads
-- this id, and the editor and MCP read its text only as the person, so a
-- source they can no longer read marks nothing. The Trash purge deletes the
-- row with its draft, and with the source publication (trash-purge.mjs
-- `PURGE_FOREIGN_KEYS`), so a recorded source never holds an original back.
--
-- Rollback: additive. Older code never reads the table; deploy the previous
-- release and nothing else. Copied drafts then show no "was" marks again.
CREATE TABLE public.design_copy_sources (
  document_id uuid NOT NULL,
  source_publication_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT design_copy_sources_pkey PRIMARY KEY (document_id),
  CONSTRAINT design_copy_sources_document_fk FOREIGN KEY (document_id) REFERENCES public.documents(id),
  CONSTRAINT design_copy_sources_publication_fk FOREIGN KEY (source_publication_id) REFERENCES public.publications(id)
);
CREATE INDEX design_copy_sources_publication ON public.design_copy_sources(source_publication_id);
REVOKE ALL ON public.design_copy_sources FROM PUBLIC;
