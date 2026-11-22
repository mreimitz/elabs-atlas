# Document reader: archetypes and the hub Update Log

## 2026-11-22

* **Landed 2026-11-22 (`691f378`)**: `archetypeOf` and the front matter's `reader` key (article, reference, hub; another value is a warning), directory and routes detection and drawing, the reference archetype's 17/27 body and section numbers (also in the headings' accessible names), shared table templates, include heading rules M1 and M2 in the Web view (a written `heading=false` directly under a heading reads as M1; the Pages view keeps today's levels). Documented in `docs/authoring-capabilities.md`, the document guide and `docs/managed-mcp.md`; MCP contract `3.9.0` (`3.8.0` went to DG-368 on main first), no tool or argument changes. Walk step `readerArchetypesWalk` on a hub and a reference, 1392 and 390 px, light and dark. Reviewer: part A PASS, part B PASS in rounds 2 and 3, carry-over PASS. Left open: the include word count still counts a dropped opener. Batch run log `planning/runs/2026-11-21-3.md`. Rebased batch (DG-375, DG-374, DG-377) on main `25d46e8`: `pnpm gate` exit 0, 723 s (78 files, 776 of 1027 unit tests). Browser walk on the batch before the rebase (`0ae3e93`, eight reached steps): exit 0, 502 of 502 checks, 330 s. DB suites the change reaches (11, for `document-includes.mjs` and `document-kinds.mjs`) are left to the test supervisor's proof run on merged main.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03, DC-08. 6 milestone(s) ticked. (task board waived)

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
