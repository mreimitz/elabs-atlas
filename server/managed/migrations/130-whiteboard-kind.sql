-- rollback: add-only
-- The whiteboard kind (DG-533, RS-40 whiteboard concept): additive. The three
-- stored-kind checks of migration 080 admit 'whiteboard'; the reference index
-- check of migration 078 admits it as a target kind, and the reference index
-- gains a nullable part-level target: target_scope names the part of a
-- whiteboard a link points at (the whole board, a frame, one object, a layout,
-- a step, an area or a rectangle of the canvas; the link grammar's scopes) and target_scope_ref the part's ID (or,
-- for a rectangle, its geometry); both are null for every edge written so far
-- and for every edge that names a whole document. The edge's key is
-- unchanged: the scope writer (a later DG-533 deliverable) widens it when it
-- stores more than one scope per target. Each revision gains a nullable
-- whiteboard_ids: for a whiteboard's revision, every ID the board has ever
-- declared up to and including that revision (the parent revision's set plus
-- the revision's own IDs, so it never shrinks), from which a save finds the
-- retired IDs it may not reuse without reading the board's history; it is null
-- for every other kind and every revision written so far. No row changes.
-- Older code keeps working: it never writes the new columns, and it ignores or
-- refuses a whiteboard row (its asset-kind registry has no whiteboard kind).
-- Checksums 001-129 are unchanged.
LOCK TABLE public.documents, public.revisions, public.proposal_display_metadata, public.publication_display_metadata, public.reference_edges IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.documents
  DROP CONSTRAINT documents_kind_check,
  ADD CONSTRAINT documents_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard'));
ALTER TABLE public.proposal_display_metadata
  DROP CONSTRAINT proposal_display_metadata_submitted_kind_check,
  ADD CONSTRAINT proposal_display_metadata_submitted_kind_check CHECK (submitted_kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard'));
ALTER TABLE public.publication_display_metadata
  DROP CONSTRAINT publication_display_metadata_kind_check,
  ADD CONSTRAINT publication_display_metadata_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard'));
ALTER TABLE public.reference_edges
  DROP CONSTRAINT reference_edges_kind_check,
  ADD CONSTRAINT reference_edges_kind_check CHECK (kind IN ('diagram','doc','image','project','story','product','whiteboard')),
  ADD COLUMN target_scope text,
  ADD COLUMN target_scope_ref text,
  ADD CONSTRAINT reference_edges_target_scope_check CHECK (target_scope IS NULL OR target_scope IN ('board','frame','object','layout','step','area','rect')),
  ADD CONSTRAINT reference_edges_target_scope_ref_check CHECK (
    (target_scope IS NULL OR target_scope = 'board') = (target_scope_ref IS NULL)
    AND (target_scope_ref IS NULL OR length(target_scope_ref) BETWEEN 1 AND 256)
  );
ALTER TABLE public.revisions
  ADD COLUMN whiteboard_ids text[];
