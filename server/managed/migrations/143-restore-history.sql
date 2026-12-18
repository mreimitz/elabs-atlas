-- rollback: add-only
-- A restore puts back what was published and approved (DG-572). Ten checks
-- compare a new row with the state of this moment: the text's present title,
-- its present link, the folder it lies in. They hold for an approval that
-- happens now and cannot hold for one that happened last month. While an
-- operator's restore writes such history, and only then, these ten step
-- aside. What they guard is the order of live work, not who may do what: the
-- role that writes is the same with and without them, and every other check
-- (what a proposal may become, what a publication shows, what is sealed, who
-- approved) stays in force for restored rows as well.
-- A restore is recognised by its own audit row: it writes one with the
-- action 'operator.restore.history' and names it in the transaction's setting
-- atlas.restore_run. A setting without that row, or with the row of another
-- transaction, changes nothing; so each use leaves a record nobody can alter.
-- The ten triggers are made again under their names, with the functions they
-- had; no function body changes. folder_publications also says whether a
-- publication was for named people only, without naming them, so that a backup
-- can record it. Older code keeps working: it never sets the setting, and
-- reads the columns it knows. Checksums 001-139 are unchanged.
LOCK TABLE public.documents, public.revisions, public.proposals, public.publications, public.proposal_display_metadata, public.proposal_manifest_seals, public.folder_publications IN SHARE ROW EXCLUSIVE MODE;

CREATE FUNCTION public.atlas_restoring_history() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  run text := current_setting('atlas.restore_run', true);
BEGIN
  -- Never null: a trigger condition that is null would skip the check.
  IF run IS NULL OR run !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
  RETURN EXISTS(SELECT 1 FROM public.audit a WHERE a.id=run::uuid AND a.action='operator.restore.history' AND a.creation_xid=pg_current_xact_id());
END $$;
-- Every role that writes one of these tables evaluates the condition. It
-- answers only for the caller's own transaction.
GRANT EXECUTE ON FUNCTION public.atlas_restoring_history() TO PUBLIC;

DROP TRIGGER revision_target ON public.revisions;
CREATE CONSTRAINT TRIGGER revision_target AFTER INSERT ON public.revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NOT public.atlas_restoring_history()) EXECUTE FUNCTION public.check_revision_target();

DROP TRIGGER document_published_as ON public.documents;
CREATE TRIGGER document_published_as BEFORE INSERT OR UPDATE ON public.documents FOR EACH ROW WHEN (NOT public.atlas_restoring_history()) EXECUTE FUNCTION public.guard_document_published_as();

DROP TRIGGER sealed_display ON public.proposal_display_metadata;
CREATE TRIGGER sealed_display BEFORE INSERT ON public.proposal_display_metadata FOR EACH ROW WHEN (NOT public.atlas_restoring_history()) EXECUTE FUNCTION public.insert_proposal_display();
DROP TRIGGER proposal_display_valid ON public.proposal_display_metadata;
CREATE TRIGGER proposal_display_valid AFTER INSERT ON public.proposal_display_metadata FOR EACH ROW WHEN (NOT public.atlas_restoring_history()) EXECUTE FUNCTION public.check_proposal_display();
DROP TRIGGER proposal_display_required ON public.proposals;
CREATE CONSTRAINT TRIGGER proposal_display_required AFTER INSERT ON public.proposals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NOT public.atlas_restoring_history()) EXECUTE FUNCTION public.check_proposal_display();
DROP TRIGGER proposal_display_closure ON public.proposal_manifest_seals;
CREATE TRIGGER proposal_display_closure BEFORE INSERT ON public.proposal_manifest_seals FOR EACH ROW WHEN (NOT public.atlas_restoring_history()) EXECUTE FUNCTION public.check_proposal_display();

DROP TRIGGER approved_publication_required ON public.proposals;
CREATE CONSTRAINT TRIGGER approved_publication_required AFTER UPDATE ON public.proposals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NOT public.atlas_restoring_history()) EXECUTE FUNCTION public.check_review_publication();
DROP TRIGGER publication_approval_required ON public.publications;
CREATE CONSTRAINT TRIGGER publication_approval_required AFTER INSERT ON public.publications DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NOT public.atlas_restoring_history()) EXECUTE FUNCTION public.check_review_publication();

DROP TRIGGER folder_publication_snapshot ON public.folder_publications;
CREATE CONSTRAINT TRIGGER folder_publication_snapshot AFTER INSERT ON public.folder_publications DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NOT public.atlas_restoring_history()) EXECUTE FUNCTION public.check_folder_publication_snapshot();
DROP TRIGGER folder_publication_outcome ON public.folder_publications;
CREATE CONSTRAINT TRIGGER folder_publication_outcome AFTER UPDATE ON public.folder_publications DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NOT public.atlas_restoring_history()) EXECUTE FUNCTION public.check_folder_publication_outcome();

ALTER TABLE public.folder_publications ADD COLUMN named_audience boolean GENERATED ALWAYS AS (reader_ids IS NOT NULL) STORED;

-- The nightly backup records when each document was made, so that a restore
-- keeps that date. The same column is in infra/azure/sql/30-backup-role.sql;
-- a database without the atlas_backup role skips it.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='atlas_backup') THEN
  GRANT SELECT (created_at) ON public.documents TO atlas_backup;
 END IF;
END $$;
