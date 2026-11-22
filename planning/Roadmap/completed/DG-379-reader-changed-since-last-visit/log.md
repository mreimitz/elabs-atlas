# Document reader: changed since your last visit Update Log

## 2026-11-22

* **Landed**: `e423251` on main, one squash commit of the server read (`wp/DG-379-server`, review PASS in round 2 after a linear-time trim, part boundaries and MCP/embed DB cases) and the Web line and dots (`wp/DG-379-ui`, review PASS in round 2 after the request was limited to the Web view of a Markdown document). REST `GET /api/v1/documents/{documentId}/changed-since-visit` (contract 1.11.0), MCP tool `document_changed_since_visit` (contract 3.10.0), DB suite `managed-changed-since-visit`, walk step `readerChangedSinceVisitWalk`. Gate 795 s exit 0; walk of the six reader steps 207 s, 377/377. The section compare is a new pure function by heading id rather than `history.compareRevisions`, which is line-based and has no heading ids. The three DG-378 carry-overs landed here. Noted, not carried: following the first-change link (like every section link) scrolls the heading into view but leaves keyboard focus on the page; a draft's answer stays until the new one arrives after a change of head revision.
* **Started**: deliverable A (server read, REST operation, MCP tool and contract bump, DB suite) on `wp/DG-379-server` from main `691f378`; deliverable B (line under the masthead, outline dots, browser step with two revisions and two readers) follows on main after DG-378. Carried into B from DG-378's review: a failed references fetch keeps the end matter's assets hold for good; an unknown folder whose listing failed keeps the neighbours hold; the browser step's second reader adds the check that previous and next skip a document that reader cannot open.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03, DC-08. 5 milestone(s) ticked. (task board waived)

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
