# Search modal: Open and Open tab, landing on the first finding Update Log

## 2026-12-02

* **Follow-up allocated**: the story gaps of 2026-12-01 are now [DG-520](../../DG-520-search-marks-on-story/item.md): search marks never appear on a story (the scene text is hidden from marks, and the story player drops `&find=` from the address), and the story board's hover tooltip closes on the same Escape that clears the marks. With that recorded, DG-484 waits only on the owner's answer on the "Open tab" button style (outline against gray plate); it retires with `/complete-roadmap --no-task-board` once that answer is in and applied.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04. 0 milestone(s) ticked. (task board waived)

## 2026-12-01

* **Delivered (rounds 1 and 2)**: Open lands on the first finding with marks and the find bar, with the source unchanged. Open tab keeps the question, the selection and the scroll, with the tab mark and the status. Links carry `find=`. Escape on a story goes overlay, map, marks, leave (`src/story-player/explore/story-escape.ts`). The round-2 re-review passed on 2b76ba0f.
* **Gaps for a follow-up item (not yet allocated)**: a story shows no marks in a real browser (the scene's text is in a shadow root, and `history.replaceState` drops `&find=`), so the story Escape order is proven by unit tests only. The story board's hover tooltip closes on the same Escape that clears the marks (owner pass-through ruling 2026-10-25 for hover cards).
* **Open owner decision**: the preview's "Open tab" button is an outline button per step 3 and the build spec, against the ui-controls rule "No outline buttons" (owner 2026-11-22).
* **Walk fix**: `searchOpenTabWalk` uses a fresh session per theme (the light pass's tabs overflowed the strip in the dark pass).
* **Wind-down status (lead, 2026-12-01)**: round-2 re-review PASS on 2b76ba0f (five targeted reverts proven). Walk on the round-2 commit rebased onto 5c9d7eae: steps 24c and 24e green light and dark; 24d green 25/25 after its walk fix (68581650). Stacked on DG-483 as the supervisor stacked it (a27b7001 on main 7825cd91); the conflicts with DG-483 in the walk, `model.ts` and `result-row.tsx` were add-only, both sides kept. On the combined tree: `tsc` clean; `node --test` with the CSS loader on the 48 unit files reaching both items' changes, 505 of 505; Prettier and ESLint on the changed files clean; `pnpm words:check` and okf validate clean; `pnpm gate --walk -- --only searchTimelineWalk,searchTagsWalk,searchOpenFindingWalk,searchOpenTabWalk,searchFindLinkWalk` green, 82 of 82 checks, light and dark (2026-12-01 22:07). Milestones are met for documents and diagrams; stories land on the slide without marks (gap above). The item stays active until the supervisor's proof run is green on the landed SHA; then allocate the story-marks follow-up with `okf` and retire with `/complete-roadmap --no-task-board`.

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).
