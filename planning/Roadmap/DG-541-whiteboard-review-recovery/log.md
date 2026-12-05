# Whiteboard review and recovery Update Log

## 2026-12-05

* **Hardening**: Moved before Document embeds: `depends_on` changes from DG-540 to DG-534. Evidence: comments, scoped links, durable recovery, compare and restore use nothing from Stories or Documents; Used in reads the part-level edge now defined in DG-533 and is proven here with seeded edges, and each consumer item adds its own edges (DG-540 carries the real-consumer browser proof). Recorded what does not exist today (durable pending edits, selective restore, part-level Used in, an unreadable count, a board anchor strategy), fixed the recovery boundary with DG-534, and added the interaction specification, MCP detail, a craft review milestone and an executable acceptance table.
* **Planning**: Added scope, dependencies, interfaces, ownership, decisions, pass/fail acceptance, visual states and gate from RS-40 and the owner's Whiteboard decisions; see the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md).

## 2026-12-04

* **Initialization**: Created roadmap item [item.md](item.md).
