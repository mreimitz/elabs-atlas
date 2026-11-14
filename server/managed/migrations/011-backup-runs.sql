-- Nightly backup runs (owner decisions 2026-10-05). Additive: one new
-- immutable table; checksums 001-010 and every existing row are unchanged.
-- One row per completed backup, recorded by the dedicated backup database
-- role (infra/azure/sql/30-backup-role.sql) only once the destination holds
-- the backup: for a directory after every file and the manifest were written
-- and verified, for git after the pushed (or unchanged) commit was confirmed
-- as the remote branch head. A failed export or push records nothing. The
-- backup acts with that database credential, not as a person, so there is
-- no actor column. The runtime role needs no grant on this table.
CREATE TABLE public.backup_runs (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  -- Database time of the consistent snapshot the export was planned from.
  started_at timestamptz NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  document_count integer NOT NULL CONSTRAINT backup_runs_document_count CHECK (document_count >= 0),
  total_bytes bigint NOT NULL CONSTRAINT backup_runs_total_bytes CHECK (total_bytes >= 0),
  -- SHA-256 of the exact bytes of atlas-backup-manifest.json.
  manifest_digest text NOT NULL CONSTRAINT backup_runs_manifest_digest CHECK (manifest_digest ~ '^sha256:[a-f0-9]{64}$'),
  format_version integer NOT NULL CONSTRAINT backup_runs_format_version CHECK (format_version > 0),
  -- Schema version of the database the export was read from.
  source_schema_version integer NOT NULL CONSTRAINT backup_runs_source_schema CHECK (source_schema_version > 0),
  -- Where the backup went: the backup git repository (scripts/backup-nightly.mjs)
  -- or a local directory (scripts/backup-managed.mjs).
  destination text NOT NULL CONSTRAINT backup_runs_destination CHECK (destination IN ('git', 'directory')),
  -- For git, the verified remote branch head that holds this backup (SHA-1 or
  -- SHA-256 object ID); for a directory, none.
  git_commit text CONSTRAINT backup_runs_git_commit CHECK (git_commit ~ '^[a-f0-9]{40}([a-f0-9]{24})?$'),
  CONSTRAINT backup_runs_git_commit_required CHECK ((destination = 'git') = (git_commit IS NOT NULL)),
  CONSTRAINT backup_runs_order CHECK (completed_at >= started_at)
);
CREATE INDEX backup_runs_recent ON public.backup_runs(tenant_id, completed_at, id);
-- Immutable like every other record: no update or delete, and no truncate
-- (row triggers do not fire for TRUNCATE).
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.backup_runs FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.backup_runs FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.backup_runs FROM PUBLIC;
