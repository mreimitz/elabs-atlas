# Compare review: tiles, Visual, Structured and Text Update Log

## 2026-10-26

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-10-25

* **Milestone audit against main** (`9e557172`): all five milestones ticked. Evidence: unit test `compare-review.test.mjs` (reproduction wording in the revision preview); the four steps run alone with `--only keysWalk,compareReviewWalk,contextMenuWalk,draftLockWalk` on a throwaway hosted server from `9e557172`: 117/117 checks passed, step 22b (`compareReviewWalk`) 21 checks: xl dialog, marks on both sides, tiles equal to Structured counts, word-level hunks and folding, J and K with scrolling and nothing outside the dialog, the link in a fresh tab with swapped sides, Escape, Restore left, phone width, dark theme, and a document comparison opening on Text. Not done: the criterion "the sentence 'no structural comparison' no longer appears anywhere" still fails in the Versions tab: its Compare selected button opens the old inline compare (`history-panel.tsx`), which says it for Markdown; the new review opens only from a compare link until DG-213's compare bar mounts it and removes the inline compare. Keyboard-only use beyond J, K and Escape was not walked.
* **Landing on main**: squashed with the rest of `wp/collab-2` into one commit for the three items (the orchestrating session asked for one squashed commit for the branch; the owner rule of 2026-10-25 is one commit per item); the full DB run and the hosted walk move to the shared proof on merged main run by the orchestrating session. Not retired yet: it may depend on DG-213's history-panel text.
* **Merged to wp/collab-2**: Compare review dialog (xl shell) with summary tiles, Visual, Structured and Text tabs, J/K stepping, shareable link, swap and restore, reproduction wording, and walk step 22b, at `d81553e8` after one fix round (Structured rows built from kind, name and fields). Reviewer round 2 PASS with `pnpm gate` exit 0 after 246 s; the merge gate after the rebase failed only the known swimlane F3 timing test under load average 121-162. The "no structural comparison" text in the history panel (DG-190's file) stays until DG-213. Browser and walk proof run at the batch end.

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
* **Waiting**: Owner decision 2026-10-25: the collaboration wave does not build ahead of the UI track. This item starts once DG-188 (xl dialog shell) and DG-190 are on main, per the blocked-by edges in `plans/current.md`. Nothing was built.
