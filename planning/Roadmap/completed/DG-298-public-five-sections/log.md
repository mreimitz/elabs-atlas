# Public's five sections: Products, Assets, Projects, Templates, Examples Update Log

## 2026-11-02

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 1 milestone(s) ticked. (task board waived)

## 2026-11-01

* **Initialization**: Created roadmap item [item.md](item.md).
* **Landed on main**: Public's sections are Products, Assets, Projects, Templates and Examples (Catalog until DG-299); the former Diagrams, Documents and Components sections are ordinary folders below Assets, kept by migration 063 (schema 63, tool contract 1.24.0, renumbered after DG-259 and DG-286 took 061, 062 and 1.20.0 to 1.22.0). Server and UI halves squashed into one commit. Reviewer verdict FIX (stale migration and contract numbers in the docs), fixed by the lead and checked by reading. No gate ran on the branch, by the owner's rule for this batch: one test pass on main after the last item lands. Focused unit tests run: one failure, the MCP tool-list order test, which fails on main too (DG-257 product tools).
