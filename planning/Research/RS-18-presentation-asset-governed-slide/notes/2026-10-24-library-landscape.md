---
type: "Research Note"
title: "Open-source web presentation libraries — landscape of 2026-10-24"
description: "Which open-source slide engines are alive, embeddable in a React product and lockable to a governed template; why reveal.js 6 with Atlas's own primitives is the choice over Slidev, Marp, Spectacle and a fully custom renderer."
tags: ["research", "RS-18", "libraries"]
timestamp: "2026-10-24T15:40:00Z"
status: "final"
---

# Open-source web presentation libraries — landscape (2026-10-24)

Method: npm registry for release dates, licences and peer dependencies; bundlephobia for sizes;
project docs and source files. GitHub's API was not reachable, so activity is judged from npm
publish dates and changelogs.

## Two findings that shape the choice

1. **No mainstream library has a JSON/YAML slide schema.** reveal.js, Spectacle, WebSlides,
   impress.js and Shower take HTML or JSX; Slidev, Marp, remark, Fusuma and mdx-deck take
   Markdown with escape hatches. Only Presenton (an application) and PPTist (AGPL editor) model a
   slide as a layout id plus schema-validated content. In every library option the governance
   layer is therefore Atlas's own compiler (Markdown + directives → validated primitives → React);
   the library contributes only navigation, fragments, presenter view, overview and print CSS.
2. **Markdown-first engines are the hardest to lock down**, because their dialects deliberately
   give authors styling escape hatches: Slidev's per-slide `class`, `background`, UnoCSS classes,
   `<style>` blocks and arbitrary Vue components; Marp's `style` directive, `<style>` in Markdown
   and colour directives — Marpit parses `<style>` regardless of its `html` option.

## Candidates

| Library | Licence, activity | Shape | Governance fit | Verdict |
| --- | --- | --- | --- | --- |
| **reveal.js 6** | MIT; 6.0.0 2026-03-11, 6.0.2 2026-09-10; 0 deps, 31 kB gzip | DOM/CSS; fixed `width`/`height` slide box scaled by CSS transform; official `@revealjs/react` 0.2.2 (`Deck`, `Slide`, `Fragment`, `useReveal`); `embedded: true`, several instances per page, `keyboardCondition: 'focused'` | Authors never see reveal HTML or themes when Atlas emits `<Slide>` trees of its own primitives; themes are global CSS to namespace | **Chosen engine** (P15) |
| Slidev 53 | MIT; very active | Vue 3 + Vite + UnoCSS CLI/SPA; Markdown with front matter; theme packages with layouts | Escape hatches everywhere; no component embedding — iframe only inside Atlas; `dragPos` front matter is a good precedent for positions | Reference for positions and layouts; not embeddable |
| Marpit / marp-core 5 | MIT; marpit 3.2.3 2026-09-04, core 5.0.x on `next` | `render(md)` → `{ html, css }` strings, one string per slide, theme CSS scoped to the container, HTML allowlist with no `style` attribute, `script: false` | Cleanest headless Markdown engine, but the vocabulary is Markdown-shaped (cards, KPI tiles, columns become `_class` conventions) and free positioning fights it; PPTX only as images | Reference for the HTML allowlist; not the engine |
| Spectacle 10 | MIT; 10.2.3 2025-10-10, no release in 12 months; 395 kB gzip; styled-components + styled-system | React JSX components, theme object, `printMode` | React-native but heavy, opinionated styling stack, slowing maintenance | Not shortlisted |
| open-slide 2.3 | MIT; 2026-04 → 2026-10, Vercel OSS | Arbitrary TSX per slide on a 1920×1080 canvas; agent skills; editable PPTX in the browser | The opposite of a constrained vocabulary; bundles React 19, Vite, Tailwind, shadcn as hard deps — an app runtime | Reference for the custom-renderer pattern |
| Presenton | Apache-2.0 app (Next.js + FastAPI) | Slide = `{ layout, content, speaker_note }` validated against the layout's JSON schema (Zod with min/max and descriptions); 1280×720 canvas; templates from PPTX | Closest data model to Atlas's need, but an application with a Python backend | Reference for the LLM contract |
| PPTist | AGPL-3.0 + paid commercial licence | Vue 3 JSON editor, PPTX import/export | Licence excludes embedding | Out |
| impress.js, remark, WebSlides, Eagle.js, Fusuma (archived 2024-12), mdx-deck, Bespoke | last releases 2015–2021 | — | — | Dormant or dead |
| Shower 3.6 | MIT; 2026-07; 3.3 kB gzip | HTML sections, keyboard nav, print CSS; no notes UI | Too thin | Out |
| Swiper 14 | MIT | A carousel, not a deck | Would need everything built | Out |

## Export

- **PDF:** every alive engine prints through headless Chromium (DeckTape 3.17 for reveal, marp-cli,
  Slidev's Playwright exporter, Spectacle print mode); reveal's `?print-pdf` mode prints one
  slide per page in the browser without a server. Known pitfalls: font availability, emoji fonts,
  waiting for async content.
- **PPTX is the hard part** and is out of scope now (P2). Three routes for later: images per slide
  (trivial, not editable); re-emitting primitives with pptxgenjs 4 (editable and deterministic —
  bounded when the primitive set is fixed, which Atlas's vocabulary makes it; a 2026 practitioner
  report counts "4,000+ lines" to reach ~80 % motion coverage from free-form React); DOM scraping
  with dom-to-pptx (does not interpret flexbox/grid, fonts not embedded). Slidev's
  `pptx-editable` lists the same limits (SVG, canvas, gradients and filters become pictures).

## The no-library alternative

A custom React renderer (fixed 16:9 canvas scaled by `transform: scale()`, a `ResizeObserver`, a
slide index and keyboard/touch handlers) is what every 2025–26 agent-oriented tool built
(open-slide 1920×1080, Presenton 1280×720, react-slides 1440×810). It is a few hundred lines,
but presenter view, fragments, auto-animate, overview, deep links and print mode are exactly what
the owner wants in v1 (P18) and exactly what reveal.js 6 ships, maintained, in 31 kB. Hence the
hybrid: Atlas owns the primitives, layouts and canvas contract; reveal owns the mechanics.

## Ranked shortlist

1. **Own primitives on a fixed 16:9 canvas + reveal.js 6 via `@revealjs/react`** — chosen (P15).
   Costs to carry: namespace reveal's global CSS; the React wrapper is 0.2.x (`plugins` read once
   on mount, `config` shallow-compared, `sync()` on slide add/remove only); reveal sizes the slide
   box by config, so Atlas must own the canvas scaling contract.
2. Fully custom renderer, no library — if reveal's CSS or wrapper caveats prove costly.
3. Marpit as a headless Markdown engine — only if Markdown-native rendering were a hard
   requirement; it is not, since Atlas compiles its own directives.

# Citations

- reveal.js releases: https://github.com/hakimel/reveal.js/releases ; React wrapper: https://revealjs.com/react/ ; embedding: https://revealjs.com/initialization/
- Slidev: https://github.com/slidevjs/slidev ; https://sli.dev/guide/syntax ; https://sli.dev/guide/exporting ; https://sli.dev/guide/hosting ; https://sli.dev/features/draggable
- Marp: https://github.com/marp-team/marp-core/blob/main/CHANGELOG.md ; https://github.com/marp-team/marp-core/blob/main/docs/configuration.md ; https://raw.githubusercontent.com/marp-team/marpit/main/docs/usage.md ; https://raw.githubusercontent.com/marp-team/marpit/main/src/markdown/style/parse.js
- Spectacle: https://github.com/FormidableLabs/spectacle ; https://nearform.com/open-source/spectacle/docs
- open-slide: https://github.com/open-slide/open-slide ; https://silenceper.com/en/article/2026-05-07-open-slide-agent-slide-framework/
- Presenton: https://cdn.jsdelivr.net/gh/presenton/presenton@main/README.md ; https://docs.presenton.ai/api-guides/standard-from-json.md ; https://docs.presenton.ai/general/presentations-and-slides.md
- PPTist: https://github.com/pipipi-pikachu/PPTist ; react-slides: https://github.com/React-Slides/react-slides
- Dormant projects: https://github.com/impress/impress.js ; https://github.com/gnab/remark ; https://github.com/webslides/WebSlides ; https://github.com/hiroppy/fusuma
- PPTX routes: https://dev.to/jiade/react-to-pptx-the-unsolved-problem-thats-costing-developers-thousands-of-hours-3lhj ; https://www.webtoslides.com/blog/dom-to-pptx-and-pptxgenjs-explained
- Release dates, licences and peer dependencies from registry.npmjs.org (2026-10-24); sizes from bundlephobia.com.
