---
type: "Research Note"
title: "RS-26 study 10: renderer ownership, reveal.js under the controller or the static renderer with Atlas stepping"
description: "Two spikes on the pilot deck and a probe slide, one external controller each: reveal.js 6.0.2 with its controls and keyboard off, and the shipped static renderer with an Atlas stepper; fragment fidelity, keyboard ownership, reduced motion, bundle size, time to first slide and export parity measured in Chromium; the decision (static renderer, P15 amended) was confirmed by the owner on 2026-11-06."
tags: ["research", "RS-26", "spike", "evidence"]
timestamp: "2026-12-02T04:57:15Z"
status: "final"
---

# RS-26 study 10: renderer ownership

**Question** (study plan, study 10): under a navigation controller that owns Next, Previous,
Return and routes, does reveal.js 6 remain the slide renderer (P15) with the controller driving
its instance, or does the shipped static renderer plus Atlas stepping of fragments replace it?

**Compared**: (a) reveal.js as the slide adapter's engine, controls and keyboard off, driven by
the controller; (b) the shipped static renderer plus an Atlas fragment stepper and CSS
transitions; (c) reveal.js for Present only, static for Explore and export.

**Standing**: the decision below changes owner decision P15. The owner **confirmed the P15 change on
2026-11-06** (question tool, storytelling product-owner session): slide scenes use the Atlas renderer
with Atlas stepping, and the renderer item is renamed so its title no longer names reveal.js.

## Set-up

- **Machine**: Apple M4 Max, 64 GB, macOS 26.7, Node v22.22.0.
- **Browser**: Chromium 148.0.7778.96 (Python Playwright 1.60.0), viewport 1920×1080, pages
  served from `http://127.0.0.1:8790/`.
- **Dataset**: the pilot deck pilot-ai-analysis.md (in the source repository)
  (15 slides, 9 visible) compiled with the shipped compiler and the corporate contract
  (0 diagnostics); the only slide builds are on `s-value` (`c-rigid`, `c-frag` at `1-`;
  `c-calc`, `c-cost` at `2-`); visible slide 3 (`s-missing`) is the `steps.png` slide, a
  three-layer diagram embed stepped 1–3. Plus a **probe slide** `s-probe` with one card per
  step form of the compiler's grammar: `c-p1 reveal="1-"` (open), `c-p2 reveal="1-2"`
  (closed), `c-p3 only="2"` (only), `c-p4 reveal="1,3"` (list).
- **Spikes** (git-ignored, `.local/review/story/study-10/`): `build.mjs` renders the visible slides
  with the shipped `renderSlide`, `presentationStylesheet` and `slideDocument` and writes
  `export.html` (the shipped no-script export), `static.html` (b) and `reveal.html` (a), and
  the `-probe` variants. Both spikes share one external controller (`ctl.go/next/prev`, a
  capture-phase key handler). In (a) reveal.js 6.0.2 runs with controls, keyboard, touch, hash,
  help, overview and jump-to-slide off; its CSS goes into the stylesheet's `engine` layer
  (linked unlayered, it beat every Atlas layer and the parity diff rose to 36%). `measure.py`
  takes the measurements and writes `results.json` and `shots/`; `sizes.mjs` the sizes.

## Results

| Measure | (b) static renderer + Atlas stepper | (a) reveal.js, controls and keyboard off |
| --- | --- | --- |
| Pilot `s-value`, steps 0–2 | 3/3 correct | 3/3 correct |
| `steps.png` sequence on `s-missing`, steps 0–3 | hidden / current / shown states match the spike at every step | same states; 2.5% pixels differ from (b), the heading CSS below |
| Probe step forms (open, closed, only, list) | 4/4 steps correct | 0/4 steps correct: only `n-` maps to a reveal fragment; the closed, only and list forms have no reveal equivalent and stay always visible |
| Keyboard, 15 keys reveal binds by default | no engine state change | no engine state change (only the controller moved, on Alt+Right) |
| Keyboard control run, reveal's keyboard on (its default) | n/a | End jumped reveal to slide 8 and ArrowDown and `n` advanced its fragment while the controller stayed at slide 1 step 1: two sources of truth |
| Reduced motion (`prefers-reduced-motion: reduce`) | builds and slides 0.3 s become 0 s | unchanged: builds 0.2 s, slides 0.5 s; reveal 6.0.2 has no reduced-motion rule (0 occurrences in `reveal.js` and `reveal.css`) |
| Script and CSS added (gzip -9) | inline controller and stepper 1.1 kB; page CSS 3.7 kB | `reveal.js` 30.9 kB + `reveal.css` 11.4 kB + reset 0.4 kB = 42.7 kB, plus the notes plugin 19.3 kB (62.0 kB); page CSS 15.1 kB |
| Time to first slide, median of 5 cold loads | 15.6 ms | 21.2 ms |
| Export parity, each visible slide at its last step vs the shipped export | 0.0% on 8 of 9 slides; 0.18% on `s-missing` (the current-step dimming) | 0.0–2.8% (2.8% on `s-missing`, 2.5% on `s-cover`, 2.6% on `s-barc`): reveal.css sets heading weight and letter spacing where the template leaves them unset |
| Console errors | 0 | 0 |

The shipped export's first paint, same machine and runs, is 24 ms (median of 5). Parity is the
share of pixels whose largest channel difference exceeds 24.

**What (b) loses**: reveal's slide and zoom transitions, auto-animate, the overview (which
moves to the story map anyway, DG-223 amendment) and reveal's print-pdf (the export is already
static). The template's motion list (transitions none / fade / slide / zoom; animations appear
/ slide-up / grow; per-slide `auto-animate`) has to be rebuilt as CSS, auto-animate by `{#id}`.

## Cost of each option (estimates, not measured)

- **(b)**: the CSS transitions and animations of the template's motion list, about 1 day;
  auto-animate by `{#id}` (measure, then animate position and size), about 1–1.5 days. About
  2–2.5 days in all, inside DG-223.
- **(a)**: a mapper from the closed, only and list step forms onto reveal (nested fragments or
  `fragmentshown`/`fragmenthidden` handlers), about 1.5 days; a reduced-motion override for
  reveal's transitions, about 0.5 day; CSS parity work (neutralising reveal.css heading and
  letter-spacing rules in the engine layer, with screenshot checks on every pilot slide), about
  1 day; a test that keeps reveal's fragment index and the controller's beat in agreement,
  about 0.5 day. About 3.5 days in all, and two stepping models to keep in agreement afterwards.
- **(c)**: the cost of (a) plus keeping two renderings of one slide alike; the measured 0–2.8%
  difference is what Present and export would show apart.

## Decision

Confirmed by the owner on 2026-11-06 (P15 amended):

Slide scenes render with the shipped static renderer plus an Atlas stepper, in Present, Explore and export alike; the controller owns every key and gesture; DG-223 keeps milestones 1, 2, 5 and 6 (milestone 5 reads "fonts self-hosted", its "controls off" part becomes moot) and gains a task to rebuild the template's transitions, animations and auto-animate in CSS; DG-223 gives up the reveal.js `SlideDeck` with `@revealjs/react`, reveal's key handling and acceptance addition 4 (self-hosted reveal assets), and acceptance addition 2 holds trivially; P15 is amended as follows: own primitives on the fixed 16:9 canvas stay (P30 unchanged), reveal.js is not used as the engine.

**What would change it**: the owner keeping P15 (then option (a) with the 3.5-day cost above),
or a requirement for reveal-only features beyond the template's motion list.

**Not verified**: Safari and Firefox; a phone viewport; the presenter view (DG-291); the
cost figures are estimates; the DG-223 title still names reveal.js, and renaming it is the
owner's call.

# Citations

- [Study plan, study 10](../outputs/2026-10-31-study-plan.md) — question, alternatives, decision template.
- [DG-223 item](../../../Roadmap/completed/DG-223-renderer-on-reveal-js/item.md) — milestones, binding brief and the 2026-10-31 amendment.
- [DG-289 item](../../../Roadmap/completed/DG-289-story-navigation-and-scene-adapters/item.md) — the controller and the slide adapter.
- [Owner interview 2026-10-24](../../RS-18-presentation-asset-governed-slide/notes/2026-10-24-owner-interview.md) — P15 and P30.
- [Fidelity spike note](../../RS-18-presentation-asset-governed-slide/notes/2026-10-24-fidelity-spike.md) — the reveal.js 6 spike and `steps.png`.
- [presentation-render.mjs](../../../../server/managed/story-render.mjs), [presentation-stylesheet.mjs](../../../../server/managed/story-stylesheet.mjs), [presentation-html.mjs](../../../../server/managed/story-html.mjs), [presentation-compile.mjs](../../../../server/managed/story-compile.mjs) — the shipped renderer, layers, export page and compiler used by both spikes.
- Spike evidence outside the bundle: `.local/review/story/study-10/` (`build.mjs`, `measure.py`, `sizes.mjs`, `results.json`, `shots/`); reveal.js 6.0.2 copied from `.local/review/presentations/spike/`.
