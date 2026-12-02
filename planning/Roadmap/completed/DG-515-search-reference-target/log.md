# Search: reference lookup knows its target, answers whole documents, and writes the part's line Update Log

## 2026-12-02

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08, DC-07. 4 milestone(s) ticked. (task board waived)

## 2026-12-01

* **Lead review, READY**: rebased onto 5c9d7eae (DG-503). The default MCP `tools/list` grew past its 60 KB budget with `find`'s `target`; the cap is unchanged, and `find` text the schema already states was trimmed instead (61596 to at most 61440 bytes). DB suite `managed-search-ranked` green: target (self, direct and transitive includers, unreadable equals missing, 400 on find) and whole documents. The new whole-document check counts the part-less item, because `partTypes: ["asset"]` alone also answers every other part type (base `typeList`, unchanged here; d10's card matches too); whether `asset` alone should mean whole documents only is open for DG-485. Directive test proven against the base behaviour (4 of 7 fail without the fix; the other 3 pin unchanged lines). Versions are placeholders: API 1.60.0, MCP 4.28.0, renumbered at rebase after DG-493 (1.59.0 / 4.27.0). Known gap: the legacy search (part index not built) ignores `target`.

## 2026-12-01

* **Built**: builder on `wp/DG-515`. The reference search takes `target` (route, schema and MCP `find` with `partTypes`): one recursive walk up `reference_edges` in the same statement leaves out the target and every document that includes it; an unreadable target is decided through the search's own policy path and answers nothing. `asset` answers whole documents of the pickable kinds and images. The directive comes from one server function shared by the route and MCP, byte-identical to the picker's line per part type. Contract 3 amended; API 1.60.0 and MCP 4.28.0 are placeholders the lead renumbers at landing.

## 2026-12-01

* **Dispatched**: lead 0c, base 533ed7d3 (main d0c28209 plus the allocation commit); one builder on `wp/DG-515`. File regions agreed apart from DG-514 (facet code).

## 2026-12-01

* **Initialization**: Created roadmap item [item.md](item.md).
