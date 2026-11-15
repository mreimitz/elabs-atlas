# Public and Personal catalog as governed catalog-entry documents Update Log

## 2026-10-26

* **Audit**: milestones checked against main 8e3162e3's code and tests (not this log); all four milestones met (hosted-catalog-routes, managed-areas, managed-mcp, catalogScopeWalk); kept active for one untested owner rule, added as a fifth milestone; see "Open gaps (audit 2026-10-26)".
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 1 milestone(s) ticked. (task board waived)

## 2026-10-15

* **Catalog scope check fixed in the walk, observation recorded (2026-10-15, from DG-136 step 9)**: The hosted walk's Step 17e check `Chris: the catalog page shows "Public" by default…` failed 2 of 2 at the commit that added it (664d8dee) and on later commits: while the preview drawer (a modal sheet) is open, the page header and its "Catalog to show" toggle are hidden from assistive technology and take no clicks. The product was left unchanged; the walk now closes the drawer before reading or switching scope and reopens the same entry, every assertion kept (commit dd5df8b4 on `wp/DG-136`). Open observation, not proven and not fixed: in three walk slices, each the first run against a fresh server, readers' `GET /api/v1/public` answered 500 while the first catalog conversion ran (the dev proxy logged "socket hang up"); neither full walk showed it. Worth checking whether the first conversion keeps the server from answering other requests.

## 2026-10-10

* **Initialization**: Created roadmap item [item.md](item.md).
