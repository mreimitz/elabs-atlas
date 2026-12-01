-- rollback: add-only
-- DG-125: the permanent purge of old Trash entries, built and switched off
-- (owner decision 2026-12-01: no retention period may be set until gate
-- G-RETENTION records one). The operator tool scripts/purge-managed.mjs runs
-- with the migration credential; the runtime and backup roles get nothing.
--
-- trash_purges holds one receipt per purged Trash entry, written in the
-- entry's own transaction before anything is removed. Receipts are never
-- changed or deleted.
CREATE TABLE public.trash_purges(
 id uuid PRIMARY KEY,
 run_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES public.subjects(id),
 entry_kind text NOT NULL CHECK(entry_kind IN ('document','folder')),
 entry_id uuid NOT NULL,
 deleted_at timestamptz NOT NULL,
 purge_after_days integer NOT NULL CHECK(purge_after_days>0),
 cutoff timestamptz NOT NULL CHECK(deleted_at<=cutoff),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 creation_xid xid8 NOT NULL DEFAULT pg_current_xact_id());
CREATE INDEX trash_purges_run ON public.trash_purges(run_id,created_at);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.trash_purges
 FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_seal BEFORE TRUNCATE ON public.trash_purges
 FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.trash_purges FROM PUBLIC;

-- The one unlock. A row-level DELETE on a content table the purge clears
-- passes only inside a transaction that has inserted its own trash_purges
-- receipt and named it in the setting atlas.purge_run. Everything else stays
-- refused exactly as before: UPDATE and TRUNCATE, every other table (audit,
-- schema_migrations, trash_purges, backups, catalog history and the rest), a
-- receipt from another transaction, and a role that cannot read
-- trash_purges (atlas_runtime and atlas_backup fail on the lookup).
CREATE OR REPLACE FUNCTION public.forbid_immutable_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE run text; BEGIN
 IF TG_OP='DELETE' AND TG_LEVEL='ROW' AND TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME = ANY(ARRAY[
   'asset_bytes','asset_objects','asset_uploads','catalog_source_descriptors',
   'content_theme_publications','copy_origins','document_block_revisions',
   'document_import_sources','document_manifest_seals',
   'document_publication_designs','export_part_seals','export_parts','exports',
   'proposal_display_metadata','proposal_manifest_seals',
   'publication_dependencies','publication_display_metadata',
   'publication_manifest_seals','publications','review_approval_receipts',
   'revision_assets','revision_block_pins','revision_catalog_manifests',
   'revision_catalog_snapshots','revision_catalog_sources',
   'revision_dependencies','revision_digests','revision_manifest_seals',
   'revision_override_bases','revision_summary_edits','revisions',
   'story_publication_templates','template_migration_diagnostics',
   'template_review_stories']) THEN
  run := current_setting('atlas.purge_run', true);
  IF run ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   AND EXISTS(SELECT 1 FROM public.trash_purges p
    WHERE p.id=run::uuid AND p.creation_xid=pg_current_xact_id()) THEN
   RETURN OLD;
  END IF;
 END IF;
 RAISE EXCEPTION 'immutable record' USING ERRCODE='23514';
END $$;
