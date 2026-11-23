# Release add leaves no releases document on a stale project save Update Log

## 2026-11-23

* **Initialization**: Created roadmap item [item.md](item.md).
* **Started**: next-wp run 2026-11-23 (5) from main `9e7cf15f`: A one-transaction release add (opus), C MCP product-edit 422 test and catalog seed merge-output bound check (opus), B the shared approval error mapper (lead).
* **Built**: all three milestones on `wp/DG-445`, reviewed by opus wp-reviewers (one fix round each, lead-verified small fixes).
  * A (`c750f524`, `7fe8be09`): `addProjectRelease` prepares the releases document's create, then in one store transaction executes it, prepares the project link save inside that transaction (content-services `prepareSave` takes an internal `options.tx`) and executes it. A stale If-Match answers 412 as before and the create rolls back: no releases document, not even in the trash. Unit test proven fail-without-fix (10 pass / 1 fail reverted); new `managed-projects` DB case. `docs/managed-mcp.md` cost row: up to two write transactions.
  * B (`7559de13`): `approvalError` lives once in `routes/domain.mjs`; the proposal and folder-publication routes import it.
  * C (`d06d2a19`, `a751aa79`, `ab5e9fd3`): the four product editing MCP tools map refusals with `productEditError`, so a product past a YAML bound answers the routes' 422 naming the bound (and diagnostics carry their JSON Pointer paths, as the PUT routes do); each catalog seed correction holds its output to the catalog bounds before any write and skips with `reason: "output"` (stored-file skips now carry `reason: "stored"`). Both tests proven fail-without-fix.
  * Not done here: the repeated `yamlWriteProblem` passes per MCP save named in the why-text (a performance cleanup, no milestone); the release-entry and Illustration Primitives corrections still stamp their receipt silently when their output would be past a bound (documented in `docs/managed-catalog.md`).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)
