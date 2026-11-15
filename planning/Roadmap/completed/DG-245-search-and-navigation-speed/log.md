# Search and navigation stay fast at any size Update Log

## 2026-10-26

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 2 milestone(s) ticked. (task board waived)

## 2026-10-25

* **Initialization**: Created roadmap item [item.md](item.md).

* **Milestones 1-3 merged**: production baseline over 14 days (typical / slow tail): full-text search 7.3 s / 7.9 s, folder tree 1.6 s / 2.7 s, library 0.24 s / 2.2 s (max 14.9 s), MCP workspace_tree 11 s / 14.8 s, reference_search 0.9 s / 12 s, catalog_search 0.4 s / 1.0 s. The hosted catalog now merges once per exact catalog version and overlay (cache hit 0.04 ms against about 80-240 ms per merge before). Library and search pages read their rows in batches. Listings decide the caller's role in every folder once (same policy functions) and read only candidates those roles can show; every returned item still passes its full check. Query counts: folder page 280-677 to 45-46 and constant in folder size and hidden documents; folder tree 149-1,231 to 13; search 1,358-1,526 to 71-73; workspace walk 66,681 to 105. An equivalence test matched the old listings for nine actors (1,179 items, 580 pages). The catalog test's Personal-folder reader assertions now follow the 2026-10-24 rule that such readers read every revision.
* **Open**: milestone 4 (search index) is on branch wp/dg-245-search-index, unfinished and not merged; search itself still scans documents, now batched. Milestones 5 (full DB run and hosted walk on main) and 6 (Azure add-on, release, production comparison) remain.
