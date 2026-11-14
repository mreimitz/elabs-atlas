-- Presentation kinds (DG-221 step 1, RS-18): a stored document may be a
-- Presentation, kind 'presentation' (Markdown slides, retained unvalidated
-- until DG-222 wires presentation-compile.mjs), or a brand template, kind
-- 'presentation-template' (its manifest and layout parts, DG-222). Both kinds
-- arrive together so the template asset needs no migration for its kind.
-- Additive: the three stored-kind checks of 030 gain the two kinds and
-- nothing else, so every existing row satisfies them unchanged and migrations
-- 001-038 keep their checksums. No backfill: no document of either kind
-- exists before this migration, and no create path makes one yet.
--
-- Neither kind may be pinned yet (asset-kinds.mjs `dependencySource` null):
-- the dependency kind checks of 025/030, the exact-source trigger and the
-- reference index of 027/030 are unchanged. Embedding a presentation's
-- slides or sections widens them (DG-224).
--
-- Exclude writers of documents and display metadata until the three checks
-- are in place; the tables are locked in one statement, as in 027 and 030.
LOCK TABLE public.documents, public.proposal_display_metadata, public.publication_display_metadata IN SHARE ROW EXCLUSIVE MODE;

-- The three stored-kind checks of 030 (constraint names are PostgreSQL's
-- generated names for the inline column checks of 001 and 004).
ALTER TABLE public.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE public.documents
  ADD CONSTRAINT documents_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','presentation','presentation-template'));
ALTER TABLE public.proposal_display_metadata DROP CONSTRAINT proposal_display_metadata_submitted_kind_check;
ALTER TABLE public.proposal_display_metadata
  ADD CONSTRAINT proposal_display_metadata_submitted_kind_check CHECK (submitted_kind IN ('diagram','component','catalog-entry','doc','image','presentation','presentation-template'));
ALTER TABLE public.publication_display_metadata DROP CONSTRAINT publication_display_metadata_kind_check;
ALTER TABLE public.publication_display_metadata
  ADD CONSTRAINT publication_display_metadata_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','presentation','presentation-template'));
