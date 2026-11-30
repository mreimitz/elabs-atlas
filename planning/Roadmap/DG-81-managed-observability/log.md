# DG-81 log

## 2026-11-30

* **Slice 1 built (lead-assigned)**: monitoring module (email-only alerts, PostgreSQL diagnostics and storage alert, optional budget), off until `alertEmails` is set; request ID forwarded to the render and convert services; release version in the `server-started` line; docs and runbooks. Lead decisions: log-based queries only, recipients empty by default, no wider `backup_runs` grant, no lease for daily jobs across replicas (recorded as a lead decision, owner confirmation in DG-456). Status planned to active; nothing deployed.

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-81-managed-observability.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.
