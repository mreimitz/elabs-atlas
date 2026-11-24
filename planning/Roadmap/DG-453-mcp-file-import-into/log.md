# MCP file import into a Personal draft Update Log

## 2026-11-24

* **Design agreed by the owner (first milestone)**: about 09:55Z, asked by the supervisor. `file_import` (bytes or an https address, the four file types, DG-313's address policy) starts a job and answers its `jobId` within the MCP call budget; `file_import_status` answers running, done (document id and report) or failed (a code); jobs live in a database table, so a server restart answers failed `interrupted`. The owner moved the build into DG-388 (its fifth milestone), so the tool lands there; this item's other milestones are met by that delivery.

* **Initialization**: Created roadmap item [item.md](item.md).
