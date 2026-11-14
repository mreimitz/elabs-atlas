-- The Document kind (DG-136 step 2): a stored document may be a Markdown
-- document, kind 'doc', next to diagrams, components and catalog entries.
-- Additive: the three stored-kind checks gain 'doc' and nothing else, so every
-- existing row satisfies them unchanged and migrations 001-023 keep their
-- checksums. Dependency targets stay diagram, component and catalog only
-- (001 revision/publication dependency kinds, 003 dependency trigger):
-- a document can not be pinned yet.
LOCK TABLE public.documents, public.proposal_display_metadata, public.publication_display_metadata IN SHARE ROW EXCLUSIVE MODE;
-- Constraint names are PostgreSQL's generated names for the inline column
-- checks of 001-foundation.sql and 004-workflow-read-models.sql.
ALTER TABLE public.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE public.documents
  ADD CONSTRAINT documents_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc'));
ALTER TABLE public.proposal_display_metadata DROP CONSTRAINT proposal_display_metadata_submitted_kind_check;
ALTER TABLE public.proposal_display_metadata
  ADD CONSTRAINT proposal_display_metadata_submitted_kind_check CHECK (submitted_kind IN ('diagram','component','catalog-entry','doc'));
ALTER TABLE public.publication_display_metadata DROP CONSTRAINT publication_display_metadata_kind_check;
ALTER TABLE public.publication_display_metadata
  ADD CONSTRAINT publication_display_metadata_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc'));
