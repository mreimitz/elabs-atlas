# Present mode: presenter view, audience window, interruptions, detail and return Update Log

## 2026-12-19

- Milestone 4 timing, three runs of `node scripts/tests/story-present-timing.mjs` on `aa6a70cc0`, starting 04:32, 04:36 and 04:41, after the nightly proof had finished. The test queue was empty before each run. The 1-minute load was below 3 at each start and rose to 3.8 to 8.9 during each run, mostly from the script's own Vite server starting. One other program shared the machine the whole time: a `chart-page` unit test from another session, about 100 % of one core for over nine hours. All three runs exit 1, so milestone 4 stays open.
- Runs A and B: in the first context every transport sample read 2,110.5 ms (A) and 2,004.8 ms (B), flat to 0.1 ms. That is the two pages' clocks disagreeing, not latency. The script now reads both pages' offset to the wall clock before and after each context's timed part, moves the audience's times onto the presenter's clock, writes the shift to the evidence, and fails if the two readings differ by 1 ms or more. Run C used the fix; its shifts were -0.1 to 0.3 ms. The skew did not recur in run C, so the fix has not yet been seen correcting one.
- Run C, worst against budget: audience scene change 42.4 ms (median 29.6) and beat 42.4 ms (median 29.3) against 45; audience apply 1.1 ms and transport 0.3 ms against 5; presenter step 11.6 ms (median 3.0) against 5, over budget. The slow presenter steps are the back steps: PageUp to the overview scene took 10.8 to 11.6 ms in contexts 2 to 7, and PageUp to the first beat of the value scene 10.5 to 11.1 ms in contexts 4 to 7. Forward steps took 2.4 to 3.7 ms. On 2026-11-07 the presenter step was 0.6 ms, so this is slower than it was.
- A CPU profile of the presenter at 50 µs sampling, 3 contexts around each route key, found no single hot function. Each step's time is spread over React development-mode rendering (element creation, property validation, render logging) and the brand-ui button and tooltip parts; one back step had a 2.8 ms garbage collection. The harness runs Vite's development build, so the budget is measured against development React. The cause of the back step's extra cost is not found.
- Evidence (not committed): `.local/review/story/DG-291-timing/present-timing.json` (A), `DG-291-timing-2/` (B), `DG-291-timing-3/` (C).

## 2026-12-18

- Walk on `wp/DG-291-gap2`, based on `65d520e928` (DG-539 on the DG-572 import work), `pnpm gate --walk -- --only presentWalk,presentDiagramWalk,storySessionIsolationWalk,presentInterruptionsWalk,presentFallbacksWalk`, 1-minute load 9.6: 135/136 checks, four steps green. `presentInterruptionsWalk` stopped at its setup check, which wrongly asked the manifest for the diagram scene's step count; the player counts a drawing's walkthrough steps itself, so the check now asks that the scene resolves. Test fix only, no product change. Rerun of that step alone, load 11.3: 20/20 green.
- Milestone 1 met (two windows): `presentWalk`, `presentDiagramWalk` and `storySessionIsolationWalk` green.
- Milestone 2 met (interruptions): `presentInterruptionsWalk` green. A deep link offers Back along the route to its start and then disables it; Explore and Return restore the diagram's step and its panned camera in both windows; after Find a scene, Back follows actual history.
- Milestone 3 met (failures): `presentFallbacksWalk` green. A scene revoked mid-session, a refused demo and a video that cannot play each show the authored fallback in both windows, and Continue reaches the route's end.
- Milestone 4 stays open: it needs the timing script run at a 1-minute load below 3, with its JSON kept as evidence.

## 2026-12-17

- Gap work moved onto `wp/packages-2026-12` `d98dcdb7d0` without conflicts. Its unit tests pass there: `story-media-adapter` 34, `story-present-channel` 13 and `story-audience-pointer` 2. Typecheck, ESLint and the UI audit are clean.
- Milestone 4 reworded to the owner decision of 2026-11-06 and scope 7. A phone shows the presenter view for use on that device and is not a remote for another device, so the phone state recorded is the phone-width presenter view. The decision closes the conflict noted on 2026-12-06; no product change follows from it.
- Decision (lead, 2026-12-17): DG-291 adds no "Up to the section" or "Start the main route" control to the presenter. Its milestones do not ask for one, and a new control would fall under the ui-controls rule. No follow-up item is created now. This closes the open design question of 2026-12-06.

## 2026-12-06

- Gap review of the four open milestones on `dd4f1bb8d`. No milestone ticked: each needs a walk run as its evidence, and none was run in this session.
- Milestone 1 (two windows): already built and covered by the walk steps `presentWalk`, `presentDiagramWalk` and `storySessionIsolationWalk`, and by the two-page harness (`scripts/tests/story-present-browser.mjs`, criterion 1). Needs a passing walk run recorded.
- Milestone 3, product gap found and fixed: the presenter's Start demo never reached the audience window, which stayed on the demo's poster (acceptance 7 asks for the fallback on both windows). The demo scene now reports whether it was started through the live view the canvases already use (`SceneLiveView.started`). The channel's `view` message carries it as one optional boolean, never the address. The audience starts its own copy, which asks the link check itself. The audience's duplicate filter (`sameView`) now compares it too. Unit tests: `story-media-adapter`, `story-present-channel` and `story-audience-pointer` (one new test each). Each was shown to fail with only the product change reverted and to pass with it restored.
- New walk steps, written but not yet run: `presentInterruptionsWalk` (milestone 2) and `presentFallbacksWalk` (milestone 3).
  - `presentInterruptionsWalk`: a deep link into the middle of the route, Back along the route to its start, then disabled; Explore and Return restore the diagram's step and its panned camera in both windows; Find a scene, then Back over actual history.
  - `presentFallbacksWalk`: Chris presents. The admin unshares the folder mid-session, so the scene shows the placeholder in both windows and the presenter's notice. A refused demo started by the presenter shows its fallback in both windows. An http video shows its fallback in both windows. The story continues to the end.
- Milestone 4: the timing script `scripts/tests/story-present-timing.mjs` measures study 8's budgets on the two-page harness at 46 scenes (`many=1`), which is the representative size but uses stand-in adapters. Its last run (2026-11-07, above) was within budget under load marked not indicative, and its evidence was not committed. To close the milestone, a run on a quiet machine needs its JSON kept as evidence.
  - Keyboard, light and dark, reduced motion, and phone screenshots are taken in `presentWalk`.
  - "Phone as presenter remote" conflicts with scope 7, which now limits a phone to a presenter view on that one device. The milestone wording needs a decision before it can be ticked.
- Open design question, not acted on: since DG-412 the presenter has no "Up to the section" or "Start the main route" control. A deep link offers them only in the player's control strip. Adding them to the presenter would be a new control under the ui-controls rule, which needs an owner decision.

## 2026-11-07

- Criterion 12, timing rerun on quiet load: `node scripts/tests/story-present-timing.mjs` on wp/story `0d0be2231`, exit 0, 1-minute load 7.4 to 9.3 (not indicative). Worst against budget: audience scene change 31.4 ms (median 26.6) and beat 30.7 ms (median 28.3) against 45; presenter step 0.6 ms, audience apply 0.8 ms and transport 1.0 ms against 5 each. Evidence: `.review/story/DG-291-timing/present-timing.json` (not committed).

## 2026-10-31

* **Initialization**: Created roadmap item [item.md](item.md).
