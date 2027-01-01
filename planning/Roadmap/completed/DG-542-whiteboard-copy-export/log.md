# Whiteboard copy and scoped export Update Log

## 2027-01-01

* **Later fix, timed-out renders**: a whiteboard render or export over MCP answered `timed-out` now stops its drawing, writes no export record and keeps no file. A record write already begun still finishes, without a link. The browser export and the story, chart and diagram renders are unchanged.

## 2026-12-19

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-10. 0 milestone(s) ticked. (task board waived)

## 2026-12-05

* **Hardening**: Grounded export in the code: every export today is made in the browser and the diagram exporter is bound to the flow canvas, so a board export is a server render job with an expiring link for both the browser and AI clients. Named the remapping module that copy, paste, restore and merge share. Wrote the exports exception so the contract test can enforce it (pinned date, unchanged operation list, and a new assertion over every operation with the export authorization action, with a planted regression). Added the interaction specification, a craft review milestone and an executable acceptance table. `depends_on` unchanged.
* **Planning**: Added scope, dependencies, interfaces, ownership, decisions, pass/fail acceptance, visual states and gate from RS-40 and the owner's Whiteboard decisions; see the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md).

## 2026-12-04

* **Initialization**: Created roadmap item [item.md](item.md).
