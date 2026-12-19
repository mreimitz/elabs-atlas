-- rollback: add-only
-- A part change waiting to reach the inboxes of the people whose documents use
-- the part (DG-150). The approval that publishes a part, or the trash that
-- withdraws it, writes one row here inside its own transaction instead of one
-- inbox entry per using document; once it has committed, the row is drained
-- in a transaction of its own: the entries are written, at most 200 people
-- per change, and the row is deleted. A row left behind (the server stopped
-- between the commit and the drain) is drained by the next change or by the
-- daily job `part-change-drain`.
--
-- event: `part-republished` (publication_id is the part's new current
-- publication, previous_publication_id the one it replaced) or
-- `part-withdrawn` (publication_id is the current publication when the part
-- went to the trash). excluded_ids: the people who get no entry (the approver
-- and the proposal's author, or the person who trashed the part).
-- parent_document_id: the document an owned chart was published with, which
-- gets no entry (DG-574).
--
-- The permanent purge of the part removes the row with its publication.
-- Nothing existing changes: older code never reads the table and fans out
-- inside the transaction as before.
CREATE TABLE public.part_change_notices (
  id uuid PRIMARY KEY,
  part_document_id uuid NOT NULL,
  publication_id uuid NOT NULL,
  previous_publication_id uuid,
  event text NOT NULL CHECK (event IN ('part-republished', 'part-withdrawn')),
  excluded_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(excluded_ids) <= 2),
  parent_document_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT part_change_notices_publication_fk FOREIGN KEY (part_document_id, publication_id)
    REFERENCES public.publications(document_id, id) ON DELETE CASCADE
);
CREATE INDEX part_change_notices_created ON public.part_change_notices(created_at, id);
