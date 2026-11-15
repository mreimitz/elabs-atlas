# Copy table and label fixes Update Log

## 2026-10-26

* **Walk proof**: `copyTableWalk` passed in the full walk on main `f13df40f` (gate log `2026-10-26T01-43-59-968Z-walk.log`): theme menu System, Light, Dark and no Bright; Move to Trash? with a Move to Trash button and no Delete; Cancel moves nothing; the owner's title menu says Publish… and Move to Trash…; Properties… only with a template field. Milestone 6 ticked.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04. 0 milestone(s) ticked. (task board waived)

## 2026-10-25

* **Delivered (milestones 1–5)**: Merged into `wp/ui-track-2` (branch `wp/DG-199`, 0d1507e0 plus lead docs commit 73293da1). New copy table `src/shell/copy.ts` with a Node test (`scripts/tests/copy-table.test.mjs`) that the listed surfaces import their labels from it; the light theme reads Light everywhere; restorable deletions say Move to Trash; publishing verbs are Propose changes…, Publish…, Publish to Public…, Publish component… and Published versions; Properties shows only when the saved document has template fields. Contracts updated in `PRODUCT.md`, `docs/dialect-v1.md`, `docs/managed-server.md` and `docs/testing.md`. Reviewer PASS; lead gate green apart from the known swimlane F3 timing test.
* **Open**: milestone 6 (hosted browser proof): the new `copyTableWalk` step runs in the batch's single walk on the merged result.
* **Non-blocking notes**: Properties is gated on the saved head, not the live editor text; two existing tests were only renamed; an owner's Publish… still opens the proposal form until DG-197 lands; copies always say Propose changes….

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
