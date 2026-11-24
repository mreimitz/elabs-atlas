---
type: "Research Output"
title: "Whitepaper look — gap analysis and proposed items"
description: "Research output of RS-14: what Atlas documents already match of the organization whitepaper sample, the gaps grouped by what has to be built (document designs and print styles, content blocks beyond DG-162, a design-element section of the catalog, full bleed in the page engine, templates and footnotes), the options compared where a choice exists, two spike plans, and the proposed roadmap items in delivery order."
tags: ["research", "RS-14"]
timestamp: "2026-11-24T06:16:16Z"
status: "draft"
---

# Whitepaper look — gap analysis and proposed items

The sample is described page by page in
[the sample note](../notes/2026-10-18-org-whitepaper-sample.md). The owner has the artwork
as files (2026-10-18). This output compares the sample with what Atlas documents do today
(grammar, print pipeline, paged view, planned items) and proposes the items that close the
gaps.

## 1. What already matches

- A4 paged pipeline in the browser with page numbers, a running header and footer and a
  contents page with page numbers (DG-141, [print.css](../../../../src/managed/document-export/print.css),
  [paged-layout.ts](../../../../src/managed/document-export/paged-layout.ts)); the same pages on
  screen in the paged view with zoom (DG-163, [paged-view.tsx](../../../../src/managed/paged-view.tsx)).
- `::pagebreak` and the `:::columns` / `:::column` grid (DG-159): a figure beside text, swapped
  sides per section, works today.
- A cover with the organization mark, a customer logo, the title and the front-matter fields
  ([print-view.tsx](../../../../src/managed/document-export/print-view.tsx)).
- Figures: `::diagram`, `::story`, `::element`, `::image` drawn as SVG; `:::internal` dropped
  for customer audiences; `:::guidance` for templates.
- Document kinds with four named export styles (`customer-cover`, `customer-brochure`,
  `internal-reference`, `internal-report`) in
  [document-kinds.mjs](../../../../server/managed/document-kinds.mjs); today all four print the
  one plain layout.
- Templates in Public/Templates with `{{placeholders}}` (DG-140).
- Inter as the font, the brand colour tokens of
  [@elabs-ai/components-tokens](../../../../package.json), two app themes.
- 552 `org-generic` line icons in public/icons/org-generic (in the source repository):
  the same drawing style as the sample's feature icons.
- Planned: hero, chart and data table blocks (DG-162); block assets with deep links and MCP
  (DG-165); the Media folder (DG-157).

## 2. Gaps

### 2.1 Document designs and print styles (no new assets needed)

| Gap | Sample | Today |
| --- | --- | --- |
| No design concept: every kind prints the same plain layout | one consistent branded look | one layout, export styles are names only |
| Cover | type label, category eyebrow with rule, green title, grey subtitle, artwork, `example.com` | logo, title, field list |
| Running header and footer | nothing on top; bottom right `title \| n` with a hairline | title centred top, number centred bottom |
| Headings and inline styles | green H2, uppercase tracked navy H3, green bullets, bold navy emphasis, underlined navy links | the app's prose styles |
| Lead paragraph | large light intro text | none |
| Numbered-circle lists, optionally in two columns | pages 6 and 7 | plain ordered lists |
| Table | green header band, bold navy first column, centred cells, hairline rows | the app's table |
| Chapter openers | H2 keeps with its first lines; some sections start a page | `break-after: avoid` on headings only |
| Flowing text columns (page 2) | text flows from column 1 into 2 | only the grid columns (a column never flows into the next) |
| Footnotes | superscript references, notes at the page bottom | GFM footnotes parse in the editor; the preview and the PDF do not place them at the page bottom (to verify) |

Design choice, two options:

- (a) **A design per export style.** The kind's export style names the design; no new front
  matter. Simple, but a solution design for a customer could never take the brochure look, and a
  whitepaper would need its own kind.
- (b) **A design per document, defaulting from the kind.** Front matter `design:` (optional)
  names a design; absent, the kind's export style chooses one; a document without a kind gets
  the plain design. Templates set it. Recommended: it costs one optional field and keeps (a)'s
  behaviour as the default.

New optional front-matter fields the covers use: `type` (the label, "Whitepaper"), `category`
(the eyebrow), `subtitle`. A design is a data module (name, label, print CSS, cover component,
running boxes, placement rules for artwork) under `src/managed/document-export/designs/`;
the paged view and the PDF read the same design, so parity holds.

### 2.2 Content blocks beyond DG-162

DG-162 plans `:::hero`, `:::chart`, `:::datatable`. The sample needs as well:

| Block | Form |
| --- | --- |
| `:::callout{icon="…" tone="teal"}` | icon (a `org-generic` icon) beside large tinted text |
| `:::quote{by="…" role="…" tone="light\|dark"}` | large green quotation marks, bold quote text, attribution beside a rule; `dark` prints as a full-bleed band |
| `:::features{columns="2"}` with `:::feature{icon="…" title="…"}` items | icon, bold heading, text, in a 1 to 2 column grid; also the icon-left list of page 12 (`layout="list"`) |
| `:::steps{columns="2"}` | an ordered list drawn with circle numbers, in one or two columns |
| `:::band{tone="dark" page="true"}` | a full-bleed colour section with white text; `page` makes it a whole page (page 6, the closing band) |
| `frame="card"` on `::diagram` and `::image` | the white rounded card with a shadow |
| `:::lead` | the large light intro paragraph |
| `:::cta{title="…" href="…" label="…"}` | the navy box with an outlined button; marketing only, optional |

Each follows the DG-162 pattern: grammar entry in
[document-references.mjs](../../../../server/managed/document-references.mjs), an editor view
with a form ([directive-views.tsx](../../../../src/document-editor/views/directive-views.tsx)),
the preview, the published viewer and the PDF. Icons come from the existing icon set, so a
feature grid needs no new assets. Whether these are block assets (DG-165) or plain directives:
they hold only text and a few attributes, so they stay plain directives in the body; DG-165's
asset model is for blocks with a definition of their own (charts, tables).

### 2.3 Design elements in the catalog

The owner's suggestion (2026-10-18): a catalog section of the organization design elements for the artwork
document templates reference. Today the catalog is vendor icons plus hand-written node parts
([catalog/README.md](../../../../catalog/README.md)). Needed:

- A `design/` family of decorative assets as SVG (streaks, data lines, swooshes, backgrounds;
  illustrations later) with metadata per asset: `name`, `description`, `family`, `anchor`
  (which page corner or edge it sits at), `bleed` (whether it runs off the page), `size`
  (as a fraction of the page width), `tone` (light or dark pages), `source`, `curated`.
  Stored like icons (files under `public/icons/design/` plus `catalog/design.yaml`), because
  they are brand assets, not versioned content: no pinning, no revisions, no permissions beyond
  the catalog's.
- Served by the catalog API and the hosted catalog page (browse, preview on a page thumbnail),
  searchable through the MCP catalog tools, referenced as `design/<slug>`.
- Two ways to place one: a design's placement rules (cover art, chapter openers, every nth
  body page, the closing band) and an explicit `::decoration{ref="design/streak-right" at="top-right"}`
  for one page. Rules give the sample's rhythm without the author placing anything.
- Source: the owner's artwork files. Raster originals are vectorised or kept as PNG at print
  resolution; the file size goes into the catalog entry and the PDF's download size statement.

### 2.4 Full bleed in the page engine (technical risk)

Everything inside the `@page` margins is routine; bands and artwork that reach the page edge
are not, in Paged.js 0.4.3 and in Chrome's Save as PDF. Two options to spike:

- (a) **Named pages.** A band gets `page: band` and `@page band { margin: 0 }`; the band's
  content carries the margins itself; a band that starts mid-page splits the page into a
  normal page and a band page (the sample's page 2 is a band page with body text under it, so
  the band page must also hold normal content with normal margins below the band).
- (b) **Page-margin boxes.** The band's colour and the artwork are painted into the margin
  boxes (`@top-left-corner` to `@bottom-right-corner`) through variables set per page, as the
  page label is today; the content stays inside the margins and the band's colour is the
  union of a margin-box fill and a content-box fill. No page splitting, but the sixteen boxes
  are small and the artwork would be cut at their edges.

Spike plan (one day): one fixture document with a top band, a whole dark page, a bottom quote
band and three artwork placements; lay it out with both options; compare in the paged view and
in a Chrome PDF; measure Paged.js time. Decide by which keeps the body flow intact and prints
without white edges.

### 2.5 Flowing text columns and footnotes (technical risk, smaller)

- CSS `column-count: 2` inside a page under Paged.js: a spike with the page-2 text; if a column
  breaks across pages wrongly, flowing columns are offered as a block (`:::flow{columns="2"}`)
  that keeps to one page (`break-inside: avoid`), which the sample's usage allows.
- Footnotes: verify that the preview renders GFM footnotes at all; Paged.js supports
  `float: footnote` with limits (no footnote across pages). Offer page-bottom footnotes in the
  PDF and the paged view; the continuous view lists them at the end.

### 2.6 Templates, diagrams

- A "Whitepaper" template in Public/Templates with the design set, the cover fields as
  placeholders, a lead band, section guidance, and the "About the organization" closing band as text.
- The sample's diagrams are line-art marketecture drawings. Atlas's marketecture kind drawn
  with `org-generic` icons in a card frame comes close; matching the stroke style is DG-164's
  tool set, outside this research.

## 3. Proposed items (delivery order)

1. **DG — Document designs and print styles** (gap 2.1): the design module, `design:` front
   matter defaulting from the export style, the fields `type`, `category`, `subtitle`, the
   branded cover, running boxes, heading, list, table and lead styles, chapter openers; the
   paged view and the PDF read the same design; a Whitepaper design and the plain design.
   Gates: unit tests of the design choice and cover fields, print probe pages for each design,
   hosted walk.
2. **DG-162 extended, or a sibling item — Document blocks for the whitepaper look** (gap 2.2):
   callout, quote, features/feature, steps, band, lead, card frame, cta.
3. **Spike — full bleed and flowing columns** (gaps 2.4 and 2.5): a dated finding under
   `docs/findings/` with the measured result and the chosen option. Blocks the next item.
4. **DG — Design elements in the catalog and artwork placement** (gap 2.3): the `design/`
   family, catalog API and page, MCP search, `::decoration`, placement rules in designs, the
   owner's artwork filed and curated.
5. **DG — Whitepaper template and footnotes** (gaps 2.5 and 2.6).

Item 1 gives most of the look with no asset dependency; items 2 and 3 can run in parallel with
it in separate sessions; item 4 waits for the spike.

## 4. Open decisions for the owner

- Design per document with the kind as default (option b of §2.1) — recommended.
- Whether `:::cta` is wanted at all (marketing only).
- Page size: the sample is A4, Atlas prints A4; US Letter is not planned.

# Citations

- [Sample whitepaper, page by page](../notes/2026-10-18-org-whitepaper-sample.md).
- [docs/managed-platform-contract.md](../../../../docs/managed-platform-contract.md): the body grammar (DG-137), structure directives (DG-159), document exports (DG-141).
- [print.css](../../../../src/managed/document-export/print.css), [print-view.tsx](../../../../src/managed/document-export/print-view.tsx), [paged-layout.ts](../../../../src/managed/document-export/paged-layout.ts), [paged-view.tsx](../../../../src/managed/paged-view.tsx).
- [document-kinds.mjs](../../../../server/managed/document-kinds.mjs): the export styles.
- [catalog/README.md](../../../../catalog/README.md), public/icons/org-generic (in the source repository).
- [DG-162](../../../Roadmap/completed/DG-162-brand-ui-blocks-hero/item.md), [DG-165](../../../Roadmap/completed/DG-165-document-block-assets-folder/item.md), [DG-164](../../../Roadmap/DG-164-diagram-tool-set-for/item.md), [RS-12 concept](../../RS-12-visual-document-editor/outputs/2026-10-17-visual-editor-concept.md).
