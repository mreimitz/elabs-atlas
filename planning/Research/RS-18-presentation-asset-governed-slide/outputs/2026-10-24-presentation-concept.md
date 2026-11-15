---
type: "Research Output"
title: "Presentation asset — concept"
description: "Research output of RS-18: the Presentation asset as Markdown slides compiled to the primitives of a governed brand template and rendered by reveal.js 6 on a fixed 16:9 canvas; the brand-template asset and its governance and versioning; the eight-layer enforcement stack; embeds, editor, presenting, PDF export, MCP and the seams to documents, diagrams and collaboration; the proposed item split."
tags: ["research", "RS-18", "concept"]
timestamp: "2026-10-24T16:10:00Z"
status: "draft"
---

# Presentation asset — concept

Decisions are cited as P-numbers from [the owner interview](../notes/2026-10-24-owner-interview.md)
and D-numbers from [the RS-10 interview](../../RS-10-document-asset/notes/2026-10-14-owner-interview.md).
Evidence is in [the library landscape](../notes/2026-10-24-library-landscape.md) and
[the enforcement patterns](../notes/2026-10-24-brand-enforcement-patterns.md).

## 1. What a Presentation is

A Presentation is the third non-diagram asset kind (after Document and Image), an entry in the
asset-kind registry of RS-10 §12 (`id: "presentation"`). Like a document it is Markdown that
references other Atlas assets and follows their latest publication (D7); unlike a document its
surface is a sequence of 16:9 slides (P30) drawn from the layouts and primitives of a governed
**brand template**, presented live in the browser or exported as a PDF handout (P1). PPTX export
and guest sharing come later for all assets (P2).

```
Brand template (Public, brand team) ──defines──▶ layouts, fixed chrome, tokens, icons, primitives
         ▲ references by name (+ optional pinned version)
Presentation (Markdown) ──compiles──▶ validated primitive tree ──renders──▶ reveal.js 6 deck
         │ embeds (live)                                             │
         ├─ diagrams, story steps, elements                          ├─ present (browser)
         ├─ document sections (::include), tables, charts, figures   └─ PDF (print mode)
         └─ slides/sections of other presentations
```

Diagrams stay the source of truth for architecture; documents and presentations tell it.

## 2. Source format (P3, P14)

One Markdown file; `---` on its own line separates slides; each slide may start with a YAML header.
Document directives are reused unchanged (`::diagram`, `::story`, `::element`, `::chart`,
`::image`, `::include`, `:::datatable`, `:::internal`, `:::guidance`); new ones are the layout slots and the
positioned block.

```markdown
---
kind: customer-pitch
template: org-corporate            # latest published version unless `template-version:` pins one (P26)
customer: Contoso
title: Data platform modernisation
---

--- {layout: cover}
# Data platform modernisation
## A proposal for Contoso

--- {layout: diagram-text, transition: fade}
::slot{name=figure}
::story{ref=ws/abc123 step=all mode=stepping lens=visual}
::slot{name=text}
- One platform for ingestion, governance and analytics
- Steps reveal on click
::notes
Open with the current estate, then step through the target state.

--- {layout: freeform}
:::box{x=8 y=18 w=40 h=30 primitive=stat value="38%" label="faster onboarding" icon=org-generic/rocket}
:::
:::box{x=52 y=18 w=40 h=30}
<div class="card t-accent">
  <h3>Custom content</h3>
  <p class="u-muted">Any HTML, but only template classes, tokens and catalog icons survive.</p>
</div>
:::
```

Rules: `layout` must exist in the template; a slot name must be one of the layout's regions; a
`:::box` is allowed only in regions the layout declares positionable (the `freeform` layout
declares its whole content area); `x y w h` are percentages of the content area, written by the
visual editor on drag and readable by Claude; fixed chrome (header, footer, logo, page number,
confidentiality mark) has no directive and cannot be moved or hidden (P13). `::notes` ends the
slide's speaker notes. Stable ids are generated for slides and sections as for document headings
(D13/D14) so references survive reordering.

## 3. The brand template asset (P7, P9, P10, P11, P12, P31)

A governed asset kind `presentation-template`, authored as source in Atlas by the brand team and
published through the normal proposal flow, several per tenant with one default (P10). Its
source is one YAML manifest plus HTML/CSS layout files kept as parts of the same asset:

```yaml
template: corporate            # names a deployment's brand; code never names a company (P44)
version: 1.4.0                 # semver; minor follows automatically, major needs migration (§5)
canvas: { width: 1920, height: 1080 }
tokens:                        # values for the semantic roles of the contract §2 (P39)
  surface: "#FFFFFF"
  surface-dark: "#19416C"
  accent: "#009845"
  highlight: "#10CFC9"
  # …
fonts: [Inter]
icons: { sets: [org-generic, org-product] }     # catalog icon ids only
artwork: { catalog: design }                        # the organization artwork from the catalog design section
master:
  fixed: [header, footer, logo, page-number, confidentiality]
layouts:
  cover:        { file: layouts/cover.html,        regions: [title, subtitle, customer-logo] }
  section:      { file: layouts/section.html,      regions: [title, kicker] }
  title-content:{ file: layouts/title-content.html,regions: [title, body] }
  two-column:   { regions: [title, left, right] }
  diagram-text: { regions: [title, figure, text] }
  quote:        { regions: [quote, attribution] }
  freeform:     { regions: [title, canvas], positionable: [canvas] }
  closing:      { regions: [title, contact] }
primitives: [card, stat, callout, icon, timeline, comparison, grid, badge, quote, step-list]   # 20–40
classes: "^(t-|u-|ic-)"        # the class vocabulary custom HTML may use (generated from tokens)
transitions: [none, fade, slide, zoom]
animations: [appear, slide-up, grow]
```

The three sample sales decks (127 slides) confirm the shape of this manifest: 104 slides use one
PowerPoint layout and the design lives in hand-drawn content, so the template needs about twelve
layouts and twelve to fifteen primitives; the measured fixed zones, theme colours and the
pattern-to-primitive table are in [the sample-decks note](../notes/2026-10-24-sample-decks.md).

Three things, kept apart (P31): the **brand template** (look, owned by the brand team), the
**presentation kinds** shipped with Atlas (customer pitch, solution walkthrough, internal update,
document-derived; a kind suggests a slide outline, requires front-matter fields and sets the PDF
style, as document kinds do, D28), and **starter presentations** with `{{placeholders}}` and
`:::guidance` in Public/Templates (D29), each referencing a template and a kind.

The first template replicates the official the organization PowerPoint template (P11). A `.potx` importer
extracts slide size, colours, fonts, the master's fixed shapes and each layout's placeholder
geometry into a draft manifest; the brand team finishes it by hand (P12). A visual template
designer is a later phase (P10).

## 4. Enforcement stack (P5, P25)

Custom HTML is allowed inside content regions and still cannot leave the brand:

| # | Layer | Where | Fails how |
| --- | --- | --- | --- |
| 1 | Template as contract (layouts, regions, fixed chrome, tokens, icons, primitives, canvas) | template asset | — |
| 2 | Directive schema (`layout`, slot names, `:::box` geometry and region rules, primitive props) | `presentation_validate`, editor, publish | diagnostic with rule id |
| 3 | Primitive vocabulary with typed props; icons by catalog id, never inline SVG | compiler | unknown primitive/prop → diagnostic |
| 4 | HTML sanitizer allowlist: semantic tags, `class` matching the template regex, no `style`/`<style>`/`<script>`/`id`, URL schemes restricted | compiler | every removal → diagnostic (never silent) |
| 5 | Token-only utility classes generated from the template (fixed theme, safelist of the issued vocabulary, blocklist of arbitrary values) | template build | class not issued → not in CSS, and layer 4 rejects it |
| 6 | `@layer tokens, base, content, layouts, fixed` — content can never restyle fixed chrome | renderer | — |
| 7 | Visual gate: per-slide overflow, collision with fixed elements, off-canvas boxes, measured in the browser | `presentation_render`, editor, publish warning | diagnostic with the slide and region |
| 8 | Template versioning (§5) | registry | migration report |

Layers 2–4 and 7 return the same diagnostic shape as `spec_validate` so Claude's loop is
validate → read diagnostics → fix → render PNG → inspect (P22), with the authoring skill teaching
the vocabulary first.

## 5. Freshness and template versions (P8, P26)

A presentation references its template by name; it renders with the template's latest publication
unless `template-version:` pins one. The as-approved record of a publication keeps the template
version it was approved with (D8). A template publication declares its semver: minor changes
(tokens, CSS, new layouts or primitives) are picked up automatically; a major change (a removed
layout, region or primitive prop) runs a migration that re-validates every presentation using the
template and writes the diagnostics to each owner's inbox (D24). Owners can pin to the previous
major until fixed. A **template compare** view renders one presentation under two template
versions (or two templates) side by side (P26), reusing the thumbnail strip of the compare view
(§9).

## 6. Rendering (P15)

- `@revealjs/react` `Deck` with `embedded: true`, `keyboardCondition: 'focused'`, reveal's core
  CSS namespaced under the presentation page; no reveal theme — Atlas's template CSS is the theme.
- The compiler turns the Markdown into a primitive tree: `Slide(layout) → Region → Primitive |
  SanitizedHtml | Embed | PositionedBox`; the renderer is a pure function of that tree, so the
  same tree renders in the editor preview, the presentation page, the thumbnail strip, the PNG
  render for MCP and the print mode for PDF.
- Canvas: 1920×1080 logical px per slide, scaled by reveal's transform; Atlas owns the sizing
  contract (reveal's `width`/`height` set from the template manifest).
- Fragments: `::story mode=stepping` emits one fragment per story step (callouts and targets of
  the step appear, previous steps dim); bullet lists and primitives take `.fragment` through a
  `{reveal: true}` attribute; chart build steps are a seam only (not chosen, P20).
- Transitions and animations are chosen from the template's curated lists; reveal auto-animate is
  used for element animations between consecutive slides with matching ids.
- Presenter view, overview, deep links (`#p/<id>/<slide>`) and speaker notes come from reveal
  (P18); the presenter view is an Atlas page that hosts reveal's notes plugin, not reveal's popup.

## 7. Embeds and parts (P16, P19, P20, P21, P29)

- Diagram modes in the reference wizard: static figure with lens (D16/D17); story stepping on one
  slide; story expanded to one slide per step (the compiler expands it, the source keeps one
  directive); live canvas (the interactive diagram component in a region, pan/zoom/hover).
- Document parts: `::include{ref= section=}` (live, re-levelled, provenance on hover, D18), data table, chart, figure.
  Presentation parts in presentations: a slide or a section of another presentation. One slide of
  a presentation in a document: rendered as a figure.
- All parts come from `fragments()` of each asset kind in the registry; the one reference wizard
  lists them by kind. Restricted parts render the neutral placeholder (D9); withdrawn parts the
  last publication marked withdrawn (D10); approval refuses drafts (D11).
- Copy for a customer: copy the presentation, text is the copier's, embeds stay live (D12, P21).
- Charts and data tables: the document blocks as they are (P20); live organization data is a seam.

## 8. Editing (P4, P13)

Source editor with live preview first (D30). The visual editor adds: a sorter strip (reorder,
duplicate, delete, pick layout); in-place text editing in slots (the Milkdown block editor
mounted per region); pickers for embeds, icons and primitives; drag and resize of `:::box`
elements in positionable regions with brand-ui helper lines, writing `x y w h` back to the
directive; fixed chrome is not selectable. Every edit is a source edit, so Claude and humans see
the same file. "Draft from document" generates a presentation from a document's sections once,
then the texts are independent and embeds stay live (P19).

## 9. Presenting, export, collaboration (P1, P18, P23, P24, P27)

- Present: a presentation page in full screen with reveal controls; presenter view on a second
  window; deep link per slide.
- PDF: reveal print mode in the browser, one slide per page, 16:9, fragments collapsed; internal
  slides and `:::internal` blocks dropped for customer audiences and each export recorded with
  the version of every part (D22/D31, kept as the default). No notes pages and no offline HTML
  export (P23, P24).
- Comments on a slide and on marked areas of a slide through the RS-17 context menu, anchored to
  `fragments()` parts; history and compare show changed slides as thumbnails side by side with the
  source diff (P27).

## 10. MCP and the authoring skill (P22)

Tools, mirroring the document set: `presentation_create`, `presentation_read` (source and
flattened with resolved parts), `presentation_write`, `presentation_validate` (schema, sanitizer,
brand diagnostics), `presentation_render` (one slide or all as PNG), `presentation_contract`
(the template's layouts, regions, primitives with prop schemas, tokens, icon sets, class
vocabulary, transitions), `presentation_from_document` (one-off draft). `spec_guide kind
presentation` carries the dialect; a `atlas-presentation` skill teaches the vocabulary, the
design standard and the validate → render → inspect loop.

## 11. Seams and open questions

1. **Sanitizer regex vs. primitives:** when custom HTML keeps reinventing a primitive, promote it
   into the template vocabulary; the visual gate's statistics can show which classes are used most.
2. **Story stepping fidelity:** the dimming/cropping of story steps on a slide reuses the
   document's story figure pipeline (D15); confirm it tolerates fragments.
3. **Thumbnail cost:** sorter, history and compare render many slides; use the same lazy
   off-screen rendering and cache as document figures (RS-10 §14.2).
4. **`.potx` import depth:** placeholder geometry and theme colours are reliable; artwork and
   grouped shapes are not — the brand team's hand-finish is part of the plan, not a fallback.
5. **reveal wrapper maturity:** `@revealjs/react` is 0.2.x; keep the engine behind one Atlas
   component so the fully custom renderer (shortlist 2) stays possible.

## 12. Proposed item split (to allocate after RS-16 and RS-17, P28)

| Order | Item | Depends on |
| --- | --- | --- |
| 1 | Registry entry `presentation` and `presentation-template`; source grammar, compiler to the primitive tree, validator with diagnostics (layers 2–4) | RS-10 spine |
| 2 | Brand-template asset: manifest, layouts as parts, token-generated class vocabulary (layer 5), publication and semver, `.potx` importer draft | 1 |
| 3 | Renderer on `@revealjs/react`: canvas contract, `@layer` isolation (6), fragments, transitions, presenter view, overview, deep links; presentation page | 1, 2 |
| 4 | Embeds: diagram modes incl. story stepping and expansion, document parts, presentation parts; `fragments()` for presentations | 3 |
| 5 | Editors: source + preview, sorter, slot editing, pickers, drag/resize of boxes | 3, 4 |
| 6 | PDF export with export record and internal drops; visual gate (7) | 3 |
| 7 | MCP tools, `spec_guide`, authoring skill, PNG render | 1, 3 |
| 8 | Kinds, starter presentations, template compare and pinning (8), migration on major | 2, 3 |
| 9 | Collaboration: comments on slides and areas, thumbnails in history/compare | RS-17 items, 4 |
| 10 | Pilot: recreate the handed-over "Why do I need the organization for AI-powered analysis" deck (15 slides, every major pattern once); fidelity is the acceptance test (P32) | all |

# Citations

- [Owner interview of 2026-10-24](../notes/2026-10-24-owner-interview.md) — all P-numbers.
- [Library landscape](../notes/2026-10-24-library-landscape.md) — reveal.js 6, Slidev, Marp, Spectacle, open-slide, Presenton evidence and sources.
- [Brand enforcement patterns](../notes/2026-10-24-brand-enforcement-patterns.md) — the enforcement stack and its sources.
- [Sample decks](../notes/2026-10-24-sample-decks.md) — master, theme, fixed zones, layout usage and content patterns of the three handed-over decks.
- [RS-10 document asset concept](../../RS-10-document-asset/outputs/2026-10-14-document-asset-concept.md) — asset-kind spine (§12), embeds, freshness, export record.
- [RS-10 owner interview](../../RS-10-document-asset/notes/2026-10-14-owner-interview.md) — D-numbers.
- [RS-14 document designs](../../RS-14-document-designs/topic.md) — tokens, fonts, catalog design section, print pipeline.
- [RS-17 collaboration](../../RS-17-collaboration-comments-history-reviews-views/topic.md) — comments, history and compare views the presentation joins.
