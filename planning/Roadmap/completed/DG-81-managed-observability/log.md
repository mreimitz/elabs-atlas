# DG-81 log

## 2026-12-06

* **Retirement check (lead decision 2026-12-06 under the owner's delegation of 2026-12-06)**: slices 1 to 4 are built and logged below (monitoring module, request IDs, db-telemetry line, audit reader role, retry and rate-limit bounds pinned by a test, failure injection for every log alert, operations workbook, runbook section 10); Full gate green on 2c50ae7d9 (docs/releases/0.1.0-rc.4/release-note.md, Verification limitations: the exact-tree full gate passed with no failures and stamped that tree). The steps that need the owner or a live system are already in DG-456 (G-OPS: alert recipients, deployed monitoring and its outputs, alert delivery exercise, live checks of the log queries, named owners and escalation, the replica lease decision). The recovery-test alert moves to DG-572, the follow-up item that DG-80 leaves behind.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-12-01

* **Slice 4 built (supervisor go on a22e9950)**: failure injection for every log alert (synthetic rows, each alert's own query and threshold, near misses fire nothing); an operations workbook over the five documented queries; each alert description names its runbook section; runbook section 10 as placeholders for the owner; the review of repeated writes with a test that every contract write is decided. Moved to DG-456 G-OPS: recipients, the delivery exercise, named owners and escalation, the deployed monitoring run. Nothing deployed.

* **Slice 3 built (supervisor go on 8b1d9805)**: the render and convert services log the forwarded `X-Request-Id` (same pattern, an invalid one dropped); retry and rate-limit bounds documented and pinned by a test (new exported constants `APPROVE_ATTEMPTS`, `NAMESPACE_ATTEMPTS`, `IMAGE_SOURCE_READS`, `REFRESH_RETRY_MS`, `PHOTO_RETRY_MS`, `PASSKEY_RATE_LIMIT`, `RELAUNCH_DELAYS_MS`; values unchanged); `directory-unavailable` alert, off by default like slice 1. The recovery-test alert is deferred: no production signal exists until a scheduled restore drill logs one (DG-80). Dashboards were out of scope. Nothing deployed.

## 2026-11-30

* **Slice 2 built (supervisor decisions Q1 to Q5)**: daily `db-telemetry` line on the existing scheduler, sizes and counts only; NOLOGIN `atlas_audit_reader` with `SELECT` on `audit` only, created and verified by the grants phase (no migration, no secret); `\copy` recipe in the runbooks; follow-up DG-499 for an audit export route (mcp in-item); `current-release.sh` names the serving and rollback revisions with versions and commits, no new store; audit backlog and outbox lag documented as not applicable, stream-delay metric named as a DG-339 follow-up. Granting the reader to a person is an owner step in DG-456.

* **Slice 1 built (lead-assigned)**: monitoring module (email-only alerts, PostgreSQL diagnostics and storage alert, optional budget), off until `alertEmails` is set; request ID forwarded to the render and convert services; release version in the `server-started` line; docs and runbooks. Lead decisions: log-based queries only, recipients empty by default, no wider `backup_runs` grant, no lease for daily jobs across replicas (recorded as a lead decision, owner confirmation in DG-456). Status planned to active; nothing deployed.

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-81-managed-observability.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.
