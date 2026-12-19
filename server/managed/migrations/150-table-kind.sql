-- rollback: add-only
-- The table kind (DG-584, draft contract of RS-45, section 4.1): additive. The
-- three stored-kind checks of migration 138 admit 'table', and the reference
-- index check of that migration admits it as a target kind, so a placement of
-- a table (a later item) can be listed by the table's used-in reads. No column
-- is added and no row changes: a table's rows live in the row store of
-- migration 149. Older code keeps working: it never writes a table row, and it
-- ignores or refuses one (its asset-kind registry has no table kind).
-- Checksums 001-149 are unchanged.
LOCK TABLE public.documents, public.proposal_display_metadata, public.publication_display_metadata, public.reference_edges IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.documents
  DROP CONSTRAINT documents_kind_check,
  ADD CONSTRAINT documents_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart','design-package','table'));
ALTER TABLE public.proposal_display_metadata
  DROP CONSTRAINT proposal_display_metadata_submitted_kind_check,
  ADD CONSTRAINT proposal_display_metadata_submitted_kind_check CHECK (submitted_kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart','design-package','table'));
ALTER TABLE public.publication_display_metadata
  DROP CONSTRAINT publication_display_metadata_kind_check,
  ADD CONSTRAINT publication_display_metadata_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart','design-package','table'));
ALTER TABLE public.reference_edges
  DROP CONSTRAINT reference_edges_kind_check,
  ADD CONSTRAINT reference_edges_kind_check CHECK (kind IN ('diagram','doc','image','project','story','product','whiteboard','chart','catalog-entry','story-template','theme','document-design','design-package','table'));
