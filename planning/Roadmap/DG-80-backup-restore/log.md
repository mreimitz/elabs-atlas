# DG-80 log

## 2026-11-22

* **New tables outside backup and export (DG-165)**: migration 096 adds `document_blocks`, `document_block_revisions` and `revision_block_pins` (landed in `2b795e2d`). The data-handling inventory lists them, but the backup and export paths do not carry them yet, so a restored or exported document loses its Blocks. Open code gap for this item.

## 2026-10-26

* **Release scope**: This item does not hold the next release (owner decision 2026-10-26: app gaps hold it, operations gaps do not). The live and owner-only steps (timed live restore, observed backup run, runbook followed by another operator) moved to DG-123; the code gaps stay open as later work.

* **Audit**: milestones checked against main 8e3162e3's code and tests (not this log); point-in-time restore settings, the separate backup role and the nightly git backup met in code; see "Open gaps (audit 2026-10-26)".

## 2026-10-05

* **Status and wording (2026-10-05)**: Status set to `active` because the nightly git backup has landed (not run on Azure or GitHub). Still missing: a timed restore drill, access reconciliation after a restore, protection of recovery copies from application credentials, a named operator.

* **Owner decisions (2026-10-05)**: A nightly backup writes the current version of every live managed document, including everyone's Personal areas and private drafts, as readable YAML into a separate private GitHub repository (owner-provided SSH deploy key). Its authority is a dedicated database role, not a person: no person gains read access inside Atlas and no route or MCP tool reaches it. Deleted documents leave the next backup commit but remain in git history. This is a second, readable copy; database recovery remains PostgreSQL's own backups.

* **Implemented, not run on Azure or GitHub (2026-10-05)**: Migration 011 (immutable `backup_runs`, schema 11, a row only after the destination verifiably holds the backup), `server/managed/backup-export-services.mjs` (consistent snapshot, paged hash-checked bytes, limits, deterministic layout `team/…` and `personal/<name>-<id>/…`, manifest written last), `scripts/backup-managed.mjs`, `scripts/backup-nightly.mjs` (strict GitHub host keys, git without a shell or inherited configuration, signal cleanup of the key and export, commit only on change, verified push), `infra/azure/sql/30-backup-role.sql` (column-level grants only). An independent security review found no exploitable issue; its two important findings (run row recorded before the push; no cleanup on SIGTERM) and two low ones were fixed. Not done: a restore job for bulk re-import (the import CLI exists; restoring makes private drafts shared and owned by the operator), Azure point-in-time restore drills, RPO/RTO evidence, alerts.

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-80-backup-restore.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.
