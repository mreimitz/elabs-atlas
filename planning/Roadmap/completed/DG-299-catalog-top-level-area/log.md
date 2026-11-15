# Catalog as its own top-level area Update Log

## 2026-11-02

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-07. 2 milestone(s) ticked. (task board waived)

## 2026-11-01

* **Initialization**: Created roadmap item [item.md](item.md).
* **Note**: Image upload stays administrator-only; Catalog folder owners edit page text and pick existing icons.
* **Landed on main**: the Catalog is its own top-level area beside Public: migration 064 (schema 64, tool contract 1.25.0, renumbered after DG-298 took 063 and 1.23.0) turns the former Public section Catalog into the Catalog root with the same folder id, owners, grants and contents; `GET /api/v1/catalog-area` and MCP `catalog_area_get` read it; owners of a Catalog folder edit and approve entries held there, and each catalog file says whether the reader may edit it; the Move dialog keeps a Catalog item inside the Catalog; image upload stays with administrators. Server, UI and fix rounds squashed into one commit. Reviewer round 1 FIX (untested curator rights, image upload too wide, per-entry edit rights, Move dialog), round 2 PASS. No gate ran on the branch, by the owner's rule for this batch. Focused unit tests: 178 of 179 pass; the one failure is the MCP tool-list order test, which fails on main too. Not run: the DB suites (including the new catalog-area migration suite) and the walk.
* **Open, non-blocking (round 2)**: a diagram or component moved into the Catalog cannot leave it through Move to… (drag still works); the per-file `editable` read loads facts once per file for a non-administrator curator (N+1); no test covers the Mine-view `editable` branch or the fail-closed load; drag and drop targets carry no document kind.
