-- rollback: add-only
-- The chart kind (DG-554, RS-42 Chart Studio concept): additive. The three
-- stored-kind checks of migration 130 admit 'chart', and the reference index
-- check of that migration admits it as a target kind, so a placement of a
-- chart (a later DG-554 deliverable) can be listed by the chart's used-in
-- reads. No column is added and no row changes: a chart is searched through
-- the search rows every kind already has (its title, its headline, subheader
-- and source texts and its column labels, src/spec/search-fields.ts).
-- Older code keeps working: it never writes a chart row, and it ignores or
-- refuses one (its asset-kind registry has no chart kind).
-- Checksums 001-131 are unchanged.
LOCK TABLE public.documents, public.proposal_display_metadata, public.publication_display_metadata, public.reference_edges IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.documents
  DROP CONSTRAINT documents_kind_check,
  ADD CONSTRAINT documents_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart'));
ALTER TABLE public.proposal_display_metadata
  DROP CONSTRAINT proposal_display_metadata_submitted_kind_check,
  ADD CONSTRAINT proposal_display_metadata_submitted_kind_check CHECK (submitted_kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart'));
ALTER TABLE public.publication_display_metadata
  DROP CONSTRAINT publication_display_metadata_kind_check,
  ADD CONSTRAINT publication_display_metadata_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart'));
ALTER TABLE public.reference_edges
  DROP CONSTRAINT reference_edges_kind_check,
  ADD CONSTRAINT reference_edges_kind_check CHECK (kind IN ('diagram','doc','image','project','story','product','whiteboard','chart'));
