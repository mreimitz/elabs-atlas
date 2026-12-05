# Whiteboard canvas editing: objects, selection, undo and saves Update Log

## 2026-12-05

* **Hardening**: Split: precision, line styles, Add connected item and Tidy selection moved to the new DG-545 so that ink, media, placement and layouts can start once the object and save core lands; `depends_on` unchanged (DG-532, DG-533). Fixed the recovery boundary with DG-541 in a table, recorded that the browser save sends no retry key today (a lost acknowledgement would look like a conflict) and made adding it a milestone. Added the interaction specification, keyboard map, exact wording, MCP operations and an executable acceptance table.
* **Planning**: Added scope, dependencies, interfaces, ownership, decisions, pass/fail acceptance, visual states and gate from RS-40 and the owner's Whiteboard decisions; see the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md).

## 2026-12-04

* **Initialization**: Created roadmap item [item.md](item.md).
