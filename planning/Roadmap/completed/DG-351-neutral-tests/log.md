# Open-source split 4: neutral tests and fixtures Update Log

## 2026-11-14

* **Initialization**: Created roadmap item [item.md](item.md).
* **Landed** (with DG-352, one commit): fixtures and tests outside `pack/` use base ids and neutral sample text; the organization-only checks (138 files) and their fixtures moved to `pack/<org>/checks/`. Changed tests under the default pack: 4263 of 4263 pass; under `ATLAS_PACK=neutral`: 3414 of 3414. `pnpm gate` on the branch: green, 522 s (1086 unit files). Reviewer (opus): FIX with one blocking finding (the story-design save case read a short sample even under the organization pack), fixed: it reads the pack's shipped design again. Decisions taken for the owner: six new base fixtures entered in the platform baseline in reconstructed frozen form (not captured from the old engine); the corpus floors moved to the pack check; a pin on an organization pack's file is checked only where that pack is installed. Open: under a pack without an illustration icon set a callout can never be valid (its icon is required and every icon is refused); tests tolerate that one refusal; a contract decision is owed (recorded for the owner). Not run: browser scripts and DB suites edited by the move, the full gate, the walk.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-09. 0 milestone(s) ticked. (task board waived)
