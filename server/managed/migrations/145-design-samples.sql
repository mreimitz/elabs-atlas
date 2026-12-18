-- rollback: add-only
-- DG-552: the stories, documents and diagrams a design is tried out on. An
-- administrator or the design owner of the section chooses them, at most
-- twelve, in order (`position` 0 first), for a theme package, or for a design
-- that is in none. The preview of a draft and the report of what a change does
-- draw on them first. A row of an unpublished design names its draft; the
-- first approval moves the rows to the document it publishes.
--
-- Only PUT /api/v1/design-drafts/{documentId}/samples writes a list: in one
-- transaction it deletes the design's rows and inserts the new list, audited
-- `design.samples.set`. A row only points at a document: it gives nobody
-- access to it, and deleting either document deletes the row.
--
-- Additive: one new table. Every existing table and checksum is unchanged, and
-- an older release never reads it.
--
-- Rollback: deploy the previous release; then, as the migrator, DROP TABLE
-- public.design_samples and delete this migration's schema_migrations row.
CREATE TABLE public.design_samples (
  design_document_id uuid NOT NULL REFERENCES public.documents(id),
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 11),
  document_id uuid NOT NULL REFERENCES public.documents(id),
  PRIMARY KEY (design_document_id, position),
  UNIQUE (design_document_id, document_id),
  CHECK (design_document_id <> document_id)
);
CREATE INDEX design_samples_document ON public.design_samples (document_id);

REVOKE ALL ON public.design_samples FROM PUBLIC;
