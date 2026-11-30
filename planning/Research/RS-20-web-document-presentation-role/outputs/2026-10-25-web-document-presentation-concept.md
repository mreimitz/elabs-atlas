---
type: "Research Output"
title: "Web document presentation: concept"
description: "Research output of RS-20: the role-tagged content model, the breakout layout engine and its design-owned translation table, the section menu, the editing experience, the gallery-to-pages translation, the primitives to add or enhance, and a proposed DG order. The concept board beside this file renders the hero, gallery, FAQ and menu options."
tags: ["research", "RS-20"]
timestamp: "2026-10-25T00:00:00Z"
status: "draft"
---

# Web document presentation: concept

Status: concept written 2026-10-25 for the owner; nothing here is implemented or allocated.
Companion: `concept-board.html` beside this file (also `.local/review/web-document/`), rendered as
`2026-10-25-concept-board-*.png`. References read for it: the organization's Acme Cinemas customer
story, shadcnblocks gallery1, and the brand-ui templates Blog Article, Customer Story,
Case Studies and Developers (elabs-ai.com, org-light theme).

## 1. The idea in one paragraph

A document stays one Markdown text with the directives it has today. It gets two
presentations instead of three views: **Web** (replaces the continuous view everywhere,
including the editor's result pane) and **Pages** (unchanged print layout). Authors never
write widths. They write *roles* — the whitepaper blocks are roles already — and the design
owns a table that says where each role goes on the web (a breakout grid with four tracks)
and how it prints. Five new role names cover what the references need (`gallery`, `faq`,
`metrics`, `aside`, `menu`); everything else is an attribute on a block that exists.
The reference concept is untouched: every embed (`diagram`, `story`, `element`, `catalog`,
`include`, `image`) is a valid item wherever a picture can stand, including inside a gallery
or a hero.

## 2. The editing experience

Nothing changes in how a document is written. What changes is how one moves through it.

- **Editor:** the same visual editor and Markdown source, the same Edit / Done, the same
  slash menu. The new roles appear in the slash menu beside callout, quote and band, and
  their forms come from `directiveSpecOf` as the whitepaper blocks' forms do. The editor
  draws every role in its web form (it is the web renderer in a narrower container), so an
  author sees the gallery or the hero as the reader will.
- **Section menu in both modes:** the top bar's section menu (§4) is the same component in
  view and edit. Picking an entry scrolls the editor and the result alike.
- **Working on a section, not the document:** the menu's entries carry *Edit this section*.
  The editor then holds that section only — the heading through the line before its next
  sibling heading — and writes it back into the whole text on every settled change, exactly
  as the autosave does today. Section boundaries are the headings' ids (`{#id}`), which the
  grammar and the editor already keep stable, so a section edit can never shift another
  section's references. The result pane shows the whole page, positioned on the section.
  The editor's breadcrumb reads *Document › Chapter › Section*, with *Edit whole document*
  one click away. The RS-17 editing lock stays document-wide (owner decision 2026-10-25);
  section-scoped locks come with the realtime work.
- **Front matter** gains two optional keys only: `menu-title` (the document's own entry in
  the menu, when the title is too long) and `hero` (the main hero's variant, when the kind's
  default is not wanted). Both have defaults; a kind's template sets them.

## 3. Roles

### 3.1 What exists and stays

`callout`, `quote`, `features`/`feature`, `steps`, `band`, `lead`, `cta`, `columns`/
`column`, `hero`, `chart`, `datatable`, `image`, `pagebreak`, `space`, `decoration`, and
the embeds `diagram`, `story`, `element`, `catalog`, `include`. All keep their attributes.

### 3.2 Additions (five names, no required layout attribute anywhere)

| Role | Form | Attributes (all optional) | Body |
|---|---|---|---|
| `hero` (existing) | container | `variant` (main: `editorial`, `split`, `cover`; sub: `band`, `split`, `plain`), `image` (`asset:` or `ws/`), `tone` (`light`, `dark`, `teal`), `align` (`left`, `right`, for split) | as today: picture line, lead, links. **New rule:** a hero directly under a heading takes that heading as its title (the heading is drawn inside it); at the top of the document it takes the document title. `title`/`subtitle` remain for a hero that stands alone. |
| `gallery` | container | `style` (`grid`, `feature`, `strip`), `columns` (2–4, grid only), `caption`, `pages` (`sheet`, `sequence`, `feature`; absent: adaptive by style) | one picture per item: `::image`, `::diagram`, `::story{step}`, `::element` leaves. A `::story{ref}` without a step contributes one item per step. Each item's own `caption`/`title` labels it. |
| `faq` | container | `style` (`accordion`, `list`), `columns` (1, 2) | plain Markdown: each heading (any level ≥ 3) is a question, what follows it until the next heading is the answer. Nothing to learn. |
| `metrics` | container, raw | `columns` (2–4), `tone` | CSV like `chart`: `value,label,note` header then one record per tile (`-38%,time to clear customs,from 31 h to 19 h`). |
| `aside` | container | `size` | short text; one picture allowed. Capped length (the parser warns past ~60 words). |
| `menu` | leaf | `title` (1–60 chars), `hide` (true/false) | stands directly under a heading; renames or hides that heading's menu entry. |

Attribute additions on existing roles: `band` and `quote` take `image` (a background
picture, `tone` becomes the overlay); `image` takes `background=true` only inside a `band`
or `hero` (it is then the fill, not a figure); `callout` takes `placement=margin` to prefer
the margin track (default: inline). `features` and `steps` take nothing new.

### 3.3 Main hero and sub hero

Position decides which it is; the author never says.

- **Main hero** — the first block of the document, the document title inside it. Three
  variants on the board: *editorial* (eyebrow, title, dek, author/date line, then the lead
  picture as wide media — the brand-ui Blog Article and Customer Story pattern; default for
  solution design, reference architecture, research), *split* (text left, picture right,
  the organization customer story pattern; default for product description and the proposed
  customer story kind) and *cover* (the picture fills a full-bleed band, title on an overlay;
  for product and launch documents). The eyebrow is the kind's label plus the `customer`
  field when the kind has one.
- **Sub hero** — a hero directly under an h2. *Band* (a tinted or picture band with eyebrow
  and title, one line of lead), *split* (picture beside the title and lead; `align`
  alternates automatically, left-right-left, when the author writes none — the Village
  Roadshow rhythm) and *plain* (a numbered eyebrow, `01 The challenge`, the customer-story
  pattern). The design fixes the chapter number from the heading's order.

### 3.4 Galleries, and how they become pages

Three web styles on the board: *grid* (uniform tiles, 2–4 columns, click opens the
lightbox), *feature* (one lead picture, the rest in a 2-column grid under it — the brand-ui
Customer Story "screens the desk uses every day"), *strip* (expanding panels in a row,
the focused one widens and shows its caption; stacks to cards on a phone — shadcnblocks
gallery1). Captions come from the items.

In print a gallery is a **figure sequence**, the same primitive a story chapter already is:
a story embed prints one figure per step in order, with the step's text as its caption, and
the design decides where the pages break. A gallery prints the same way, by style:

| Style | Print |
|---|---|
| `grid` | a contact sheet: 2-up figures in the print area, captions under each, page breaks between rows as needed |
| `feature` | the lead item as a wide figure, then the rest 2-up |
| `strip` | by default as `feature` (lead panel wide, the rest 2-up); the design's figure sequence is **adaptive**: it measures whether the sequence fits the current page and otherwise breaks it, so a strip with tall panels ends up one per page. An author can force a layout with `pages=sheet|sequence|feature` on the gallery (owner decision 2026-10-25) |

A `::story{ref}` inside a gallery is therefore the same thing on both sides: a sequence of
step figures, shown as a gallery on the web and as the story's figures on paper. The
flattened Markdown export writes a gallery as a list of its figures.

### 3.5 FAQ and Q&A

One role, two looks. `style=accordion` (default) renders the brand-ui Accordion, one item
open at a time, questions as anchors so a link can open a specific answer; `style=list`
renders every question with its answer in view, as a Q&A section of a product description.
Questions are headings in the text, so search and the contents model see them, but the
menu does not list them (§4). Print: a list, the question bold, the answer under it, two
columns when `columns=2` and the answers are short.

### 3.6 Expand and lightbox: every picture, one primitive

Owner request 2026-10-25, reference shadcnblocks gallery17. Every figure the document draws
— `::image`, `::diagram`, an illustration, a `::story` step, an `::element`, and each gallery
item — gets the same chrome in the Web presentation:

- **Affordance:** an expand button in the figure's top-right corner, as faint as the pages
  view's zoom cluster and the contents panel's corner button until the figure is hovered or
  focused (the Atlas pattern already in use); on touch it is always visible. Keyboard: the
  figure is focusable, Enter expands.
- **The modal:** a large dialog with the picture at the biggest size the viewport allows, the
  caption below it (the figure's title, its caption, and for a reference the provenance line —
  part name, publication, with *Open in Atlas* as the dialog's action). A diagram or
  illustration is **re-rendered** in the dialog at full size through the existing figure
  renderer (vector, lens kept), never a scaled bitmap; a story step keeps its camera, dimming
  and callouts. Escape and the backdrop close it; the address carries `&figure=<id>` so a link
  opens the document on that figure.
- **Sequences become a carousel.** When the figure belongs to a sequence, the dialog is a
  centred carousel: the active slide in the middle, its neighbours peeking in from both
  sides, scale and opacity tied to drag position, round arrow buttons under the caption with
  stretching dot pagination between them, looping, arrow keys and swipe. A sequence is: the
  items of the gallery the figure sits in; the steps of the story chapter it belongs to; for a
  standalone figure, the figure alone (no arrows, no dots). Figures from different sections
  never join one sequence — the document is not an image feed.
- **Pages:** nothing of this exists in print; the figure sequence of §3.4 is the paper form.
- **Phone:** the dialog is full-screen, the carousel swipes with the neighbours still hinted.

## 4. The section menu

- **One component in both modes**, and it lives **in the document, not in the app chrome**
  (owner decision 2026-10-25): a sticky bar inside the page directly under the main hero,
  full-width on the `full` track, that pins under the top bar while the reader scrolls. The
  top bar and its view controls stay as they are; the right-hand contents panel is not shown
  in the Web presentation (the menu is the contents). In edit mode the same bar sits at the
  top of the result pane. On a phone it collapses to a dropdown with the same tree.
- **Three levels:** the document (first entry, the title or `menu-title`, goes to the top),
  chapters (h2) as the bar's entries, sections (h3) in each chapter's dropdown; h4 and below
  never appear. More than seven chapters overflow into a *More* entry; the bar never wraps.
- **Scroll spy** marks the chapter and section being read (the brand-ui TableOfContents
  logic, already used by the contents panel) and a thin reading-progress line runs under the
  bar.
- **Overrides:** `::menu{title="…"}` under a heading renames its entry; `::menu{hide=true}`
  removes it (its children too). `menu-title` in front matter renames the document's entry.
- **Included documents:** an `::include` of a whole document contributes its chapters under
  the entry of the heading it is placed under (its `title` attribute already names that
  heading); a section include contributes nothing of its own. Restricted parts contribute
  no entries.
- **FAQ questions, hero titles, figure titles, card titles** are excluded, as the contents
  model excludes them today.

## 5. The layout engine (the part authors never see)

One CSS grid on the document body with named tracks, container-query driven so the same
engine lays out the editor's result pane, the full page and a phone:

```
[full-start] minmax(gutter, 1fr)
[wide-start] minmax(0, 12cqw)
[body-start] min(68ch, 100% − 2·gutter) [body-end]
minmax(0, 12cqw) [wide-end]
minmax(gutter, 1fr) [full-end]
```

plus a `margin` track right of `body` that exists only above ~1100px of container width.
Blocks are placed by the **design's role table**, the only place a track is ever named:

| Role | Track (web) | Notes |
|---|---|---|
| paragraphs, lists, headings, lead, callout, steps, quote (light), cta, datatable, chart | body | chart and datatable go `wide` when they have more than 5 columns / 2 series |
| diagram, story step, element, image (figure) | wide | a portrait picture stays `body`; `width`/`align` written by an author still apply inside the track |
| gallery, features, columns, metrics | wide | strip galleries and metrics with 4 tiles go `full` on a wide container |
| band, quote (dark), hero (main: cover and split; sub: band) | full | |
| hero (main: editorial; sub: plain, split) | wide | |
| aside, footnotes, callout `placement=margin`, figure captions of wide figures | margin | fall back inline when the margin track is absent |
| decoration | positioned | unchanged |

Rhythm rules the engine applies on top: a gap step between two consecutive breakouts; no
more than two consecutive `wide`/`full` blocks without body text in between (the third is
pulled back to `wide`/`body`); margin content is capped and falls inline past the cap.
Every placement decision is written to a layout report (which block, which track, which
rule), the document counterpart of the diagram `layout_report`, so a session or the MCP can
explain and steer it. Type and space are fluid (`clamp()` scales), paragraphs get
`text-wrap: pretty`, and the body measure is 68ch.

## 6. Print translation (Pages)

The engine never runs in Paged.js (it would drop the container rules). Each role maps:

| Role | Pages |
|---|---|
| hero main editorial / split / cover | the kind's cover page (exists); split and cover use the picture as the cover's artwork |
| hero sub band / split / plain | a chapter opener: band → the existing `band` with `page=true`; split → picture at print width beside the heading; plain → the numbered eyebrow above the heading |
| gallery | figure sequence by style (§3.4) |
| faq | Q&A list (§3.5) |
| metrics | a row of stat tiles at print width (the `features` print block with a value line) |
| aside, footnotes, margin callouts | the footnote area (exists); a margin column is a later design option |
| band / quote with image | the full-bleed band with the picture as page art (`page-art.ts`, exists) |
| anything `wide` | the print area (≈170 mm); anything `full` → bleed; `body` → the text column |

Expect existing documents to repaginate once figures default to the print area; the
whitepaper width caps (50 mm / 120 mm in `whitepaper.css`) become per-role exceptions.

## 7. Primitives and components: brand-ui only

Rule for the whole feature, as for every Atlas surface: compose from `@elabs-ai/*` components
and style with semantic tokens only; `brand-ui audit --strict` is the definition of done. The
props below were read with `brand-ui docs` in this repo (never guessed); a block whose props
the CLI does not record is read from its `.d.ts` before use. The concept board is CSS
approximation for review only — the implementation uses the components named here.

### 7.1 Component map per role

| Role / surface | brand-ui component | Package | Notes |
|---|---|---|---|
| Section menu bar | `NavigationMenu` (+ `NavigationMenuList/Item/Trigger/Content/Link`) | ui | chapters as items, sections in the content panel; `TopNav` for the bar frame if the top bar is rebuilt in the UI review |
| Scroll spy, phone tree | `TableOfContents` (`items`, `activeId`, `onActiveChange`, `scroll`) | ui | already the contents panel's component; drives the bar's active state |
| Breadcrumb in edit (Document › Chapter › Section) | `Breadcrumb*` | ui | |
| Main hero *editorial* | `SectionHeader` (`eyebrow`, `title`, `description`, `as="h1"`, `size="lg"`) + `Text`/`Avatar` meta line + `Image` media | ui | |
| Main hero *split*, *cover*; sub hero *band*, *split* | composed: `SectionHeader` (`eyebrow`, `title`, `description`, `as`) + `Button` actions + `Image fit="cover"` in `AspectRatio`; cover on the `full` track with the tone overlay from surface tokens | ui | written as one generic `DocumentHero` view in Atlas, upstream candidate for the marketing `Hero` |
| Sub hero *plain* | `SectionHeader` with the numbered eyebrow | ui | |
| Reveal/motion on heroes and bands | `RevealOnEnter` (`stagger`), `ParallaxPlane` (`plane`, `rate`) | ui | motion-gated by the library; off in print and under reduced motion |
| Metrics | `MetricCard` (`label`, `value`, `description`, `delta`, `deltaDirection`, `valueFormat`) in `MetricGrid` | ui / charts | tabular-nums and arrow+sign come from the component; the hairline *rule* variant is `MetricCard` in `MetricGrid` with the rule tokens |
| Gallery *grid* | `Image` tiles in a token grid, opening the shared `FigureLightbox` (§3.6); the ai package's `Gallery` is image-only (`GalleryImage[]`), so it cannot hold a re-rendered diagram — read it for its skeleton and +N tile patterns, do not use it as the frame | ui | |
| Gallery *feature* | `BentoGrid` + `BentoGridItem` (`size`) with `Image`/figure children | ui | lead item spans; same lightbox as grid |
| Gallery *strip* | expanding panels composed in Atlas from `Image`/`AspectRatio`/`Text` with tokens (generic, upstream candidate); stacked cards on a phone (owner decision 2026-10-25) | ui | |
| Figure expand (§3.6) | corner `IconButton` (`Maximize2`) on the shared figure frame (`framed-picture.tsx`) + `WithTooltip` | ui | faint-until-hover like the existing corner buttons |
| Lightbox (§3.6) | `ExpandDialog` (`ExpandDialogHeader` `title`/`description`/`actions`, `ExpandDialogContent`) with the figure renderer inside; sequences as `Carousel` + `CarouselContent/Item/Previous/Next/Dots` with `useCarouselPosition` driving the scale/opacity tween | ui | one `FigureLightbox` view in Atlas for images, diagrams, illustrations, story steps, elements and gallery items |
| Pictures everywhere | `Image` (`alt`, `fit`, `aspectRatio`, `showSkeleton`, `fallback`) in `AspectRatio` | ui | explicit box always; the grammar's `aspect`/`fit` map 1:1 |
| FAQ *accordion* | `Accordion` + `AccordionItem/Trigger/Content` | ui | one or several open by the Radix `type`; questions as anchors |
| FAQ *list* | `Descriptions` or `Text` pairs | ui | |
| Aside, margin notes | `Text variant="caption"` in a `Card`-less bordered box via tokens | ui | |
| Bands, dark quotes with picture | existing whitepaper blocks + `Image fit="cover"` behind, overlay via `--color-surface-*` tokens | ui | |
| CTA | existing `cta` block | ui | |
| Figure captions, eyebrows, deks | `Text`/`Heading` rungs (`text-display`, `text-title`, `text-body`, `text-caption`, `kpi`) | ui / tokens | no custom font sizes |

Registry blocks to read before building (`brand-ui search`): `customer-story-01`,
`media-gallery-01`, `marketing-faq-01`, `landing-page`. The editor package's markdown module
(`@elabs-ai/components-editor/markdown`: `MarkdownTableOfContents`, `MetricBlock`) is a
candidate for the web renderer's leaf blocks and should be checked for reuse before Atlas
draws its own.

### 7.2 Theme contract

- Every colour, radius, shadow, type size and spacing comes from `@elabs-ai/components-tokens`
  (`styles.css` already imported in `src/index.css`; `ThemeProvider` with the `org` family).
  The design's role table names tokens, never values: body ink `--foreground`, surfaces
  `--color-surface`, `--color-surface-muted`, `--color-surface-elevated`, accent `--primary`,
  rules `--rule`, radii `--radius-*`. Dark theme works by construction.
- Hairline decoration (hatch wells, corner marks, fades) through the `--hairline-*` and
  `--deco-*` tokens and `data-decoration`, as `src/home/landing-parts.tsx` uses them today;
  the board's hairline pictures are placeholders for exactly this.
- Type rungs only (`--text-display`, `--text-title`, `--text-body`, `--text-caption`, `kpi`);
  the body measure stays the design's `--md-*` scale. The density dial scales the web view
  as it scales the app.
- Motion through the library's `--motion-factor` and the motion-gated components; nothing
  animates in print or under reduced motion.
- Theme-specific looks (the organization green metric values, the navy band) are theme tokens of the
  `org` family, so the same document renders in any other company's theme family without
  a code change — the generic-code rule of 2026-10-24 holds.
- Gaps the library cannot reach today (checked against the CLI): an expanding-strip gallery,
  a `Hero` variant with a full-bleed cover picture, a numbered `SectionHeader` eyebrow.
  Owner decision 2026-10-25: Atlas composes these three from ui primitives (`Image`,
  `AspectRatio`, `SectionHeader`, `Text`, `Carousel`) with tokens only, written generically
  so they can be upstreamed to `elabs-components` later; no library release blocks the work,
  and `@elabs-ai/components-marketing` is **not** added for now (`Hero`/`StatsBand` looks are
  composed the same way).

### 7.3 Atlas-side work

**Grammar and server** (`document-references.mjs`): `gallery`, `faq`, `metrics`, `aside`,
`menu`; new attributes on `hero`, `band`, `quote`, `image`, `callout`; the hero-takes-its-
heading rule; two front-matter keys; `document_validate` and `spec_guide` cover them through
the grammar. A `customer-story` document kind (eyebrow from `customer`, main hero split,
sections Challenge / Approach / Results / What this means, metrics after the hero) — the
pilot is recreating the Acme Cinemas story.

**Web renderer** (new `document-web/`): the document grid and role table, the layout
report, and the role views composed from §7.1. **Editor** (`document-editor/`): node views
for the five roles, slash entries, forms from the specs; the hero view draws the heading
inside; section-scoped editing (section source slice, write-back, breadcrumb). **Print**
(`document-export/`): the role mapping CSS, the figure sequence for galleries (generalised
from the story chapter), metrics and FAQ print blocks, picture backgrounds via page art.
**Exports:** flattened Markdown for gallery, faq, metrics. **Catalog and templates:**
starter sections for the customer-story kind; the organization design-elements artwork (RS-14) as
hero and band backgrounds.

Overhead check: five directive names, nine attributes, two front-matter keys, one text
rule (hero under a heading). An author who writes none of it gets a document that looks
exactly like today's, laid out better.

## 8. Proposed DG order

1. **Web presentation and grid** — the engine, the role table for the existing roles, `Web`
   added to the view controls and the editor's result pane as the default, container
   queries, the layout report. Pages untouched. Continuous stays as a fallback until item 6
   is in (owner decision 2026-10-25), then it is retired.
2. **Section menu** — the bar, three levels, scroll spy, `::menu`, `menu-title`, includes,
   phone dropdown; the contents panel hidden in Web.
3. **Hero main and sub, picture backgrounds** — the variants, the heading rule, `image` on
   band/quote, the cover and chapter-opener print mapping.
4. **Metrics and FAQ** — web and print, exports.
5. **Figure expand and lightbox** — the corner affordance on every figure, the dialog with
   caption and provenance, re-rendered diagrams, the carousel for story chapters, deep links.
6. **Galleries** — three styles on the lightbox of item 5, the figure sequence in print
   (story chapter generalised), exports.
7. **Margin track** — aside, footnotes in the margin, margin callouts and captions.
8. **Section-scoped editing** — breadcrumb, section slice, write-back; later section locks
   with RS-17.
9. **Customer-story kind and pilot** — kind, template, Acme Cinemas recreation; MCP
   guide update.

No library release is on the critical path: the three composed looks of §7.2 are built in
Atlas with items 3 and 6 and upstreamed to `elabs-components` afterwards.

Items 3, 4 and 5 are independent of each other once 1 is in; 6 needs 5; 8 is independent of 2–7.

## 9. Decisions (owner, 2026-10-25)

The paper spike (`2026-10-25-paper-spike.md`) added rules R1–R10 on top of this concept;
the implementation contract (`contract.md` + `scripts/tests/fixtures/web-document-contract/`) is the authoritative
version of the grammar, the role table and the menu derivation and wins over this text where
they differ (notably: the main hero is synthesised from front matter, the chapter level is
relative, includes are menu groups, and the hero `band` sub variant is gone).


- Main hero default per kind: editorial for solution design, reference architecture and
  research; split for product description and customer story. Front matter overrides.
- The three looks the library lacks (cover hero, numbered eyebrow, expanding strip) are
  composed in Atlas from ui primitives with tokens only, generically, and upstreamed later;
  `components-marketing` is not added now.
- Strip gallery in print: default lead-wide + 2-up, adaptive to whether the sequence fits the
  page, overridable with `pages=` on the gallery.
- Web is the default presentation; the continuous view stays until Web reaches parity
  (heroes, galleries, FAQ in), then goes.
- Asides, footnotes and margin callouts print in the footnote area; a margin column later.
- The section menu lives in the document (sticky bar under the main hero), not in the app
  chrome; the top bar is untouched.
- The RS-17 lock stays document-wide; section editing is a view of the same edit.
- Strip galleries on a phone become stacked cards.
- Every picture (images, diagrams, illustrations, story steps, elements, gallery items) gets
  the hover expand button and the lightbox of §3.6; sequences open as a centred carousel
  (gallery17 pattern).

# Citations

- The organization, "Acme Cinemas Group" customer story, https://www.example.com/us/solutions/customers/customer-stories/acme-cinemas-group
- shadcnblocks, "Gallery 1 – Expanding case study cards", https://www.shadcnblocks.com/block/gallery1
- shadcnblocks, "Gallery 17 – Centered image carousel with scale effect", https://www.shadcnblocks.com/block/gallery17
- brand-ui templates (Blog Article, Customer Story, Case Studies, Developers), https://elabs-ai.com/templates/case-studies?theme=org&mode=light
- Quarto, "Article Layout", https://quarto.org/docs/authoring/article-layout.html
- Ryan Mulligan, "Layout Breakouts with CSS Grid", https://ryanmulligan.dev/blog/layout-breakouts/
- Atlas grammar: `server/managed/document-references.mjs` (directive specs), `src/managed/figures/story-figure.tsx` (story chapter), `src/managed/document-contents-panel.tsx` (contents model)
