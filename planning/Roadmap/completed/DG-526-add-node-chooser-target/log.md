# Element edit: Add node chooser leaves out the open diagram and its includers Update Log

## 2026-12-02

* **Initialization**: Created roadmap item [item.md](item.md).
* **Built (lead 0c, criteria accepted by the supervisor 2026-12-02)**: the element edit host passes the open diagram's id (`managedDocumentId` of the diagram path; null for a document not on the server) to the Add node chooser as `selfId`. The chooser's recent list leaves the diagram out, and a typed word asks the reference search with `target`, so the diagram and every diagram including it are left out. The chooser searches in place (DG-524's identity search), not through the search window. Proof: `scripts/tests/element-edit-add-node-target.test.mjs` (fails with `selfId={null}`: the recent list offers the open diagram); walk `elementEditAddNodeWalk` 21/21 (includer absent, free diagram present). No API, MCP or contract change.
* **Milestone 1 reworded (lead 0c, at retirement after landing as `3099045d`)**: it said the search was handed over to the search window; the chooser searches in place through DG-524's identity search, so it now names the chooser's own reference search and the recent list, as the test proves. Old text: "a rendered test shows the handed-over reference search carries it as target, with fail-without-fix proof".
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03. 2 milestone(s) ticked. (task board waived)
