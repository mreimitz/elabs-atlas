---
type: "Research Note"
title: "Fidelity spike — pilot slides on reveal.js 6 with the org-corporate contract"
description: "What a static reveal.js 6 page built from the template contract (tokens, fixed zones, 12 primitives) proves and what it corrects: look against the organization decks, story stepping as fragments, the overflow gate, print-pdf, the cascade-layer order, reveal 6 API and plugin paths, fonts, and the open items."
tags: ["research", "RS-18", "spike", "evidence"]
timestamp: "2026-10-24T18:55:00Z"
status: "final"
---

# Fidelity spike (2026-10-24)

A throwaway page — no Atlas code — built straight from
[the template contract](../outputs/2026-10-24-template-contract.md): the tokens, the type scale,
the five fixed zones at their measured px, the `title-content`, `cover` and `quote` layouts, both
surfaces, and the primitives `card-row`, `card`, `stat`, `stat-grid`, `feature-list`,
`badge-list`, `comparison`, `quote-panel`, `callout`, `band`, `columns`. Eight slides: the pilot
deck's cover and slides 2–5, the stat board from the 74-slide deck, a light-surface variant and a
quote slide. Rendered in headless Chromium at 1920 × 1080, screenshots per slide and per story
step, overflow measured, PDF printed. The folder is in `.local/review/presentations/spike/` (open
`index.html` over http; `shoot.py` reproduces the screenshots and the PDF).

## What it proves

1. **Look.** With the measured zones and tokens the slides read as the organization slides next to the
   originals (sheet in `sheet.png`): two-line white titles with the green key phrase, aqua Light
   subtitles, teal-bordered cards, green stat tiles, the contrail, the logo. The owner's fidelity
   judgement is still the acceptance test (P32); nothing in the spike is pixel-matched.
2. **Story stepping on one slide (P16) works as reveal fragments.** Each story step is a
   `.fragment.step` group; reveal's `current-fragment` class highlights the active step and dims
   earlier ones; callouts and arrows appear per step. No custom navigation code was needed
   (`steps.png`).
3. **The overflow gate (L-201) is a ten-line DOM check** (`scrollHeight > clientHeight` on
   regions, cards, panels) and it caught two real defects in the first render: the quote panel
   plus callout on slide 5 overflowed its column by 176 px, the figure on slide 3 by 11 px.
   Measuring in the DOM before any visual inspection is cheap and precise, as the reference
   study predicted.
4. **PDF from reveal's `?print-pdf` mode** with `pdfMaxPagesPerSlide: 1` and
   `pdfSeparateFragments: false`, printed by Playwright at a 1920 × 1080 page: eight pages, one
   slide each, all fragments collapsed (every card and every story step visible), 0.5 MB with two
   full-bleed PNG backgrounds (`spike.pdf`, `pdfcheck.png`).
5. **Both surfaces from one token set.** The light variant needs only a surface class; the logo
   switches colour through a CSS mask on the same SVG.
6. **Custom HTML inside a content region** (the comparison and quote panel were written as plain
   HTML with template classes) composes with the primitives without touching anything outside
   its region.

## What it corrects in the contract

1. **Cascade layer order must start with the engine.** reveal's `reset.css` is unlayered and its
   `* { font: inherit }` beats every `@layer` declaration — the first render showed Times at
   16 px. Fix: `@layer engine, tokens, base, content, layouts, fixed;` with reveal's `reset.css`
   and `reveal.css` imported `layer(engine)`. Concept §4 layer 6 and the contract §1 are to read
   this way; the same holds for any third-party CSS the page loads.
2. **reveal.js 6 specifics** for the implementing agent: plugins live at `dist/plugin/notes.js`
   (not `plugin/notes/notes.js`); the global `Reveal` exposes only `initialize`, `configure`,
   `on`, `isReady` until `initialize()` resolves — use the instance returned by
   `Reveal.initialize()` (or `@revealjs/react`'s `deckRef`) for `slide()`, `nextFragment()`,
   `getTotalSlides()`; `controls`, `progress` and `hash` should be off for renders and PDF
   (the arrows are visible in the first screenshots).
3. **CSS `mask-image` with `file://` fails on CORS**; Atlas serves over http so this only affects
   local tooling — render through a local server, as `shoot.py` does.
4. **Inter must be self-hosted** on the presentation page, the thumbnail renderer and the PDF
   worker (the container had it installed system-wide; a server will not). Four weights: 300,
   400, 500, 600.
5. **The quote panel with callout needs a `stack` container** (`flex: 1` panel above a fixed
   callout); added as an implicit behaviour of `columns` cells: a cell lays out its children as
   a vertical stack.

## Owner review of the first render (2026-10-24)

Three defects the owner spotted in the first sheet, all now fixed in the spike and written into
the contract so they cannot recur:

1. **Artwork anchoring.** The contrail was floated; the master mirrors it (`flipH="1"`) so the
   dense end sits flush on the slide edge and runs off it, and covers/dividers are full-bleed.
   Manifest artwork now carries `anchor` and `flip` (contract §4, rule L-110).
2. **Contrast.** Dark text on green cards. Text on green/teal fills is always white; token pairs
   per surface are enforced by the renderer and checked by the linter (contract §6, rule L-109).
3. **Icons must come from the catalog.** The badge icons were hand-drawn SVG — a breach of the
   contract's own L-105. Replaced by `org-generic/lightbulb-insights`, `banking-moneybag` and
   `databases-multiple`, inlined and recoloured per surface (contract §6 "Icons").

## Open after the spike

- The hub illustration slide (three gears) and the full-bleed screenshot slide were not built;
  they depend on illustration assets (RS-15) and Image assets (D20).
- Fragment-aware thumbnails: the thumbnail strip should show the last fragment state (as the PDF
  does); reveal's `Reveal.slide(i, 0, lastFragment)` gives it.
- Title length: 64 px SemiBold holds about 55 characters per line in the 1778 px title region;
  the contract's `max: 60` for one line is right, two-line titles push the subtitle down by 68 px
  (the `two-line` modifier in the spike) — the renderer should measure rather than count.

# Citations

- Spike files in `.local/review/presentations/spike/` (outside the bundle): `index.html`, `shoot.py`, `sheet.png`, `steps.png`, `pdfcheck.png`, `spike.pdf`; reveal.js 6.0.2 from npm.
- [Template contract](../outputs/2026-10-24-template-contract.md) — tokens, zones, primitives rendered.
- [Sample-decks note](2026-10-24-sample-decks.md) — the originals compared against.
- [Library landscape](2026-10-24-library-landscape.md) — reveal.js 6 facts; [enforcement patterns](2026-10-24-brand-enforcement-patterns.md) — `@layer` isolation (layer 6) and the measure-first visual gate (layer 7).
- reveal.js PDF export options: https://revealjs.com/pdf-export/ ; cascade layers and unlayered styles: https://css.oddbird.net/layers/explainer/
