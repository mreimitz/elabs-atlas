# Builds: build mode, beat scrubber, exit effects and timing Update Log

## 2026-11-23

* **Drag to reorder seen in the app**: the one part of the Build mode milestone no browser check had seen (run log 2026-11-21). Walk step `buildModeWalk` now drags the second row's grip onto the first (Playwright `dragTo`, a real HTML5 drag): the saved source reads `reveal=1-` on `b-engine` and `reveal=2-` on `b-sources`, the badge and the list follow. `pnpm gate --walk -- --only buildModeWalk` green, 12/12 checks, 54 s; screenshot `03-build-mode-dragged.png`. No product change was needed. The rest of the milestone was seen on 2026-11-21 (click to add, badges, scrubber in the walk; with previous, behaviour, effect and Clear builds in the hand check and `story-build-mode-browser.mjs`). Every milestone is now met; the item is ready to retire after landing.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 milestone(s) ticked. (task board waived)

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
