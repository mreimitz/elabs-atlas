-- DG-212: a revision records how it was made and what it changed.
--
-- `revisions.revision_kind` is one of edit, autosave, restore, import or mcp,
-- set by the service in the revision's own insert. Existing rows are
-- backfilled once: a row with `restored_from_revision_id` is a restore, a row
-- whose summary is the browser's autosave text "Edited in Atlas" an
-- autosave, everything else an edit. The backfill is the only update a
-- revision has ever had; `immutable_record` is disabled for that one
-- statement and enabled again in the same transaction.
--
-- `revision_digests` holds the change digest of a revision against its
-- parent, written by the `history.digest` revision hook in the revision's
-- creation transaction and sealed like every other revision child.
--
-- `revision_summary_edits` keeps a revision immutable while its summary
-- becomes editable: each edit is a new append-only row and the latest one is
-- the summary the history shows. The revision's own `summary` never changes.
LOCK TABLE public.revisions IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE public.revisions
  ADD COLUMN revision_kind text NOT NULL DEFAULT 'edit'
  CONSTRAINT revisions_revision_kind_check
  CHECK (revision_kind IN ('edit','autosave','restore','import','mcp'));

ALTER TABLE public.revisions DISABLE TRIGGER immutable_record;
UPDATE public.revisions
  SET revision_kind = CASE WHEN restored_from_revision_id IS NOT NULL THEN 'restore' ELSE 'autosave' END
  WHERE restored_from_revision_id IS NOT NULL OR summary = 'Edited in Atlas';
ALTER TABLE public.revisions ENABLE TRIGGER immutable_record;

CREATE TABLE public.revision_digests (
  revision_id uuid PRIMARY KEY REFERENCES public.revisions(id),
  digest jsonb NOT NULL CHECK (jsonb_typeof(digest) = 'object' AND octet_length(digest::text) <= 65536)
);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.revision_digests FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER sealed_manifest BEFORE INSERT ON public.revision_digests FOR EACH ROW EXECUTE FUNCTION public.seal_revision_child();
REVOKE ALL ON public.revision_digests FROM PUBLIC;

CREATE TABLE public.revision_summary_edits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.subjects(id),
  summary text NOT NULL CHECK (length(summary) <= 4000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (document_id, revision_id) REFERENCES public.revisions(document_id, id)
);
CREATE INDEX revision_summary_edits_latest ON public.revision_summary_edits(revision_id, created_at DESC, id DESC);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.revision_summary_edits FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.revision_summary_edits FROM PUBLIC;
