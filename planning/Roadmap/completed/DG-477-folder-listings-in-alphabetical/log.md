# Folder listings in alphabetical order Update Log

## 2026-12-01

* **Walk green**: `pnpm gate --walk -- --only referencePickerWalk` on 5e07178c, green in 58 s (supervisor-approved single step; no failure of the step since 00d7f9ab). Milestone 2 met; retired.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).
* **Milestones 1 and 3 landed** (cdf72629): the hosted listing pages on (title, id) A to Z, numbers by value and case ignored (migration 108); MCP returns the same order (API 1.28.0, MCP 4.16.0). The DB test `scripts/integration/managed-folder-title-order.test.mjs` pages a folder of more than 50 documents with no duplicates or gaps.
* **Milestone 2 built** (wp/DG-477): Home's folder list sorted by plain text ("Order 10" before "order 2"); it now uses the shared natural order (`src/spec/natural-order.ts`), as the side bar tree, the picker and the Explorer already did. Unit test in `scripts/tests/home-browser.test.mjs`, shown to fail without the fix. `referencePickerWalk` adds a folder of 52 diagrams: the tree lists the first 50 A to Z and "Load more diagrams" adds the last two after them, none twice. Retire after tonight's whole walk is green.
