# Demo scene: Leave demo as a bare control Update Log

## 2026-11-24

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 milestone(s) ticked. (task board waived)

## 2026-11-23

* **Implemented (branch `wp/DG-448`, commit `eeb9bf26`)**: Leave demo and both Open in a new tab links (the bar's and the fallback panel's) are the gray plate without a border (`src/story-player/adapters/demo.tsx`). Deviation from the goal: the names stay on the buttons, not in a tooltip, because the scene also draws in the audience window, where the library's tooltip would open in the presenter's document, and an icon alone would be guessed wrong (Leave demo goes on to the next step; it does not close the story). The media harness (`scripts/tests/story-media-browser.mjs`) now reads each control's border, ring and fill on the poster, while the demo runs and on the refused fallback; the walk step storyScenesWalk checks the bar on the poster and while the demo runs. Fail-without-fix: with `demo.tsx` at main the harness fails ("demo poster: demo-open-tab is the gray plate without a border", `plate: false`); with only Leave demo set back to outline it fails with `border: true` for demo-leave; with the fix it passes. The eight demo baselines (poster and ready, light and dark, 1280 and 390) were rewritten; the old ones passed under the 0.5% tolerance. Checks on `ff552cae`: `pnpm gate` passed (affected checks, 375 of 1124 unit tests, 647 s); `pnpm gate --walk -- --only storyScenesWalk` green in 47 s; the media harness passed all 21 checks. Milestone ticked.

* **Initialization**: Created roadmap item [item.md](item.md).
