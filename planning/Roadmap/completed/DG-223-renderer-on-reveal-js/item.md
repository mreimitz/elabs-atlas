---
type: "Roadmap Item"
title: "Slide renderer: static renderer with Atlas stepping and the slide scene adapter"
description: "Playwright run: all pilot slides screenshot without console errors; keyboard navigation and overview work; presenter window opens from the deck menu."
tags: ["roadmap", "DG-223"]
timestamp: "2026-11-18T10:43:51Z"
status: "done"
depends_on: ["DG-221", "DG-222"]
effort: "M (3–4 days)"
mcp: "follow-up DG-335 (stage reads in-item; Story design stage writes with Design-area authoring)"
priority: "P1"
---

# Slide renderer: static renderer with Atlas stepping and the slide scene adapter

## Goal

Playwright run: all pilot slides screenshot without console errors; keyboard navigation and overview work; presenter window opens from the deck menu.

## Why it matters

Realises reveal.js 6 as the engine behind Atlas primitives on a fixed 16:9 canvas (P15, P30) and the live presenting features (notes, presenter view, fragments, transitions, overview, deep links) for everyone who can read the presentation (P1, P18, P37).

## Milestones

- [x] `SlideView` (tree → React) and `SlideDeck` (reveal) → the pilot renders 15 slides, hidden ones excluded, numbering per `uncounted`.
- [x] Fragments and story stepping → `steps.png`-style screenshot sequence for slide 3 matches the spike.
- [x] (moved to DG-289 by the 2026-10-31 amendment) Presentation page and deep links → opening `#p/<id>/s-layer/2` lands on step 2.
- [x] (moved to DG-291 by the 2026-10-31 amendment) Presenter window → notes highlight follows the step; timer runs; second window syncs both ways.
- [x] Fonts self-hosted; controls/progress off for renders.
- [x] Measured lint stage in the fixture runner (owner decision 2026-10-24, moved from DG-221) → `L-201`, `L-202`, `L-203` fixtures report exactly their codes with `stage: measured`; the runner's pending list is empty.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)

## Audience stage amendment (owner 2026-11-13)

The owner requested a designed surround instead of the audience window's white letterbox, a visible slide drop shadow, and working slide-to-slide transitions. The owner selected these three options explicitly:

- The reusable Story design owns the surround, with colour, gradient and image choices.
- A small responsive margin surrounds all four sides of the slide, with a soft drop shadow.
- A gentle fade is the default; the Story design can configure the transition.

The additive `stage` configuration uses existing theme colour roles and design artwork references. Existing designs need no migration. The editor writes the authored source through the normal draft, undo and save flow; published designs stay read-only. MCP can read the configuration through the Story contract. MCP stage writes follow the existing Design-area authoring commitment in DG-335; generic document writes continue to refuse Story designs. No new upload or arbitrary remote image URL capability is introduced.

Acceptance for this amendment:

- Colour, gradient and image surrounds can be edited in a Story design draft and survive save/reload; an unavailable image falls back to a defined colour.
- Audience slides keep their complete aspect ratio, a margin on every side and an unclipped shadow at desktop and phone sizes. Print and capture surfaces retain their existing framing.
- Forward/back scene changes visibly animate with the selected transition. `none` and reduced-motion preferences switch instantly. Beat-only updates do not restart scene transitions, and rapid navigation settles on the latest scene without a stale overlay.
- Blank, unavailable and reconnect states remain correct, with no presenter notes exposed to the audience.
- Focused contract, source-edit and browser evidence covers the changes. This amendment alone does not close the wider renderer or Present-mode items.

## Item draft (RS-18 PR-3)

**Effort** M (3–4 days) · **depends on** PR-1, PR-2.

**Finding.** The spike (`.review/presentations/spike/`) renders the pilot's slides on reveal.js 6.0.2 with the contract's zones and primitives; it records the engine's pitfalls (plugin paths, instance API, controls off for renders, self-hosted Inter).

**Design (binding).** Concept §6; `@revealjs/react` behind one `SlideDeck` component so the fully custom renderer stays possible; canvas 1920×1080 from the manifest; fragments from `reveal`/`only`/`{.fragment}`/story stepping; curated transitions and `auto-animate` by `{#id}`; presentation page `#p/<id>/<slide-id>[/<step>]` full-screen with Esc overview; presenter window on reveal's notes plugin data with BroadcastChannel sync, `[click]` highlighting, elapsed/pace; `Present` for everyone who can read (P37); draft vs publication banner.

**Steps → checks.** 1. `SlideView` (tree → React) and `SlideDeck` (reveal) → the pilot renders 15 slides, hidden ones excluded, numbering per `uncounted`. 2. Fragments and story stepping → `steps.png`-style screenshot sequence for slide 3 matches the spike. 3. Presentation page and deep links → opening `#p/<id>/s-layer/2` lands on step 2. 4. Presenter window → notes highlight follows the step; timer runs; second window syncs both ways. 5. Fonts self-hosted; controls/progress off for renders.

**Acceptance.** Playwright run: all pilot slides screenshot without console errors; keyboard navigation and overview work; presenter window opens from the deck menu.

**Out.** Editing, PDF, thumbnails (PR-6).

## Brief for the orchestrator (binding, owner 2026-10-24)

Every item reads the same four documents first: [concept](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-presentation-concept.md), [template contract](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-template-contract.md), [MCP contract](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-mcp-contract.md), [fidelity spike note](../../../Research/RS-18-presentation-asset-governed-slide/notes/2026-10-24-fidelity-spike.md); the fixtures are in `tests/fixtures/presentations/`. Decisions are P-numbers of [the owner interview](../../../Research/RS-18-presentation-asset-governed-slide/notes/2026-10-24-owner-interview.md).

- **The spike is evidence, not implementation.** `.review/presentations/spike/` uses the old
  colour-named tokens and hand-placed geometry. The template contract and the manifest are the
  source; copying the spike's CSS into Atlas is a mistake.
- **Nothing in code names a company or a colour** (P39, P44). Role tokens and generic kinds only;
  "the organization" and `#009845` live in the template asset, the catalog and starter content.
- **Fixtures are the definition of done** for PR-1, PR-6 and PR-7: `tests/fixtures/presentations/`
  plus the byte-exact operation fixtures PR-7 adds.
- **Gate cadence** as the owner set it: iterate with `pnpm gate`, full browser and app checks once
  at the end of each item, not per step.

Draft tags in this text: PR-1 = DG-221, PR-2 = DG-222, PR-3 = DG-223, PR-4 = DG-224, PR-5 = DG-225, PR-6 = DG-226, PR-7 = DG-227, PR-8 = DG-228, PR-9 = DG-229, PR-10 = DG-230.

## Amendment 2026-10-31 (approved by the owner on 2026-10-31, decision S23)

Proposed by the storytelling delivery plan ([delivery plan](/Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-delivery-plan.md), table "Amendments to DG-221..DG-230"). It narrows this item to the slide scene and hands the live-presenting features to the story items, so that one navigation controller (DG-289) drives slides, diagrams, demos and videos alike (owner decisions S1, S19, S20).

**Recommendation.** Keep DG-223 as the renderer of the slide scene type under the DG-289 controller: slide rendering, fragments and story stepping exposed as beats, self-hosted fonts, and the measured lint stage L-201..L-203. Move the presenter window and the presentation page with its deep links out, to DG-291 and DG-289. Let RS-26 study 10 decide whether reveal.js 6 stays as the slide renderer under the controller or the static renderer plus Atlas stepping replaces it; until that study closes, P15 stands and the `SlideDeck` design below is unchanged.

**Scope that stays.**

- `SlideView` and `SlideDeck`: the pilot renders 15 slides, hidden ones excluded, numbering per `uncounted` (milestone 1).
- Fragments from `reveal`/`only`/`{.fragment}` and story stepping, exposed to the controller as the slide scene's beats so Continue advances a fragment before it leaves the scene (milestone 2, re-read through the DG-289 adapter contract: `beats`, `focus`, `capture` and `restore`).
- Fonts self-hosted; controls and progress off for renders (milestone 5).
- The measured lint stage with L-201..L-203 fixtures (milestone 6).
- The draft-versus-publication banner (P37: editors may present drafts, readers present publications) as a property of the scene, shown by whichever window hosts it.

**Scope that moves.**

- Milestone 3, "Presentation page and deep links" (`#p/<id>/<slide-id>[/<step>]`), becomes the story deep link `#story/<id>/<scene-id>[/<beat>]` owned by DG-289; a slide-only story keeps one default route (S21), so the old form maps onto the new one scene-for-slide.
- Milestone 4, "Presenter window" (notes plugin data, BroadcastChannel sync, `[click]` highlighting, elapsed and pace), becomes DG-291's presenter view and audience window; the channel is what RS-26 study 4 decides, with BroadcastChannel as the candidate this draft named.
- Esc overview over slides becomes the story map (M key, DG-289/DG-292); reveal's own overview is turned off under the controller.

**New dependencies.** DG-223 stays dependent on DG-221 and DG-222 and gains DG-289 (the adapter contract, `src/story-player/adapter.ts`): this item implements the slide adapter over its renderer, so the contract must be typed before the adapter is written; the renderer itself (milestones 1, 2, 5, 6) can be built in parallel. RS-26 study 10 is a blocking decision for the renderer choice only; a finding that reveal.js stays changes nothing here.

**RS-26 study 10 decision (confirmed by the owner 2026-11-06).** Recommended by the study on 2026-11-01 ([note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-01-study-10-renderer-ownership.md)); it changes P15, and the owner confirmed the P15 change on 2026-11-06. The `SlideDeck` design above (reveal.js) is superseded by the amendment below.

> Slide scenes render with the shipped static renderer plus an Atlas stepper, in Present, Explore and export alike; the controller owns every key and gesture; DG-223 keeps milestones 1, 2, 5 and 6 (milestone 5 reads "fonts self-hosted", its "controls off" part becomes moot) and gains a task to rebuild the template's transitions, animations and auto-animate in CSS; DG-223 gives up the reveal.js `SlideDeck` with `@revealjs/react`, reveal's key handling and acceptance addition 4 (self-hosted reveal assets), and acceptance addition 2 holds trivially; P15 is amended as follows: own primitives on the fixed 16:9 canvas stay (P30 unchanged), reveal.js is not used as the engine.

Why, in the study's measurements (Chromium 148, pilot deck plus a probe slide): reveal.js stepped 0 of the 4 step forms the compiler accepts beyond `n-` correctly (closed ranges, `only` and lists stay always visible), the static stepper 4 of 4; reveal ignores reduced motion; with its keyboard on it drifted from the controller; it adds 42.7 kB gzip (62.0 kB with the notes plugin) and differs from the shipped export by up to 2.8% of pixels, where the static stepper differs by at most 0.18%. Keeping reveal (P15 as recorded) costs an estimated 3.5 days on top of this item; the CSS motion task about 2–2.5 days.

**Amendment, applied** (owner confirmed the P15 change on 2026-11-06):

- Milestones 1, 2, 5 and 6 stay; milestone 1 reads "`SlideView` (tree → React) over the static renderer", milestone 5 reads "Fonts self-hosted".
- Dropped: the reveal.js `SlideDeck` and `@revealjs/react`; reveal's key handling; acceptance addition 4 (reveal CSS and script self-hosted). Acceptance additions 2 and 3 hold without reveal and keep their tests.
- Added task: the template's motion list rebuilt in CSS (transitions none / fade / slide / zoom; animations appear / slide-up / grow; per-slide `auto-animate` by `{#id}`), each off under `prefers-reduced-motion: reduce` → a screenshot sequence per transition and one reduced-motion test.
- The item's title no longer names reveal.js (owner, 2026-11-06); the folder name keeps its old slug so existing links resolve.

**Acceptance additions.**

1. The slide adapter implements the DG-289 contract: on the pilot, Continue advances fragments in order and leaves the scene after the last one; Return after a detour restores the fragment index (browser test).
2. No reveal.js key binding reaches the document when a slide scene is hosted: Right, Space, Escape and the overview key are handled by the controller (browser test asserting the scene id and fragment after each key).
3. The slide adapter renders a scene with the renderer's controls and progress bar off (renderer option test here; DG-291's audience-window test reuses the fixture).
4. Dropped with reveal.js (owner, 2026-11-06): the CSP in `server/managed/http.mjs` is unchanged and the page loads no reveal.js resource (unit test on the page's resource list).

**Verification additions.** The adapter tests above join the Playwright run named in the binding brief; the walk step for slides is `storyNavigationWalk` (`webStoryWalk`, named here earlier, never existed) and reads one fragment step on the pilot's slide 3. No separate presenter-window test remains here; DG-291's `presentWalk` covers it.

**Status.** Amendment approved by the owner on 2026-10-31 (S23 in the RS-18 decision register); the brief of 2026-10-24 stays binding as amended here. The item stays planned until it is briefed.
