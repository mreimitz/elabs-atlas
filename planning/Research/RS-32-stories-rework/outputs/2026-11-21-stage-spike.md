---
type: "Research Output"
title: "Spike: one stage across a scene change, pairing and a text-safe morph"
description: "A framework-free reference of the stage, the four pairing rules and the morph, measured in Chromium with 15 checks that fail when the code is broken on purpose. It was not run inside Atlas: the local app stopped answering before the port could be tried."
tags: ["research", "output", "RS-32", "spike"]
timestamp: "2026-11-21T11:30:00Z"
status: "review"
---

# Spike: one stage, pairing and morph

Date: 2026-11-21. Code: `scripts/spikes/rs32/morph/` (`morph.js`, `index.html`, `measure.mjs`).
Run: `node scripts/spikes/rs32/morph/measure.mjs`.

## What ran, and where

The spike is a plain page with no Atlas import: one stage element, scenes as containers, and
`morph.js` (`pairElements`, `createStage`). `measure.mjs` serves the folder, opens it in
Chromium, pauses every animation at its midpoint and reads the stage. It was run on 2026-11-21
in the planning session's own Linux container with Chrome and Playwright 1.63, **not** on the
owner's machine and **not** inside Atlas. The local app on port 6181 stopped answering during
the session, so the port into the player could not be tried.

Result: 15 of 15 checks pass.

| Check | Result |
|---|---|
| Pairing a to b: two boxes by id, title by role, paragraph by text; the new box enters | pass |
| Pairing b to c: only the title pairs | pass |
| Auto: a leave layer and an enter layer share the stage | pass |
| Auto: the stage names transition and direction | pass |
| Auto: the paired box is between its old and new place at the midpoint | pass |
| Auto: text is not stretched (the transform has no scale) | pass |
| Auto: fill and type size interpolate | pass |
| Auto: the unpaired box fades in | pass |
| After: one layer, nothing left behind | pass |
| Back: the same pair moves the other way | pass |
| Explore: the entering layer grows, the leaving layer grows past it | pass |
| Return: the reverse | pass |
| Two quick steps: never more than one leave layer; the last scene stands alone | pass |
| Reduced motion: the change is instant | pass |
| No page errors | pass |

The checks were proven to bite: with the morph changed to scale the element, the "not
stretched" check fails; with the "finish the running transition first" line removed, the
quick-steps and reduced-motion checks fail; with the role rule removed, both pairing checks
fail.

## What it shows

- One stage with a leave and an enter layer handles every transition of the motion contract,
  both directions, with about 250 lines and no dependency.
- Size can animate as width and height instead of scale, so text reflows and is never
  stretched, and colour, fill and type size interpolate in the same animation.
- "Finish the running one first" is enough to keep quick navigation correct.

## What it does not show

- It does not use Atlas's renderer. Slides render into a shadow root there; pairing must read
  inside each scene's shadow root (element references and `getBoundingClientRect` work across
  shadow roots, so the approach holds, but it is untested here).
- It does not show a slide followed by a diagram scene in the real player.
- It was not seen by a person on the owner's machine.

## What the shipped code already proves and lacks

- `scripts/tests/story-slide-browser.mjs` (not run in this session) proves that the existing
  engine plays fade, slide, zoom and auto-animate when one `SlideStage` holds the whole deck.
- In the running app the player gives each slide its own stage, so none of that plays: measured
  on 2026-11-21 as one 160 ms opacity animation and no leave layer.

## Next

The first milestone of WP4 ports `morph.js` into the adapter harness
(`tests/story-player/slide-harness/adapter.html`) with two real slide scenes and repeats these
15 checks there, then once in the running app.

# Citations

- Spike code and its run: `scripts/spikes/rs32/morph/`, 2026-11-21.
- Shipped code: `src/story-player/chrome/scene-transition.ts`,
  `src/story-player/slide/slide-view.tsx`, `scripts/tests/story-slide-browser.mjs`.
- [Motion contract](2026-11-21-contract-motion.md);
  [identity contract](2026-11-21-contract-element-identity.md).
