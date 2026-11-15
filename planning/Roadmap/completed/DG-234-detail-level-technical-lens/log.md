# Detail level on the technical lens Update Log

## 2026-10-27

* **Follow-up**: closing the audit gaps found a DG-232 layout bug: beside an unfolded `layoutRole: support` zone, a written crosscut bar starts at the second service at Faithful (walk screenshot `detail-support-faithful`). Tracked as [DG-266](../DG-266-crosscut-bar-beside-support/item.md), which holds the release (supervisor ruling 2026-10-27); this item's milestone is met at Simplified, where both bars span the content.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-02. 2 milestone(s) ticked. (task board waived)

## 2026-10-26

* **Audit**: milestones checked against main 8e3162e3's code and tests (not this log); two of four met and ticked (detail-level unit tests, walk step 21b4); the overview label milestone stays open for export parity and the bars milestone for its browser proof; see "Open gaps (audit 2026-10-26)".

## 2026-10-25

* **Merged**: `wp/DG-234-detail` fast-forwarded to main at `714d01ce` (`16d5f0b5`..`714d01ce`). Review round 1 PASS (every new unit test `proven`, no weakening) with eight non-blocking findings; six fixed in one round the lead checked itself: the lakehouse test asserts the exact fold lists and a two-depth fixture pins deepest-first, an over-budget hint fixture, a lakehouse pass in the walk step `detailLevelWalk`, the `detail: "loud"` refusal, a unit test for the address helpers and start precedence (URL over snapshot over faithful), a focal zone itself stays open, and the sketch reads protocol before label. Each fix failed without its change. Not fixed: while the text does not compile, a level change draws the faithful compile under a Simplified switch (finding 5); the switch reuses the lens control's `data-slot`, so `tests/kind-chrome.mjs` sees two lens-control groups (finding 7). The gateway draws only 6 leaves, so its simplified budget folds nothing; the fold logic is proven on the lakehouse. The lead's gate on the rebased branch passed in 236 s. The walk step `detailLevelWalk` (21b4, gateway and lakehouse), `tests/lens-roundtrip.mjs`, the published `?detail=` link and export parity were not run.

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
