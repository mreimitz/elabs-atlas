# DG-80 log

## 2026-11-24

* **Owner decisions (2026-11-24)**: (1) Proposals and publications go into the nightly git backup; grants and folder owners stay out, because the database restore carries permissions. (2) The restore tool brings chosen documents, or the whole backup, back into a running server and never overwrites: each restored document becomes a new version of its document or a new document. Rebuilding an empty server from the git backup alone is out of scope for now and stays a gap. Order of the remaining repo-side work: blocks, then proposals and publications, then the restore tool, then the restore runbook and inventory. The backup alerts stay with DG-81.

* **Document blocks in the nightly backup (closes the 2026-11-22 gap for the backup, not the operator export)**: the export now reads, inside its snapshot, every live block of a live Markdown document at its current revision and every block revision that document's current revision pins (an older revision or a since-deleted block included), checks each definition against its hash, and writes `blocks/<documentId>.json` plus a `blocks` manifest section without titles or definitions; three column grants added to `infra/azure/sql/30-backup-role.sql`. Unit tests and the backup DB suite cover it; see `docs/managed-storage.md`, "Document blocks (DG-80)". No restore reads the files yet.

* **Publications and proposals in the nightly backup (owner decision (1) of 2026-11-24, current state)**: following the backup's existing current-state rule, the export now reads, inside its snapshot, the current publication of every live document (with its dependencies, recorded title and kind, and the approval comment and time of the proposal behind it), every open proposal on a live document or folder, and every open folder publication request of a live folder without its reader list. It writes `publications/<documentId>.json`, `proposals/<proposalId>.json` and `folder-publications/<id>.json`, plus the exact published or proposed bytes only when no exported document has the same hash, and a `reviews` manifest section without titles, summaries or comments; nine column grants added to `infra/azure/sql/30-backup-role.sql` (no reader list, no decision actor, no writes). Unit tests and the backup DB suite cover it; see `docs/managed-storage.md`, "Publications and proposals (DG-80)". No restore reads the files yet.

* **Gap: full review history**: earlier publications, closed proposals (approved, rejected, withdrawn, changes requested) and decided folder publication requests are not exported. Their history exists only as the backup repository's own git history, from the first backup that includes publications and proposals; anything decided before that first backup is in the database's own backups only. A full-history export stays open.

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
