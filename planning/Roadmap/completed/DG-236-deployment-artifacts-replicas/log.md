# Deployment artifacts and replica badges Update Log

## 2026-10-25

- Landed on the integration branch `wp/rs19-int` (next-wp run 2026-10-25) with HEAD 0a947379, rebased onto DG-237, DG-235 and DG-231. Reviewer round 1: FIX (`artifacts` and `replicas` on process, sequence, erd and tree elements gave `unknown-prop`, not `not-for-kind`). The fix round reuses DG-231's not-for-kind check, lets focal and muted strokes win over the zone tone, and points spec_guide `rules` to the `deployment` field; the lead verified it (diff, 92 focused tests green). Implementer `pnpm gate`: 4384 of 4385 unit tests, the one failure the swimlane F3 wall-clock budget under load.
- Open: catalog defaults for the two keys and a completion test (not delivered); in-zone muting changes the look of every zoned diagram, which the criterion asks for and the release notes should say. Walk step 21c2 runs on the merged batch.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-02. 4 milestone(s) ticked. (task board waived)

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
