# MCP file import into a Personal draft Update Log

## 2026-11-24

* **Met by DG-388's fifth milestone (second and third milestones, ticked)**: `file_import` and `file_import_status` (contract 4.7.0) import by bytes or by https address into the same private draft as the app's import, documented in `docs/managed-mcp.md`; the planned coverage entry `file-import` is replaced by the tools, and `readImportSource` is excluded as `import-source-bytes` (owner decision 2026-11-24). Evidence is in DG-388's log. Every milestone is met; retiring the item is the supervisor's step after the proof on main.

* **Design agreed by the owner (first milestone)**: about 09:55Z, asked by the supervisor. `file_import` (bytes or an https address, the four file types, DG-313's address policy) starts a job and answers its `jobId` within the MCP call budget; `file_import_status` answers running, done (document id and report) or failed (a code); jobs live in a database table, so a server restart answers failed `interrupted`. The owner moved the build into DG-388 (its fifth milestone), so the tool lands there; this item's other milestones are met by that delivery.

* **Initialization**: Created roadmap item [item.md](item.md).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-07. 0 milestone(s) ticked. (task board waived)
