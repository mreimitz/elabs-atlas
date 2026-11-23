# Heading ids on publication copies Update Log

## 2026-11-23

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 2 milestone(s) ticked. (task board waived)

## 2026-11-22

* **Initialization**: Created roadmap item [item.md](item.md).

* **Started** (implementer defaults 2026-11-22, owner said to take defaults): the folder publication part is built on `wp/DG-425`. Ids are not random: `copyHeadingIds` (public-copies.mjs) names the n-th id-less heading of a level and text by sha256 of the copy id, level, text and n, so the snapshot hashed outside and under the policy lock, the reviewer's item snapshot and the copy at approval all hold the same bytes (migration 084), and a heading that keeps its level and text keeps its id when the folder is published again. This replaces the "head ids given back" idea: no extra read of the copy's text, so the statement cost per document is unchanged. A document whose head is unchanged since its last publication is not copied again, so an id-less copy made before this change gets its ids at its next changed publication.
* **Split**: single-document approvals into Public moved to DG-434. Migration 072's `check_review_publication` and `assertRewriteOnly` require the published bytes to be the submitted ones with only `ws/` references rewritten; adding ids there needs a migration that widens an approval-integrity check, which deserves its own item and review.
