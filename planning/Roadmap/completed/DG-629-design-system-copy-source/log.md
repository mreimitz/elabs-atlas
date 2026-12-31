# Design system copy source Update Log

## 2026-12-31

* **Milestone met**: the MCP read of a copy answers its source publication (database suite managed-mcp-design-area, 19 of 19, batch 11, on main as 6cef686e6, 2026-12-31).
* **Test added**: the MCP draft read's `copiedFromPublicationId` is asserted against the source publication (`scripts/integration/managed-mcp-design-area.test.mjs`, written and not yet run). The HTTP read was asserted already.
* **Retirement check** on ccf6e810b (c72aece40): the milestone stays open. The code answers the recorded source on the draft reply and every read, and the HTTP reads are tested (database test "DG-629: a copy as a new design records its source" in `managed-design-starts.test.mjs`); no test asserts that the MCP `read` of the copy returns `copiedFromPublicationId`. Missing: that assertion in `scripts/integration/managed-mcp-design-area.test.mjs` where the copy is read, and its database run.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05, DC-07. 0 moved or dropped step(s) ticked. (task board waived)

## 2026-12-20

* **Initialization**: Created roadmap item [item.md](item.md).
