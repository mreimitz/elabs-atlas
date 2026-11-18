# Renderer on reveal.js 6, presentation page, presenter view Update Log

## 2026-11-18

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 milestone(s) ticked. (task board waived)

## 2026-11-11

* **Milestones ticked from the wp/story audit**: SlideView and the pilot's 15 slides (`scripts/tests/story-slide-view.test.mjs`), slide 3 stepping (same file and `story-slide-browser.mjs`), self-hosted fonts (`src/story-player/slide/slide-fonts.ts`), and the measured lint stage with an empty pending list (`presentation-fixtures.test.mjs`, `presentation-measured-browser.mjs`). Deep links and the presenter window moved to DG-289 and DG-291 on 2026-10-31. The verification line now names `storyNavigationWalk`; `webStoryWalk` never existed. Retirement waits for the supervisor's proof run on merged main.

## 2026-10-25

* **Handed over from DG-222 (next-wp run 2026-10-24-4)**: DG-222 is on main (`4d5c9d66`). Reuse its static slide renderer (`server/managed/presentation-render.mjs`, `presentation-stylesheet.mjs`, `presentation-icons.mjs`, `presentation-preview.mjs`; client `src/managed/template-preview-model.ts`, `template-preview.tsx`) and the contract route. Carry-overs: the page's reference check (`asksReferences` in `src/managed/image-asset-page.ts`) should read the kind registry rather than a fixed list; two regex assertions in `scripts/tests/template-preview.test.mjs` should become behavioural tests; the template resolver scans up to 2000 publications and an over-cap import is untested.

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).

* **Owner decision (next-wp run 2026-10-24-2)**: the three measured fixtures (`L-201-overflow`, `L-202-off-canvas`, `L-203-overlapping-boxes`, `stage: measured`) need the rendered DOM. DG-221's runner checks them for the static stage only (no other codes) and lists their measured expectation as pending; DG-223 owns switching the measured stage on and emptying the pending list.
