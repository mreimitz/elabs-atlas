---
type: "Research Output"
title: "Web document presentation: implementation contract"
description: "RS-20 contract for the implementing sessions: the exact grammar additions (SPECS entries, attributes, diagnostics), the parser rules, the front-matter keys, the menu derivation, the role-to-track and print tables as data, the lightbox and section-editing contracts, and the fixtures in scripts/tests/fixtures/web-document-contract/ that every DG item is tested against."
tags: ["research", "RS-20"]
timestamp: "2026-10-30T09:00:00Z"
status: "draft"
---

# Web document presentation: implementation contract

Status: contract written 2026-10-25 from the concept (§1–§9 there) and the paper spike
(rules R1–R10). This file and `scripts/tests/fixtures/web-document-contract/` are the source of truth for DG-1…DG-9;
where the concept and this file disagree, this file wins. Nothing here is implemented.

Conventions: `::name` is a leaf, `:::name … :::` a container, as in
`server/managed/document-references.mjs` (the grammar module; "SPECS" below means its
`SPECS` object). Diagnostic codes are the module's existing codes unless marked *new*.

## 1. Grammar additions (SPECS)

Add these entries. Key order is the editor's form order. `enums` lists exact string values;
anything else is `not-in-enum` (error). An unknown key is `unknown-prop` (error). A missing
required key is `missing-prop` (error).

```js
gallery: {
  keys: ["style", "columns", "caption", "pages", "internal"],
  required: [],
  containerOnly: true,
  enums: {
    style: ["grid", "feature", "strip"],      // absent: grid
    columns: ["2", "3", "4"],                  // grid only; absent: 3
    pages: ["sheet", "sequence", "feature"],   // absent: adaptive by style (§7)
  },
  // Body: only ::image, ::diagram, ::story, ::element leaves (and blank lines).
  // Any other block inside: wrong-type (error) on that line. A ::story without
  // `step` contributes one item per step at render time (no grammar effect).
  children: ["image", "diagram", "story", "element"],   // new spec field
},
faq: {
  keys: ["style", "columns", "internal"],
  required: [],
  containerOnly: true,
  enums: { style: ["accordion", "list"], columns: ["1", "2"] },
  // Body: Markdown. Every heading (any level) inside opens an item; text until the
  // next heading is the answer. A faq with no heading: wrong-type (warning), drawn
  // as plain Markdown. Headings inside a faq never get a menu entry (§4) but DO
  // keep/get `{#id}` ids (addHeadingIds treats them as headings).
},
metrics: {
  keys: ["columns", "tone", "internal"],
  required: [],
  containerOnly: true,
  raw: true,
  enums: { columns: ["2", "3", "4"], tone: ["card", "rule"] },  // absent: card
  // Body: CSV like chart/datatable: header `value,label,note` (note optional),
  // then one record per tile; parseBlockCsv applies (empty, no-data, ragged,
  // empty-name problems as for datatable). Max 8 records; more: ragged.
},
aside: {
  keys: ["size", "internal"],
  required: [],
  containerOnly: true,
  enums: { size: SIZES },
  // Body: Markdown; at most one ::image leaf (a second one: wrong-type). Soft cap:
  // > 90 words → "long-aside" (warning, new code): it is still drawn. An aside is a
  // side note drawn in the text column at every width; there is no margin track
  // (owner decision 2026-10-29, DG-253).
},
menu: {
  keys: ["title", "hide"],
  required: [],
  leafOnly: true,
  enums: { hide: ["true", "false"] },
  // Must stand directly under a heading (blank lines allowed between): otherwise
  // "stray-menu" (warning, new code) and it is ignored. title: 1–60 characters
  // (else `unknown-prop`-style value error: code "bad-value", new). At least one of
  // title/hide: else missing-prop.
},
```

Attribute additions on existing entries (append to `keys`, extend `enums`):

| Entry | New keys | Enums | Notes |
|---|---|---|---|
| `hero` | `variant`, `image`, `tone`, `align` | `variant: ["editorial","split","cover","plain"]`, `tone: ["light","dark","teal"]`, `align: ["left","right"]` | `title` becomes optional (was required) because of the heading rule (§2). `image` takes `asset:<uuid>` or `ws/<uuid>` (IMAGE_SRC); the body's picture line still works and wins when both are present. `plain` is valid only for a sub hero; `cover`, `editorial`, `split` for a main hero and `split` also for a sub hero; a mismatch is "bad-value" (warning) and falls back to the position's default. The `band` sub variant does not exist (spike R9). |
| `band` | `image` | — | background picture (IMAGE_SRC); `tone` becomes the overlay. |
| `quote` | `image` | — | only with `tone=dark`; otherwise unknown-prop. |
| `image` | `background` | `["true","false"]` | valid only directly inside `band` or `hero` (else unknown-prop); the picture becomes the parent's fill, not a figure. |
| `callout` | `placement` | `["inline","margin"]` | absent: inline. `margin` draws the callout as a side note in the text column; there is no margin track (owner decision 2026-10-29). |

Front matter (`document-kinds.mjs`, `frontMatterDiagnostics`): two optional keys on every
kind — `menu-title` (string, 1–60, else `bad-value`) and `hero` (one of the main-hero
variants, else `not-in-enum`). The `customer-story` kind (new; fields `title`, `customer`,
`industry`, AUDIENCE; sections Summary / Challenge / Approach / Results / What this means /
Questions; `heroDefault: "split"`) and a `heroDefault` field on every kind:
`solution-design`, `reference-architecture`, `research` → `editorial`; `product-description`,
`customer-story` → `split`. `blank` → `editorial`.

Budget: new directives count toward `MAX_DIRECTIVES` like any other; none is an embed, so
none counts toward the embed budget. Items inside a gallery are embeds as before.

## 2. Parser rules (beyond SPECS)

- **P1 Hero takes its heading.** A `:::hero` container whose previous non-blank block is a
  heading *is that heading's hero*: the body model records `heroOf: <headingIndex>` on the
  directive and `hero: <directiveIndex>` on the heading. A `:::hero` that is the first block
  of the body (only blank lines, `::decoration` or front matter before it) is the **main
  hero**: `heroOf: "document"`. Any other `:::hero` is standalone and needs `title`
  (else missing-prop, as today). Exactly one main hero; a second one is "second-hero"
  (warning, new code) and is drawn standalone.
- **P2 Synthesised main hero.** When no main hero exists, the body model carries
  `heroSynthesised: true`; the renderer builds the main hero from front matter (title,
  subtitle, category|kind label, customer, author, version, updatedAt) with the kind's
  `heroDefault` or the front matter `hero`.
- **P3 Opening band merges (spike R2).** A `:::band` that is the first block after the main
  hero (or first block overall when the hero is synthesised) and contains a `:::lead` is
  marked `heroDek: true`; its lead becomes the hero's dek, its tone colours a cover/split
  hero, and the remaining band content follows the hero as a normal band (or nothing).
- **P4 Band with a heading (spike R9).** A `:::band` whose first child block is a heading is
  marked `opener: true`; the heading keeps its menu entry; the renderer draws the band as a
  chapter opener.
- **P5 FAQ headings** (§1) get ids but are flagged `inFaq: true` in the heading list. A
  heading inside a `band` is flagged `inBand: true` (fixture 01).
- **P6 Menu leaf binding.** `::menu` binds to the nearest preceding heading with only blank
  lines between; the heading records `menu: { title?, hide? }`.
- **P7 Gallery items.** A `::story{ref}` without `step` inside a gallery is one directive in
  the text but expands to N items at render; the body model records `expands: "steps"`.

The body model (`documentBodyModel`) exposes `headings[]` with `{ level, text, id,
index, hero?, menu?, inFaq?, inBand? }` and `structure[]` as today plus the new names.

## 3. Front-matter-to-hero and chapter level

```
chapterLevel(body)  = min heading level in the body, ignoring headings inside faq, hero,
                      quote, callout, feature, column of a `columns` that holds only a figure
                      → in practice h1 or h2
sectionLevel        = chapterLevel + 1
hidden              = any deeper level, and every heading with inFaq
```

(spike R4). For an included document the levels are computed on its own body.

**Menu title rule (decision 2026-10-28, DG-248).** For the section menu only: a heading that is
the body's first block (only blank lines before it) and the only top-level heading at
`chapterLevel` is the document's title. It is no menu entry, and the menu's chapter level is one
below it. Why: existing documents open with one `# Title` over `##` chapters, and the literal
rule gave them a bar with one entry while their `###` sections were unreachable; the menu must
reach everything the contents panel lists. Included documents keep the literal levels (R10),
and the page draws the title heading and the heroes as before.

## 4. Menu derivation

Input: the document body model, resolved includes (with their body models), front matter.
Output: an ordered tree, max depth 3.

```
root        = { title: fm["menu-title"] ?? fm.title, target: top }
groups      = for each top-level block in order:
                heading at chapterLevel           → { title: menu.title ?? text, id, sections: [...] }
                include (whole document)          → { title: include.title ?? part.title, id: include anchor,
                                                      sections: part's own chapter-level headings }   (spike R10)
                include (section/part), anything else → nothing
sections    = headings at sectionLevel under that chapter (or the include's chapter level), in order
hidden      = menu.hide=true removes the entry and its children; restricted/unresolved parts give no group
overflow    = the bar shows groups 1..N where N fits (never wraps); the rest go under "More";
              the phone tree shows all
active      = scroll spy on the section ids (TableOfContents `activeId`/`onActiveChange`), chapter follows section
```

Entries never come from: faq headings, hero titles, figure/card titles, headings inside
`internal` or `guidance`, h4 and deeper.

The root's title is `menu-title`, else the front matter `title`, else the title heading of the
§3 menu title rule, else the page's name; with that rule, `chapterLevel` above reads as the
menu's chapter level (decision 2026-10-28).

## 5. Role → track table (web) — data

The engine reads this table; nothing else names a track. `body | wide | full`. The `margin`
values below stay in the data, but the margin track is never present, at any width (owner
decision 2026-10-29, DG-253): every block the table sends to `margin` takes the inline fallback,
`body` with the rule `fallback`, and is drawn as a note in the text column.

```json
{
  "paragraph": "body", "heading": "body", "list": "body", "blockquote": "body", "thematicBreak": "body",
  "code": "body", "lead": "body", "callout": "body", "callout[placement=margin]": "margin",
  "steps": "wide", "steps[columns=1]": "body",
  "features": "wide", "features[columns=1]": "body",
  "quote": "body", "quote[tone=dark]": "full",
  "cta": "body", "columns": "wide", "metrics": "wide",
  "table": "body", "table[cols>=4 || avgCell>60]": "wide",
  "chart": "body", "chart[series>2 || categories>8]": "wide",
  "datatable": "body", "datatable[cols>5]": "wide",
  "image": "wide", "image[portrait]": "body", "diagram": "wide", "story": "wide", "element": "wide",
  "catalog": "body", "include": "inherit",
  "gallery": "wide", "gallery[style=strip]@wide": "full",
  "band": "full", "band[opener]": "full",
  "hero[main,editorial]": "wide", "hero[main,split]": "full", "hero[main,cover]": "full",
  "hero[sub,split]": "wide", "hero[sub,plain]": "body",
  "aside": "margin", "footnotes": "margin", "figcaption[of wide]": "margin",
  "pagebreak": "none", "space": "body", "decoration": "none", "decoration[inside full]": "positioned",
  "decoration[at=behind-next]": "backdrop-of-next"
}
```

`@wide` = only when the container is at or above the `wide` breakpoint (§6). `inherit` =
the included body is laid out by the same table. A `margin` placement always falls back to
`body` (`fallback`): the margin track is never present (owner decision 2026-10-29).
A metrics row stays on `wide`, the one column every block shares, at every width (owner
decision 2026-10-30, DG-255, "Line up with text"): the row `"metrics[columns=4]@wide": "full"`
is gone, and a metrics row that a container or a rule places on `full` still keeps the body's
left and right edges, as a strip gallery does (DG-252).
Author `width`/`align` on figures apply inside the assigned track (an `align=full` figure
takes the `full` track, as today's print).

Rhythm rules, applied after assignment, in order:
1. Two adjacent breakouts (`wide`/`full`) get one extra gap step between them.
2. The third consecutive `wide`/`full` block with no `body` block between is demoted one
   track (`full`→`wide`, `wide`→`body`), except figures inside a gallery or a band.
3. Retired (owner decision 2026-10-29, DG-253): it pushed overlapping `margin` items down.
   With no margin track nothing can overlap, so R3 never fires; the number stays reserved.
4. Stacked `columns` put a figure-only column first (spike R5).

Every assignment and every rule firing is written to the layout report:
`{ block: index, role, track, rule: "table" | "R1".."R4" | "fallback" }`.

Clarifications (DG-247, 2026-10-26, read from fixtures 05 and 07, which win over this prose):

- `avgCell` is the mean, over a table's content columns (every column but the first, the row
  labels, when it has two or more), of each column's longest cell in characters. `series` of a
  chart is its CSV columns less one; `categories` its rows.
- `rule` of an assignment is `table`, or `table[<facts>]` naming the measured facts when a fact
  comparison (`>`, `<`) chose the key, e.g. `table[avgCell>60]`; an attribute or a mark
  (`inside full`, `opener`) gives plain `table`. A block the table has no key for, and every
  margin block (there is no margin track), is `fallback`.
- R2 also leaves in place a gallery and a `table`, `chart` or `datatable` that is wide for its
  content (its rule starts `table[`); the report entry says `exempt: true`. When R1 and R2 fire
  on the same block, both are reported and R2 stays the block's rule.
- The report names a block by its id: `name#n`, counting each directive name in document order
  and then each Markdown node type, or `heading <id>` for a heading with an id. Children of a
  full-track container are placed and reported with the mark `inside full`; rhythm runs over
  the top-level blocks only.

## 6. Engine geometry

Container-query based (the document root is `container-type: inline-size`):

```
--gutter: clamp(1rem, 4cqw, 2.5rem)
grid-template-columns:
  [full-start]  minmax(var(--gutter), 1fr)
  [wide-start]  minmax(0, 12cqw)
  [body-start]  min(68ch, 100% - 2*var(--gutter)) [body-end]
                minmax(0, 12cqw) [wide-end]
                minmax(var(--gutter), 1fr) [full-end]
margin track: never present, at any width (owner decision 2026-10-29, DG-253). Every
  Web block shares the body's left and right edges, or the wide track's; only full-bleed
  band fills run past them.
breakpoints (container): phone < 40rem (columns stack, strip = cards), wide ≥ 64rem
```

Full-track containers (`band`, `hero`) use `grid-template-columns: subgrid` on the same
named lines so their children take the same tracks (spike R7). Type and space from the
tokens' fluid scale; `text-wrap: pretty` on paragraphs; the measure is 68ch. No `@media`
queries anywhere in the engine. Paged.js never loads this stylesheet.

## 7. Print mapping — data

```json
{
  "hero[main,*]": "cover (design)", "hero[sub,split]": "picture at print width beside the heading",
  "hero[sub,plain]": "numbered eyebrow above the heading",
  "band[opener]": "band page=true", "band[image]": "band with the picture as page art",
  "gallery[style=grid]": "sheet", "gallery[style=feature]": "feature", "gallery[style=strip]": "adaptive",
  "gallery[pages=X]": "X",
  "faq": "Q/A list; two columns when columns=2", "metrics": "stat tile row at print width",
  "footnotes": "footnote area", "aside|callout[margin]": "text column",
  "track:wide": "print area (~170mm)", "track:full": "bleed", "track:body": "text column"
}
```

Figure sequence forms: `sheet` = 2-up figures, captions under each, row breaks as needed;
`feature` = first figure at print width, the rest 2-up; `sequence` = one figure per page.
`adaptive` (strip default): try `feature`; if any figure's laid-out height exceeds 55% of
the page content height, use `sequence` (measured in the Paged.js `afterPageLayout` pass,
as page labels are today).

Footnotes keep the page's footnote area (owner decision 2026-10-29, DG-253). An aside and a
margin callout sit on the body track and print in the text column, where they stand.

## 8. Lightbox contract

- Every figure root (`framed-picture.tsx`) exposes `data-figure-id` (the directive's heading
  id scheme: `f-<decimal index>` unless the directive carries `id`) and the expand control
  (`IconButton` `Maximize2`, `aria-label` "Expand"), hidden until `:hover`/`:focus-within`
  on wide pointers, always shown on coarse pointers.
- `FigureLightbox` opens an `ExpandDialog` with: the figure re-rendered through
  `render-figure.tsx` at the dialog's size (diagrams/illustrations vector, lens and look
  attributes kept; story steps with camera, dim and callouts); title + caption + provenance
  under it; `actions` = *Open in Atlas* when the figure is a reference.
- Sequence: the gallery's items, or the story chapter's steps; otherwise a single slide.
  `Carousel` with `CarouselDots`, loop, keyboard arrows, swipe; scale/opacity from
  `useCarouselPosition`. Figures of different sections never share a sequence.
- Address: opening writes `&figure=<id>` to the hash; loading a document with it opens the
  lightbox on that figure after the figure's part resolved. Escape/backdrop closes and
  clears it. Nothing renders in print.

## 9. Section-scoped editing contract

- A section = a heading at chapter or section level through the line before the next heading
  of the same or higher level (or the end of the body / the enclosing include boundary).
  Boundaries are heading ids; `addHeadingIds` runs before a section edit so every boundary
  has one.
- The editor receives the slice; every settled change is written back by replacing exactly
  that slice in the full text (byte ranges recomputed after each write-back from the ids,
  never cached). Front matter is read-only in a section edit.
- Breadcrumb *Document › Chapter › Section*; *Edit whole document* restores the full editor
  with the caret on the same heading. The RS-17 lock is taken on the document, as today.

## 10. Fixtures

`scripts/tests/fixtures/web-document-contract/` holds pairs `NN-name.md` (input) and `NN-name.expected.json` (what the
body model, the menu derivation and the layout table must give). The implementer writes a
single adapter test (`scripts/tests/web-document-contract.test.mjs`) that parses each `.md`
with `parseDocumentBody`, derives the menu and the tracks, and deep-compares the keys the
`.expected.json` names (keys absent from the expectation are not compared). A fixture is
never edited to make a test pass; the contract is.

| Fixture | Covers |
|---|---|
| 01-roles-parse | the five new directives and new attributes parse without diagnostics |
| 02-roles-diagnostics | each new error/warning with its code and the offending token |
| 03-hero-heading-rule | P1/P2: main hero, sub hero under a heading, standalone, second-hero |
| 04-menu-levels | R4/R10 chapter level relative, includes as groups, hide/rename, faq hidden |
| 05-tracks-whitepaper | the role table over a cut-down document W (bands, columns, decorations, tables) |
| 06-gallery-sequences | gallery items, story expansion, lightbox sequence membership, print form |
| 07-rhythm | the four rhythm rules on a crafted sequence of breakouts |

# Citations

- `server/managed/document-references.mjs` (SPECS, diagnostics table, `parseHeroBody`, `parseBlockCsv`), `server/managed/document-kinds.mjs`, `scripts/tests/managed-document-references.test.mjs` (test conventions)
- RS-20 concept and paper spike outputs (same folder)
- brand-ui CLI `docs` output for `ExpandDialog`, `Carousel`, `TableOfContents`, `NavigationMenu`, `Image`, `MetricCard`
