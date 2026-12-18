# Search highlights readable in the dark theme Update Log

## 2026-12-18

* **Moved onto `65d520e928`** (DG-539 on the DG-572 import work) without conflicts; the unit test passes there (pass 3, fail 0).
* **Walk**: `pnpm gate --walk -- --only searchModalWalk,searchCommentsWalk`, 1-minute load 10.8: 92/92 checks, both steps green. Every mark in the search window (at least eight: the rows' matched words, titles and document evidence) reads at 4.5:1 or better from computed text over computed fill, in light and in dark; so do the comment snippet, the thread's text and the matched entry in the thread preview.
* **All three milestones met.** Milestone 1 by the walk's measurements in both themes; milestone 2 by the unit test and its fail-without-fix proof (2026-12-06, repeated 2026-12-17); milestone 3 by the walk, with only the search-window mark's ink changed (the find bar, editor find highlights and sidebar and popover bold matches untouched, the latter pinned by the unit test). Ready to retire.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04. 0 milestone(s) ticked. (task board waived)

## 2026-12-17

* **Moved onto `wp/packages-2026-12` `d98dcdb7d0`** without conflicts. The unit test passes there (pass 3, fail 0). With only `src/shell/search-evidence.tsx` taken from `d98dcdb7d0` it fails (pass 1, fail 2); restored, it passes again. ESLint, Prettier and the UI audit are clean.
* **Still open**: the walk steps `searchModalWalk` and `searchCommentsWalk` have not run, so no milestone is ticked. They wait for a machine slot from the lead.

## 2026-12-06

* **Fix**: a search-window mark (`<mark data-search-mark>` in `src/shell/search-evidence.tsx`) now uses `text-highlight-foreground` instead of `text-inherit`, so its ink is the highlight token's pair in both themes. Only the `mark` ink changed; the find bar, editor find highlights and the sidebar and popover bold matches are untouched.
* **Unit test**: `scripts/tests/search-evidence-mark-ink.test.mjs` pins the mark's classes (fill `bg-highlight`, ink `text-highlight-foreground`, never `text-inherit`; a title mark adds `font-semibold`; sidebar and popover inks draw no mark).
* **Fail-without-fix proof**: with only `src/shell/search-evidence.tsx` restored to the base version (`git show HEAD:...`), the test failed (`not ok 1` and `not ok 2`, pass 1 fail 2); with the fix restored it passed (pass 3, fail 0).
* **Walk**: `searchModalWalk` (every mark in the window, light and dark) and `searchCommentsWalk` (comment snippet, thread text, matched entry; light and dark) assert a computed WCAG 2.x ratio of at least 4.5:1 between computed text colour and the fill the eye sees behind it (helper `expectReadableMarks`). Written, not yet run: the browser measurement is pending the lead's walk run.

## 2026-12-02

* **Initialization**: Created roadmap item [item.md](item.md).
