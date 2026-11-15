---
type: "Research Output"
title: "Presentation template contract — manifest, slot schemas, primitives, dialect, linter rules"
description: "Research output of RS-18: the implementable contract for the Presentation asset — the org-corporate brand-template manifest extracted from the official the organization master, the slot schema per layout, the primitive catalogue with typed props and budgets, the Markdown slide dialect with its edge cases, the linter rule set with ids, a worked example from the pilot deck, and the acceptance checklist for the implementing agent."
tags: ["research", "RS-18", "contract", "template", "dialect"]
timestamp: "2026-11-06T14:46:35Z"
status: "draft"
---

# Presentation template contract

This document is the root contract of the Presentation asset. The dialect, the linter, the
renderer, the editor's slot model, the MCP contract tool and the later PPTX emitter all derive
from it (reference study, [concept §11a](2026-10-24-presentation-concept.md)). Numbers come from
the master embedded in the three handed-over decks ([sample-decks note](../notes/2026-10-24-sample-decks.md)),
measured with python-pptx and converted to the 1920 × 1080 canvas (1 pt = 2 px at this size).
Decisions are cited as P-numbers from [the owner interview](../notes/2026-10-24-owner-interview.md).

Status: draft until the brand team confirms the token values; everything marked **confirm** is a judgement call, everything else is measured.

## 1. Canvas, units and coordinate rules

- Canvas: 1920 × 1080 logical px, 16:9 (P30). The renderer scales it; nothing in a presentation
  may reference viewport units (Marpit's rule for immutable rendering).
- Geometry in the source is written in **per cent of the content region** of the chosen layout
  (`x y w h`, two decimals max), so a positioned box survives a layout whose content region
  moves. The manifest stores layout geometry in canvas px. The renderer resolves % → px.
- Safe margins: 71 px left/right (3.69 %), 76 px top (7.0 %), 62 px bottom above the footer zone.
- Z-order: fixed chrome (layer `fixed`) is always above content; within content, source order,
  overridable with `z=` on a box.
- Cascade: `@layer engine, tokens, base, content, layouts, fixed;` — reveal's `reset.css` and
  `reveal.css` (and any third-party CSS) are imported into `engine`, the lowest layer; unlayered
  CSS would otherwise beat every layered rule (fidelity spike, correction 1).

## 2. Tokens

Token names are **semantic roles** (P39): Atlas ships the roles, the brand template ships the
values. Nothing in code, in a layout, a primitive, the kinds, the skill or the MCP contract may
name a colour or a company (P44); "the organization" appears only in the template asset, the catalog and the
starter content. The first template, `corporate` in the organization deployment, fills the roles from the
PowerPoint theme "the organization Color Palette". The dark layouts of that theme use a colour-map override
(`bg1→dk1, tx1→lt1, bg2→dk2, tx2→lt2`), which Atlas models as two **surfaces** on one token set.

| Role token | Meaning | The organization value | PowerPoint |
| --- | --- | --- | --- |
| `--pr-surface` | light surface | `#FFFFFF` | lt1 |
| `--pr-surface-alt` | light secondary surface | `#F6F7F8` | lt2 |
| `--pr-surface-dark` | dark surface | `#19416C` | dk2 / accent2 |
| `--pr-surface-dark-deep` | dark surface gradient end | `#0F2D4F` | derived (confirm with brand) |
| `--pr-ink` | body text on light | `#545659` | dk1 |
| `--pr-ink-strong` | titles and emphasis on light | `#19416C` | dk2 |
| `--pr-ink-inverse` | text on dark and on filled accents | `#FFFFFF` | lt1 |
| `--pr-accent` | primary accent: key phrase, quote panels, stat bands, "with us" | `#009845` | accent1 |
| `--pr-accent-2` | secondary accent: card fills on dark | `#006580` | accent3 |
| `--pr-highlight` | subtitles on dark, card headings, highlights | `#10CFC9` | accent4 |
| `--pr-contrast` | the "without" side of comparisons, roadmap only | `#93579C` | accent5 |
| `--pr-muted` | captions, footnotes, slide numbers, dividers | `#A9B3B6` | accent6 |
| `--pr-link` / `--pr-link-visited` | links | `#19406C` / `#2D3543` | hlink / folHlink |
| `--pr-icon-base` | icon base stroke: `--pr-muted` on light, `--pr-ink-inverse` on dark | per surface | — |
| `--pr-icon-accent` | icon accent stroke, both surfaces | `--pr-accent` | — |

Surfaces: `light` (bg `--pr-surface`, text `--pr-ink`, titles `--pr-ink-strong`, subtitle
`--pr-accent`) and `dark` (bg `--pr-surface-dark`, text and titles `--pr-ink-inverse`, subtitle
`--pr-highlight`). The sample decks are 95 % dark; `dark` is the default surface of the first
template. The class vocabulary issued to custom HTML names roles too (`u-ink-accent`,
`pr-surface-dark`), never colours.

Off-palette literals found in the decks and **not** tokens: `#000000`, `#696969`, `#2D7F1D`,
`#B8C5D0`, `#AAAAAA`, `#123051`, `#09233A`. The linter rejects any literal (rule L-103).

## 3. Typography

Inter everywhere (theme major = minor = Inter; weights used: Light 300, Regular 400, Medium 500,
SemiBold 600). Size scale in canvas px (pt × 2), named so primitives and custom HTML use the
name, never a number:

| Scale | px | pt | Used for |
| --- | --- | --- | --- |
| `display` | 88 | 44 | cover and divider titles |
| `title` | 64 | 32 | slide title (master title style: SemiBold) |
| `subtitle` | 48 | 24 | slide subtitle (Light, accent colour) |
| `lead` | 44 | 22 | body level 1 in plain-text layouts |
| `body` | 36 | 18 | body level 2–3, quotes |
| `card-title` | 32 | 16 | card headings, stat labels |
| `card-body` | 28 | 14 | card body, feature bullets |
| `small` | 24 | 12 | captions, legal text, attribution |
| `micro` | 20–22 | 10–11 | footnotes (11 pt), stat sublabels |
| `stat` | 88 | 44 | big numbers in stat tiles |

Title convention: white (dark) or navy (light), with the key phrase marked `==key phrase==`
(§7.4), coloured `--pr-accent` by default (P40); the manifest may set `title.keyPhrase` to
another role. Subtitle: Light weight, `--pr-highlight` on dark / `--pr-accent` on light.

## 4. Master: fixed zones

Fixed chrome is rendered from the template, is not in the slide's element list, cannot be moved
or hidden by a slide (P13), but contributes its edges to the editor's snap lines. Geometry from
the "Dark Title, Subtitle and Content w/ Contrail" layout, canvas px:

| Zone | x | y | w | h | Content |
| --- | --- | --- | --- | --- | --- |
| `contrail` | 345 | 0 | 1575 | 119 | artwork `contrail-top`, **anchored to the right slide edge, mirrored** (`flipH` in the master): the dense end of the streaks sits flush on the edge and runs off it; never floated or centred |
| `logo` | 61 | 991 | 126 | 70 | organization logo SVG (white on dark, navy on light) |
| `footnote` | 241 | 1018 | 1122 | 31 | slide-level footnote text, `micro`, `--pr-muted` |
| `page-number` | 1417 | 1003 | 432 | 57 | right-aligned, `--pr-muted` |
| `confidentiality` | 241 | 1049 | 1122 | 24 | kind-driven text ("the organization confidential"), optional |

Artwork entries in the manifest carry `anchor: left|right|full` and `flip: true|false` so the
renderer places them exactly as the master does; covers and dividers are full-bleed (`anchor:
full`), the contrail is `anchor: right, flip: true`. The brand team owns these values.

`footnote` is the only fixed zone a slide may fill (front matter `footnote:`); the others take
no content from the slide.

## 5. Layouts

Eleven layouts replace PowerPoint's 38 + 30 (sample-decks note §5). Each layout declares its
regions (named content areas), which regions are *positionable* (may hold `:::box`), the
surface, and the artwork choice. Geometry in canvas px; the "content" region of the workhorse
layouts is the measured body placeholder (71, 289, 1778 × 661).

| Layout | Surface | Regions (x, y, w, h) | Positionable | Notes |
| --- | --- | --- | --- | --- |
| `cover` | dark/light | `title` (71, 285, 889 × 364) `subtitle` (71, 673, 889 × 57) `presenter` (71, 804, 889 × 85: name, role) `date` (71, 961, 889 × 43) `customer-logo` (1416, 60, 420 × 120) | — | artwork: `cover-a…f` (six curated backgrounds, right half); logo large at (51, 45, 274 × 152) replaces the master logo |
| `section` | dark/light | `title` (71, 407, 889 × 230) `kicker` (71, 662, 889 × 138) | — | artwork: `divider-a…f`; title `display` |
| `agenda` | light | `items` (786, 120, 1134 × 760: 3–6 numbered entries with optional one-line descriptions) | — | left band artwork `agenda-band` (0, 0, 448 × 1080) |
| `title-content` | dark (default) | `title` (71, 76, 1778 × 91) `subtitle` (71, 167, 1778 × 68) `content` (71, 289, 1778 × 661) | `content` | the workhorse; 104 of 127 sample slides |
| `title-content-light` | light | as `title-content` | `content` | contrail variant on white |
| `title-2-content` | dark/light | `title`, `subtitle`, `left` (71, 289, 837 × 661) `right` (1012, 289, 837 × 661) | `left`, `right` | |
| `title-content-image` | dark/light | `title` (71, 76, 837 × 178) `subtitle` (71, 254, 837 × 140) `content` (71, 442, 837 × 512) `image` (1012, 0, 908 × 1080, full-bleed right) | `content` | `image` takes one `::image` or a diagram figure |
| `image` | — | `image` (0, 0, 1920 × 1080) | — | full-bleed figure or screenshot |
| `quote` | dark/accent/accent-2 | `quote` (371, 257, 1132 × 447) `attribution` (371, 735, 1132 × 62) | — | decorative quote marks are template artwork; surface variants `dark`, `accent`, `accent-2` (role names, P44) |
| `end` | dark/light | `cta` (133, 788, 900 × 73) `contact` (133, 889, 900 × 62) | — | artwork `end-a/b`; large logo (78, 173, 524 × 291) |
| `appendix` | dark | `title` (515, 658, 889 × 173) | — | artwork `appendix` |
| `freeform` | dark/light | `title` (71, 76, 1778 × 91) `canvas` (71, 200, 1778 × 750) | `canvas` | for hub illustrations and hand-composed slides; the only layout without a subtitle |

Three-column slides are `card-row{cols=3}` or `columns{ratio=1:1:1}` inside `title-content`
(P41); there is no three-column layout.

### 5.1 Slot schema

Every region has a schema the validator checks and `presentation_contract` returns to Claude.
Budgets are characters of plain text after Markdown is stripped; they come from the measured
placeholder sizes at the scale above and from the sample decks' longest instances.

```yaml
layouts:
  title-content:
    description: "Title, one-line subtitle and a content area; the default for almost every slide."
    density: [light, medium, heavy]      # what the layout tolerates; Claude picks by description + density
    surface: dark
    regions:
      title:    { type: inline, required: true,  max: 60,  lines: 2, mark: key-phrase }
      subtitle: { type: inline, required: false, max: 90,  lines: 1 }
      content:  { type: blocks, required: true, positionable: true,
                  allow: [markdown, primitives, embeds, html, box], maxBoxes: 8 }
  cover:
    description: "Opening slide with the presentation title, optional subtitle, presenter and date; customer logo top right."
    density: [light]
    regions:
      title:         { type: inline, required: true, max: 70, lines: 3 }
      subtitle:      { type: inline, max: 80 }
      presenter:     { type: lines, max: 2, each: 40 }       # name, role
      date:          { type: inline, max: 30 }
      customer-logo: { type: image, source: [image-asset], optional: true }
  quote:
    description: "One quotation in large type with attribution; green, teal or navy surface."
    regions:
      quote:       { type: inline, required: true, max: 180, lines: 4 }
      attribution: { type: inline, required: true, max: 80 }
  # … one entry per layout
```

`type`: `inline` (one paragraph, inline Markdown only), `lines` (n short lines), `blocks`
(Markdown blocks, primitives, embeds, boxes), `image` (one figure), `list` (agenda items).

## 6. Primitives

Fourteen primitives cover the sample decks ([sample-decks note §3](../notes/2026-10-24-sample-decks.md));
the budget is 20–40, so there is room for growth through template proposals, not through
custom HTML that reinvents them (concept §11.1). Each primitive is a directive with typed
attributes; icons are always catalog ids (`icon=org-generic/rocket`), never inline SVG.

| Primitive | Directive | Attributes (typed) | Content / children | Budget |
| --- | --- | --- | --- | --- |
| `card` | `:::card{title= icon= tone=}` | `title` ≤ 48; `icon` catalog id; `tone` ∈ accent-2\|accent\|contrast\|neutral (default accent-2) | body Markdown ≤ 220 chars, ≤ 5 bullets | — |
| `card-row` | `:::card-row{cols= band=}` | `cols` 2–4; `band` ≤ 60 (accent footer band text, optional) | 2–8 `:::card` (wraps into rows of `cols`) | — |
| `stat` | `::stat{value= label= kicker= sublabel= icon= tone=}` | `value` ≤ 12 (e.g. "70%", "<1 Year"); `kicker` ≤ 12 (small word above, "Only"); `label` ≤ 60; `sublabel` ≤ 50; `tone` accent\|highlight\|contrast | — | — |
| `stat-grid` | `:::stat-grid{cols= rows=}` | `cols` 2–3, `rows` 1–2 | `::stat` or `:::stat-card` (stat + `logo=`) | — |
| `feature-list` | `:::feature-list{columns=}` | `columns` 1–2 | 2–5 `:::feature{title= icon=}` each with ≤ 160 chars body | — |
| `quote-panel` | `:::quote-panel{logo= name= role= tone=}` | `logo` image asset; `name` ≤ 40; `role` ≤ 60; `tone` accent (default)\|accent-2\|dark | quote text ≤ 220 | — |
| `comparison` | `:::comparison{left= right= highlight=}` | `left` ≤ 32 ("Without the organization"); `right` ≤ 32; `highlight` ≤ 72 ("70% savings") | two `:::side` blocks of ≤ 4 rows each | — |
| `logo-grid` | `::logo-grid{cols= logos=}` | `cols` 3–7; `logos` list of image-asset ids (≤ 28) | — | — |
| `step-list` | `:::step-list{direction=}` | `direction` row\|column | 3–6 `:::step{title=}` ≤ 120 chars each | — |
| `badge-list` | `:::badge-list{separator= labels=}` | `separator` none\|plus (a "+" between badges); `labels` true shows the small caps `label` under each badge | 2–5 `::badge{icon= title= text= label=}` (title ≤ 40, text ≤ 90, label ≤ 12) | — |
| `timeline` | `:::timeline{}` | — | 3–6 `:::milestone{label= date=}` ≤ 100 chars | — |
| `columns` | `:::columns{ratio=}` | `ratio` "1:1" \| "2:1" \| "1:2" \| "3:2" \| "1:1:1" | 2–3 `:::column` blocks | — |
| `callout` | `:::callout{tone= icon=}` | `tone` info\|success\|warning | Markdown ≤ 200 | — |
| `band` | `::band{text= tone=}` | `text` ≤ 70; `tone` accent (default) | — | — |

Reused from documents, unchanged: `::diagram`, `::story`, `::element`, `::image`, `:::chart`,
`:::datatable` (data table), `::include{ref= section=}` (document section), `:::internal`, `:::guidance`,
`:::columns`. New embed attributes for slides: `::story{… mode=figure|stepping|expand|live}`
(P16); `::diagram{… mode=figure|live}`; `::slide{ref= n=}` (a slide of another presentation,
P19); `::presentation{ref=}` in documents renders slide thumbnails.

**Icons.** Every icon — in primitives, in custom HTML, in the badge rings — is a catalog id from
the template's icon sets (`org-generic`, `org-product`, …); the renderer inlines the SVG and
recolours its two strokes per surface: base stroke → `--pr-icon-base` (muted grey on light, white
on dark), accent stroke → `--pr-icon-accent` (the accent on both surfaces) (P42). Hand-drawn or pasted SVG is
rejected (L-105), also for Claude. Catalog gaps are closed by proposing an icon to the catalog,
not by drawing one on the slide.

**Contrast.** Text on a `--pr-accent` or `--pr-accent-2` fill is always `--pr-ink-inverse`; `--pr-ink`
and `--pr-muted` never sit on the accent fills (`--pr-accent`, `--pr-accent-2`); `--pr-muted` on the dark surface is allowed where its computed contrast is at least 4.5:1 (small print, as in the master's footer); `--pr-accent` on the dark surface is allowed (the key-phrase convention, §7.4); the aqua subtitle is for dark surfaces only
(green on light). The renderer enforces the pairs through surface classes, the linter checks
them (L-109).

Custom HTML (layer 4, concept §4) inside `blocks` regions: tags `div span p h3 h4 ul ol li strong
em br img table thead tbody tr th td`; attribute `class` only, matching `^(t-|u-|ic-|pr-)[a-z0-9-]+$`;
no `style`, `id`, `on*`, `<style>`, `<script>`, `<svg>`; `img src` only `asset:` URLs. The class
vocabulary (`t-` type scale, `u-` utilities: spacing, flex, grid, align, colour roles, `ic-`
icon, `pr-` surfaces/tones) is generated from the tokens at template build; the contract tool
lists it.

**Amendment (owner decision 2026-10-24, next-wp run 2026-10-24-2).** The pilot deck's real text
sets the budgets where the table above was tighter: card `title` 48 (was 40), comparison
`left`/`right` 32 (was 24), comparison `highlight` 72 (was 20). Tones and quote surfaces name roles,
not colours (P44): `accent`, `accent-2`, `dark` replace green, teal and navy. The contrast pairs
were adjusted as stated in the paragraph above. The quote layout's surface variants are `dark`, `accent`, `accent-2`.

## 7. The dialect

Builds on the document dialect (`::leaf{}`, `:::container{}`, `{#id .class key=val}`), which the
reference study found to be the right family (Pandoc/Quarto). What is new is slides.

### 7.1 Presentation front matter

```yaml
---
kind: customer-pitch              # shipped kind, required
template: org-corporate          # brand template name, required
template-version: 1.2.0           # optional pin (P26); absent = latest publication
title: Data platform modernisation
customer: Contoso                  # required by customer-pitch
customer-logo: asset:img_8c3f      # optional, Image asset
surface: dark                      # default surface for layouts that offer both
defaults:                          # per-layout or global defaults instead of sticky directives
  transition: fade
  footnote: ""
---
```

### 7.2 Slide header

`---` on its own line ends a slide. The next slide may start with a header line:

```markdown
--- {#s-k2m9 layout=title-content transition=fade surface=light hidden=false uncounted=false}
```

- `#s-xxxx` is the stable slide id, **assigned by the tool on save if missing** (as for document
  headings, D14); it is the URL hash (`#p/<presentation>/s-k2m9`), the auto-animate key, the
  comment anchor and the editor's write-back key.
- `layout` must exist in the template; absent = the kind's default (`title-content`).
- `transition` and `animate` take values from the template's curated lists only; `artwork=` picks
  one of the layout's curated artwork variants (cover, section, end).
- `hidden` (not presented, not numbered, kept in source), `uncounted` (presented, not numbered),
  `draft` (presented in editor only, blocks approval) are independent flags; unlike reveal,
  `uncounted` is allowed anywhere.
- `auto-animate=true` on a slide animates matching `{#id}` elements from the previous slide.

### 7.3 Slots and the title

Inside a slide, the first `#` heading fills `title`, the first `##` fills `subtitle` when the
layout has one; all other content fills the layout's main region (`content`, `canvas`, `items`,
`quote` …). Multi-region layouts name their regions explicitly:

```markdown
--- {#s-a1 layout=title-2-content}
# Two ways to ==modernise==
## Compare the paths
::slot{name=left}
- Lift and shift
- Keep the warehouse
::slot{name=right}
::diagram{ref=ws/abc123 lens=visual}
```

A `::slot` opens a region until the next `::slot` or the slide end; content before the first
`::slot` goes to the layout's default region. Unknown region → L-010.

### 7.4 Marks

`==key phrase==` inside the title renders in `--pr-accent` (the sales-deck title convention).
Elsewhere `==…==` is the highlight mark in `--pr-highlight`. No other colour marks exist.

### 7.5 Positioned boxes

```markdown
:::box{#b-7f2 x=52 y=18 w=40 h=30 z=2 reveal="2-" primitive=stat value="38%" label="faster onboarding" icon=org-generic/rocket}
:::
:::box{#b-7f3 x=8 y=18 w=40 h=30}
<div class="pr-card t-card-body">…</div>
:::
```

- Allowed only in positionable regions (§5); `x y w h` are % of that region; `z` optional.
- `primitive=` renders a leaf primitive inside the box without a body; otherwise the body is
  blocks (Markdown, primitives, embeds, custom HTML).
- A drag in the editor rewrites **only the attribute values** of the box with that `#id`
  (span-scoped write-back; never a full re-serialisation).
- `rotate=` is not supported in v1 (the sample decks never rotate).

### 7.6 Builds and animations

Step 0 is the slide as it opens, with every build hidden; step n is reached after n Continues.

- `reveal="2-"` on any block or box: appears at step 2 and stays; space is reserved (Beamer
  `\uncover`). `only="3"`: visible only at step 3, no space reserved (`\only`). Ranges `"2-4"`,
  lists `"1,3"`.
- `{.fragment}` on a list item, or `:::incremental{depth=1}` around a list, numbers items in order.
- `::story{mode=stepping}` emits one step per story step; `step=` sets the first visible one.
- `animate=appear|slide-up|grow` on a block picks an entrance from the template list; nothing
  else animates.

### 7.7 Notes, footnote, internal

```markdown
::notes
Open with the current estate. [click] Now the target state. [click:3] Costs.
::
```

`::notes … ::` is a fenced block anywhere in the slide; `[click]` / `[click:n]` markers tie
paragraphs to build steps (Slidev). Front-matter `footnote:` on the slide header fills the fixed
footnote zone. `:::internal` blocks and `internal=true` slides are dropped for customer audiences
(D22).

### 7.8 Stable ids

Slides (`#s-`), boxes (`#b-`), embeds (`#e-`) and headings get short generated ids on save, as
document headings do. Ids survive reorder and rename; the editor, comments (RS-17), history
compare, deep links and auto-animate key on them.

## 8. Linter rules

The validator returns diagnostics `{ rule, severity, slide, region, element, message, fix? }`;
severity `error` blocks approval, `warn` shows in the editor and the MCP result. Rules L-0xx are
structural, L-1xx brand (seeded from Templafy's Check list), L-2xx measured in the DOM (visual
gate), L-3xx references.

| Rule | Severity | Check |
| --- | --- | --- |
| L-001 | error | front matter has `kind` and `template`; the template exists and is published |
| L-002 | error | `layout` exists in the template |
| L-003 | error | required regions filled; unknown `::slot` names |
| L-004 | error | region budget exceeded (chars, lines, items); `warn` at 90 % |
| L-005 | error | `:::box` in a non-positionable region; `x y w h` out of 0–100; box exceeds region |
| L-006 | error | unknown primitive, unknown attribute, attribute type or enum mismatch |
| L-007 | error | `transition`/`animate` value not in the template lists |
| L-008 | warn | `maxBoxes` exceeded; more than 4 cards in a row (`cols` > 4) or more than 8 cards in a `card-row`; more than 6 stats on a slide |
| L-009 | error | `reveal`/`only` value malformed (not a step, range or list); a stepping `::story` whose `step=` is beyond its story's steps. A gap such as `only="1,3"` is accepted: step 2 plays empty |
| L-010 | error | duplicate or malformed `#id`; auto-animate with no matching ids |
| L-101 | error | custom HTML: disallowed tag/attribute (every removal is reported, nothing silently dropped) |
| L-102 | error | class not in the issued vocabulary |
| L-103 | error | literal colour (`#…`, `rgb(`, named colours) anywhere in source or HTML |
| L-104 | error | font family or numeric font size in HTML; only `t-*` scale classes |
| L-105 | error | inline SVG or `img` with a non-asset source; icon not in the template icon sets |
| L-106 | warn | more than three font-scale steps on one slide; more than two accent tones on one slide |
| L-107 | warn | title longer than 2 lines at `title` scale (measured, see L-201) |
| L-108 | warn | the `==key phrase==` mark used more than once in a title |
| L-109 | error | token pair not allowed on the surface (dark text on green/teal/navy, aqua on light); computed contrast < 4.5:1 for body text |
| L-110 | error | artwork placed with an anchor or flip different from the manifest; fixed chrome moved, hidden or restyled |
| L-201 | error | text overflow in any region or box (measured scrollHeight > clientHeight) |
| L-202 | error | box overlaps fixed chrome; element outside the canvas |
| L-203 | warn | boxes overlapping each other without `z`; element smaller than 24 px |
| L-204 | warn | image upscaled beyond 1.5× its natural size |
| L-301 | error | reference to a draft when approving (D11); restricted part when exporting (warn) |
| L-302 | error | circular embed (presentation A embeds a slide of B that embeds A) |
| L-303 | warn | override text flagged stale (D21); withdrawn part (D10) |

## 9. Worked example — pilot deck, first five slides

Transcribed from "Why do I need the organization for AI-powered analysis" (P32) in the dialect:

```markdown
---
kind: customer-pitch
template: org-corporate
title: Why do I need the organization for AI-powered analysis?
customer: ""
surface: dark
---

--- {#s-cov layout=cover artwork=cover-e}
# Why do I need the organization for AI-powered analysis?
## Can't I just use my data platform or hyperscaler with an LLM?
::slot{name=date}
April 2026

--- {#s-001 layout=title-content}
# AI is everywhere. ==Value== is not.
:::columns{ratio=1:2}
:::column
::stat{value="5%" label="of organizations are achieving AI value at scale" tone=green}
:::column
:::card-row{cols=2 band="The problem is the back-end"}
:::card{title="Rigid, Narrow Answers" tone=teal}
SQL returns only what was asked
:::
:::card{title="Incomplete, Fragmented Data"}
Queries miss context or require brittle joins
:::
:::card{title="Limited Calculation Power"}
LLMs predict text, SQL struggles with reasoning
:::
:::card{title="Compounding Costs"}
Every reasoning step triggers more compute
:::
:::
:::
::notes
Lead with the 5 % number. [click] Then the four failure modes.
::

--- {#s-002 layout=title-content}
# What's missing is the ==trusted intelligence layer==
## Delivering key benefits that unlock the potential of AI
:::columns{ratio=1:1}
:::column
::diagram{ref=ws/til-layers lens=visual mode=figure}
:::column
:::feature-list
:::feature{title="Ensures that data is trusted and optimized"}
for AI consumption
:::
:::feature{title="Provides semantics for AI"}
to better understand how to use data
:::
:::feature{title="Drives high-speed analytical calculations"}
that unlock data with context
:::
:::feature{title="Delivers better AI reasoning"}
by "steering" it to deeper discoveries
:::
:::feature{title="Reduces query volumes"}
against the DW and cost per question
:::
:::feature{title="Allows rapid re-use"}
of existing data investments
:::
:::
:::

--- {#s-003 layout=title-content}
# The organization is the ==trusted intelligence layer== for AI
## Reason deeper. Cost less. Deploy faster.
:::badge-list
::badge{icon=org-generic/lightbulb title="Better Reasoning & Insight" text="Built to support chain-of-thought reasoning"}
::badge{icon=org-generic/money-bag title="Significantly Lower Cost" text="Fewer warehouse queries and lower cost-per-question"}
::badge{icon=org-generic/reuse title="Re-use Your Existing Data Estate" text="the organization and other investments become AI-ready"}
:::

--- {#s-004 layout=title-content}
# Your ==trusted intelligence layer==
## Better insight & reasoning, lower cost
:::columns{ratio=3:2}
:::column
:::comparison{left="SQL-based AI" right="Engine-driven AI" highlight="75% reduction"}
:::side
- Unlimited AI interactions
- Repeat queries
- Costly
:::
:::side
- In-memory calculation
- Enhanced reasoning
- Higher accuracy
:::
:::
:::column
:::card{title="A success story" tone=green}
A leading jewelry and accessories retailer was struggling with inefficient resource consumption and escalated FinOps costs. By deploying the organization on top of Snowflake, the company shifted user interaction workloads to the organization engine …
:::
:::callout{tone=success}
**Key results** — 75 % reduction in data warehouse costs; faster performance; 100 % user adoption
:::
:::
:::
```

Slides 6 (three gears: hub illustration → `freeform` with an illustration asset), 7 (end), 8
(legal: `title-content` with `t-small` text) and 9 (stat board: `stat-grid` 2 × 3 beside a
screenshot `::image`) complete the deck.

## 10. Acceptance checklist for the implementing agent

Golden fixtures live in `tests/fixtures/presentations/` (the pilot presentation with all 15
slides and notes, one file per linter rule and case, `expected.json`); the harness seeds the
referenced assets as its README says.

1. `presentation_contract` returns §2–§6 as JSON (tokens, scale, fixed zones, layouts with slot
   schemas, primitives with attribute schemas, class vocabulary, transition and animation lists,
   icon sets) — this is what Claude reads first.
2. The §9 source validates with zero errors and renders nine slides whose screenshots match the
   pilot deck's slides in composition (fidelity review by the owner, P32).
3. Every L-rule in §8 has at least one failing fixture and the diagnostic names the slide, region
   and rule; nothing is silently dropped (L-101).
4. Dragging a box in the editor changes exactly one line of the source (the box's attributes);
   the Markdown round-trips byte-identical otherwise.
5. The same primitive tree renders in the editor preview, the presentation page, the thumbnail
   strip, `presentation_render` PNG and the PDF; PDF and PNG come from one server-side
   Playwright pass, browser print is the fallback (P45); fragments are collapsed in PDF.
7. `presentation_write` accepts a whole source and a list of edit operations (P46); every
   operation re-validates and returns diagnostics; no operation can touch fixed chrome.
6. Changing a token value in the template and publishing a minor version re-renders every
   presentation that is not pinned; pinned ones show "newer template available".

# Citations

- Master, theme and layout geometry measured with python-pptx 1.0.2 on the three decks handed over 2026-10-24 (the organization-internal; not stored in the bundle), see [sample-decks note](../notes/2026-10-24-sample-decks.md).
- [Owner interview](../notes/2026-10-24-owner-interview.md) — P13, P14, P16, P19, P26, P30, P32.
- [Presentation concept](2026-10-24-presentation-concept.md) — §3 manifest sketch, §4 enforcement stack, §11a reference-study consequences.
- [Reference study](2026-10-24-reference-study.md) and notes — Quarto/Pandoc attribute grammar, Slidev `dragPos` and `[click]` markers, Beamer `uncover`/`only`, reveal visibility axes, Presenton slot schemas, Templafy rule list, Marp HTML allowlist.
- [RS-10 owner interview](../../RS-10-document-asset/notes/2026-10-14-owner-interview.md) — D10, D11, D14, D21, D22.
- [Fidelity spike](../notes/2026-10-24-fidelity-spike.md) — layer order, reveal 6 API and plugin paths, fonts, overflow gate evidence.
