---
type: "Research Output"
title: "Document reader concept: reading frame, outline rail, living figures and archetypes"
description: "The concept for the Web presentation of Atlas documents after the owner review of 2026-11-21: what the review measured, a benchmark of Confluence, SharePoint pages and Notion, the reader's parts with checkable numbers, the earlier decisions it reverses, and a proposed order of work packages. The interactive prototype beside this file shows the article and hub archetypes."
tags: ["research", "output", "RS-33"]
timestamp: "2026-11-22T03:48:44Z"
status: "review"
---

# Document reader concept

Date: 2026-11-21. Evidence: three hosted documents read in the Web view at 1440 by 900 and at
375 px (a whitepaper, a knowledge base built from includes, a project entry page), their measured
DOM, and the code in `src/managed/document-web/` and `src/managed/figures/`. Dark theme, the Pages
view and the PDF were not reviewed. Nothing outside this topic folder was changed; no gate was run.
The [interactive prototype](./document-reader-prototype.html) is the visual half of this paper.

## 1. The idea in one paragraph

The Web view becomes a reader, not a pane that holds a document. Three zones: an outline rail on
the left, one text edge at a reading measure, and a lane beside the text for notes, captions and
tall figures. Wide blocks (figures, tables, columns, tinted sections) span text and lane. A compact
masthead with a trust strip replaces the hero as the default opening. Every embedded figure gets
one frame, a numbered caption, its provenance and its controls. The design picks one of three
archetypes from the document's kind and content (article, reference, hub), so a whitepaper and a
project directory each read as what they are. Authors write what they write today.

## 2. What the review measured

| Aspect | Today | Source of the value |
| --- | --- | --- |
| Body line | 1024 px at 16/26, roughly 140 characters | `web-grid.css`, body and wide share one track (DG-247) |
| Text in columns, features, steps, bands | 14/26 | whitepaper blocks keep their print sizes |
| Gap between blocks | 16 px everywhere; 114 px before a chapter | grid `gap: 1rem`; page-break rule plus margin |
| Chrome above the text | 141 px of 900 | tabs, breadcrumb header, 45 px section bar |
| Opening | hero 918 px tall; its picture a 1182 by 90 streak stretched to 1024 by 448 | `document-hero.tsx`, editorial variant |
| Print artefacts | 10 page breaks drawn as 2 px green rules | `[data-slot="atlas-pagebreak"]` in the Web view |
| Diagrams | pinned left (one 82 px off centre, one 261 by 703 in a 1024 px row), no caption | `diagram-figure.tsx`: `items-start`, `framing.align` defaults to left |
| Page growth after load | +1163 px (whitepaper), +799 px (project page) | placeholder height capped at 240 px (`RESERVED_HEIGHT`) |
| Longest band | 1368 px tall, 14 px white text | `band` on the full track with long content |
| Semantics | title is a `p`, chapters start at `h3` | hero title part; Markdown `#` drawn as `h3` |

The phone view reads better than the desktop view. The measure is the main defect, not the content.

## 3. Benchmark

What the three products people will compare Atlas with give a reader today.

| | Confluence | SharePoint pages | Notion |
| --- | --- | --- | --- |
| Line length | Author picks Narrow, Wide or Max per page; a compact density toggle arrived in February 2026 | Set by the section layout the author builds, up to three columns per section | Narrow centred column by default; a Full width toggle per page |
| Layout model | Layout sections with two or three columns, placed by the author | Standard sections, and flexible sections where web parts sit on a free grid | Blocks and drag-made columns |
| In-page navigation | A table of contents macro the author inserts; a floating one is a recurring community request | A Table of Contents web part the author adds; community and marketplace parts fill the sticky-sidebar gap | A table of contents on the right that follows the scroll, on by default from two headings |
| Editorial opening | Marketplace macros supply hero headers and reading layouts | Full-width sections only on communication sites | Cover image and icon |

Three observations follow.

1. In Confluence and SharePoint the reading experience is the author's job: width, columns,
   navigation and banners are choices per page. Pages in one space therefore look different
   from each other. Atlas already decided that the design owns layout (RS-20). That is the
   stronger position; today's result just does not show it yet.
2. Notion has the best default reader of the three (narrow measure, automatic contents). It has
   no governed publication, no print layout and no figures that follow a source.
3. None of the three treats a diagram as a live, versioned part of the page. It is an image or
   a third-party embed. This is where Atlas is structurally ahead (this is my assessment, not a
   cited fact).

## 4. Where Atlas should win

| Claim | What the reader sees |
| --- | --- |
| A page nobody had to lay out | Every document has the same frame, type and rhythm; no width toggle, no column building |
| Figures that are never stale | Frame, numbered caption, "Diagram, v4, follows its source", lens switch, expand, Open in Atlas |
| Trust at a glance | Owner, publication state and version, freshness, reading time, the count of live references and whether all are current |
| One source, every output | The same text as a web page, a paged whitepaper, a PDF, Markdown and an MCP read |
| A page that knows the reader | "2 sections changed since you read this", marked in the outline |

## 5. The concept

### 5.1 Reading frame

Two material options, both in the prototype (Layout switch).

| | A. Lane (recommended) | B. Centred |
| --- | --- | --- |
| Structure | rail, text, lane; wide = text + lane | rail, centred text; wide breaks out on both sides |
| Left edges | one: every block starts on the text edge | two: the text edge and the wide edge |
| Notes, captions, tall figures | beside the text they belong to | inline, below the text |
| Balance | the rail balances the lane | the rail makes the page left-heavy |
| Cost | reverses DG-253 (no margin column) | keeps DG-253 |

Recommendation: A. It keeps the owner's one-edge rule of 2026-10-28, which B breaks, and it gives
tall diagrams and footnotes a place. The lane is not a second column of content: it is empty for
most of a document and that is fine, because the rail occupies the other side.

| Token | Value | Notes |
| --- | --- | --- |
| Rail | 248 px | sticky, own scroll |
| Text | 608 px | about 72 characters per full line at 19 px in Source Sans 3 (measured in the prototype: 64 on average including short last lines) |
| Gap | 40 px | |
| Lane | 280 px, never below 200 px | |
| Wide | text + gap + lane = 928 px | |
| Full | the document's content area, not the pane | only a cover hero uses it |
| Lane folds | document area below 960 px | lane content drops inline; wide blocks keep extending right |
| Rail folds | pane below 1040 px | becomes a Contents control in a slim bar with the current section and percent read |
| Surface | paper token for the whole reading pane | the grey ground stays on the app chrome |

### 5.2 Type and rhythm

| Role | Wide pane | Phone |
| --- | --- | --- |
| Title (`h1`) | 44/48, 600, tracking -0.02em | 32/36 |
| Dek | 21/30, muted | 19/28 |
| Lead paragraph | 22/33, strong ink | 19/28 |
| Chapter (`h2`) | 30/36, 600, numbered eyebrow 13/18 | 24/30 |
| Section (`h3`) | 22/28, 600 | 20/26 |
| Subsection (`h4`) | 17/24, 600 | same |
| Body | 19/31 | 17/28 |
| Dense blocks (features, steps, tables, directory) | 16/26, never smaller | same |
| Caption, note, provenance | 14/20 | same |
| Pull quote | 26/36 | 22/30 |

Headings use the strong ink; body uses the graphite ink. A heading never has the same colour and
weight relationship to body as a bold lead-in.

| Spacing | Value |
| --- | --- |
| Paragraph to paragraph | 20 px |
| Before a chapter | 72 px, then a hairline, 26 px, the number, the title |
| Before a section | 48 px |
| Heading to its content | 12 px |
| Around a figure, table or tinted section | 40 px above, 20 px below (caption included) |
| List item to list item | 8 px |

Page breaks, spaces and decorations authored for print draw nothing in the Web view.

### 5.3 Masthead and trust strip

The default opening is typographic: kind and topic eyebrow, title, dek, then one line of facts:
owner (avatar and name), publication state and version, updated date, reading time, "N live
references, all current" (or "1 behind its source"), and two actions (Copy link, Copy Markdown).
Below it, only when true: "2 sections changed since you read this on 3 Nov", with a link to the
first change.

Rules: the masthead is at most 400 px tall at 1440 by 900, so the lead and the first paragraph are
on the first screen. A hero picture is drawn only when its width to height ratio is at most 4 and it is
vector artwork or at least 1392 by 609 px (contract 3); otherwise the masthead stays typographic. Brand artwork
never stretches. The RS-20 hero variants remain as explicit author choices.

### 5.4 Outline rail

Replaces the section bar. Chapters are numbered; the sections of the current chapter open under it;
a 2 px line on the left fills with the reading progress; a dot marks a chapter changed since the
reader's last visit; the foot reads "55% read, 4 min left". A second tab lists the figures. The
document title is not an entry (it is in the tab and the masthead already). One canonical heading
index feeds the rail, the narrow Contents control and the anchors (RS-24 section 4 already asks for
that index).

It holds 20 chapters because only one chapter is open at a time and the rail scrolls on its own.
Section editing (RS-20 section 2) moves with it: the entry's menu carries "Edit this section".

### 5.5 Figures

One component for every picture: diagram, story, illustration, chart, image, gallery item.

| Part | Rule |
| --- | --- |
| Frame | hairline, 10 px radius, well surface, picture centred; the same for every figure |
| Size class | natural width at least the wide track: wide. Narrower: text width, centred, never upscaled above 1x for raster. Taller than wide and narrower than the lane: in the lane beside its text |
| Height | at most 70 percent of the viewport; expand shows the rest |
| Reserved space | the size in memory, else a remembered size, else a default ratio by directive (contract 2); no layout shift on a repeat visit |
| Caption | "Figure N", then the caption or the part's title; numbering per document, automatic |
| Provenance | kind, publication number when the part has one, "changed since approval" when true, Open in Atlas |
| Controls | lens switch where the part has lenses, play for a story, expand (exists) |
| Author status | "Draft, only you see this" as a badge on the frame; never in the caption position; absent for readers |

### 5.6 Bands, tinted sections and callouts

A band is a short accent: at most 480 px tall on a wide pane. Content beyond that becomes a tinted
section on the wide track: a light tint of the band's tone, body-colour text at 16/26, 12 px radius.
The design decides; the author's `band` stays as written. A stat callout is a number at 56 px with
one sentence at 20/28 between two hairlines. A pull quote is 26/36 with its attribution at 14/20.

### 5.7 Archetypes

| Archetype | Kinds | What changes |
| --- | --- | --- |
| Article | whitepaper, product description, customer story | everything above; lead paragraph; pull quotes and stats |
| Reference | solution design, reference architecture, technical specification | body 17/27, numbered headings to level 3, code and tables on the wide track, no lead |
| Hub | OKF research bundle, project entry page, any document that is mostly links | routes, directory rows, counts, shorter masthead dek |

The kind selects the archetype. A document whose blocks are mostly lists and tables of asset links
is treated as a hub whatever its kind. One optional front-matter key (`reader: article | reference
| hub`) overrides it. No other authoring change.

### 5.8 Large documents

- **Directory rows.** A list or a two-column table whose every first item is an asset link is drawn
  as rows on one template: title, purpose, status and date. Consecutive groups share the template,
  so columns line up down the page. A folder-path heading becomes a group heading with a count.
- **Routes.** A list of link chains under a heading ("reading routes") is drawn as cards.
- **Tables.** Tables with the same header in one document share one column template. A table wider
  than the wide track scrolls in its own region (RS-24 section 4).
- **Includes.** An included document's title is dropped when it repeats the heading above it, and
  an include that contributes only a heading and a list merges into its parent section. "Architecture
  / Architecture index / Files" becomes one heading.
- **Links.** In running text a link is colour and underline. The asset icon appears only in
  directory rows and reference chips, not on every inline link.

### 5.9 The end of the document

In this order: notes (footnotes), "Built from live assets" (each referenced part with kind, version
and state), the previous and next document in the folder, a colophon with the publication record.
A closing band with legal text comes after the notes.

### 5.10 Reader affordances

Heading anchors on hover (copy link to section). Footnotes in the lane beside their sentence on a
wide pane, as a popover otherwise, and always listed at the end. Reading time from the word count.
Progress in the rail. "Changed since your last visit" from the per-user view record and the history
(the data exists: `asset_views` holds each viewer's views with their revision). Atlas calls no model:
the AI path is "Copy Markdown" and the MCP read, not a summary button.

## 6. Decisions

Owner, 2026-11-21: "go for it" on the recommendations. D1 to D9 are decided as recommended. D10
was found in the live spike after that answer; the owner decided it as recommended later the same
day (page breaks hidden on the web; the Pages view and the PDF keep them).

| # | Decision | Recommendation | Reverses |
| --- | --- | --- | --- |
| D1 | Text and wide become two measures | yes | DG-247 one shared column (2026-10-28, "much wider") for text only; figures keep the width |
| D2 | Lane beside the text, or centred text | lane | DG-253 (no margin column at any width) |
| D3 | Outline rail on the left replaces the section bar | yes; the bar stays as the narrow fallback | RS-20 (sticky bar under the hero), RS-24 (40 px section bar) |
| D4 | Web body 19/31, dense blocks 16/26 minimum | yes | RS-24 and DG-285 (16/26 body, 14 px tables) |
| D5 | Paper surface for the reading pane, one figure frame | yes | none recorded |
| D6 | Typographic masthead by default, hero pictures only when the art qualifies | yes | RS-20 default hero per kind |
| D7 | Three archetypes from kind and content, one optional key | yes | none; extends RS-20's "design owns the layout" |
| D8 | Bands capped; long bands become tinted sections | yes | RS-14 full-bleed bands on the web only |
| D9 | "Changed since your last visit" | yes; the view data exists (`asset_views`, migration 041) | none |
| D10 | Page breaks draw nothing on the web; the chapter opener marks a new chapter | yes | DG-159 (owner request 2026-10-21: a green rule so a new section is easy to see) |

## 7. What stays

The role model, the directives and the role-to-print table of RS-20. The Pages view and the PDF.
The editor and the Edit and Done flow. Comments (RS-17) in their right-hand panel, which takes the
lane's place while open. Everything is composed from brand-ui components and tokens and follows the
theme (RS-20 decision); the prototype is plain HTML for judging the design only.

## 8. Acceptance numbers

| Check (1440 by 900, light and dark) | Target |
| --- | --- |
| Characters per full body line | 66 to 76 |
| Smallest running text in any block | 16 px |
| Masthead height | at most 400 px; first paragraph visible without scrolling |
| Chrome above the document | the app header only (no section bar on a wide pane) |
| Distinct left edges of blocks | 1 (option A) |
| Figures off centre or off their track | 0 |
| Figures without a number and caption line | 0 |
| Scroll height change after first paint, repeat visit | 0 px |
| Print rules drawn in Web | 0 |
| `h1` count; chapter level | 1; `h2` |
| Horizontal page scroll at 390 px | none |

## 9. Work packages

1. Reading frame and type: tracks, scale, spacing, surface, no print rules (mostly `web-grid.css`).
2. Figure system: frame, size classes, reserved aspect ratio, numbering, provenance, status badge.
3. Masthead and trust strip, heading semantics, the hero art rule.
4. Outline rail with the canonical heading index, progress, figures tab, narrow fallback.
5. Bands, tinted sections, dense block sizes, stat and quote.
6. Hub archetype: directory rows, routes, shared table template, include heading merge.
7. End of the document and reader affordances.
8. Changed since your last visit.

Allocated on 2026-11-21 as roadmap items, in delivery order: 1 is
[DG-372](../../../Roadmap/completed/DG-372-reader-frame-and-type/item.md), 3 is
[DG-373](../../../Roadmap/completed/DG-373-reader-masthead-trust-strip/item.md), 5 is
[DG-376](../../../Roadmap/completed/DG-376-reader-bands-and-dense-blocks/item.md), 2 is
[DG-374](../../../Roadmap/completed/DG-374-reader-figure-system/item.md), 4 is
[DG-375](../../../Roadmap/completed/DG-375-reader-outline-rail/item.md), 6 is
[DG-377](../../../Roadmap/completed/DG-377-reader-archetypes-and-hub/item.md), 7 is
[DG-378](../../../Roadmap/completed/DG-378-reader-end-and-affordances/item.md), 8 is
[DG-379](../../../Roadmap/completed/DG-379-reader-changed-since-last-visit/item.md). The frame and the masthead
ship together and the bands follow directly (live spike F2 and F3). Each item is bound to one of the
four contracts beside this paper ([frame and type](./2026-11-21-contract-frame-and-type.md),
[figures](./2026-11-21-contract-figures.md),
[outline and masthead](./2026-11-21-contract-outline-and-masthead.md),
[archetypes and hub](./2026-11-21-contract-archetypes-and-hub.md)) with fixtures in
`tests/fixtures/document-reader/`. DG-377 and DG-379 add hosted capabilities and carry them to MCP
in the same item; the others change presentation only.

## 10. Limits

The prototype uses sample text written for it and simplified drawings. It shows two archetypes;
the reference archetype is specified here only. The lens switch restyles a drawing and does not
load a second lens. Dark theme was rendered for one screen. Nothing was checked in the Pages view.
The competitor rows describe documented features, not a hands-on test.

# Citations

- Hosted Atlas, Web view, 2026-11-21, 1440 by 900 and 375 px: documents "Maximizing Data Value in
  the Age of AI", "Sense MCP knowledge base" and "Sales Reporting, Forecasting & Pipeline
  Monitoring"; measurements taken from the rendered DOM.
- Code: `src/managed/document-web/web-grid.css`, `web-section-menu.tsx`, `document-hero.tsx`;
  `src/managed/figures/diagram-figure.tsx`, `framed-picture.tsx`, `framing.ts`.
- Earlier decisions: [RS-20](../../RS-20-web-document-presentation-role/topic.md),
  [RS-24 design specification](../../RS-24-premium-workspace-design/outputs/design-specification.md),
  [RS-14](../../RS-14-document-designs/topic.md),
  [RS-17](../../RS-17-collaboration-comments-history-reviews-views/topic.md).
- Atlassian Community, "New feature: Compact Mode and Max Width", February 2026 (page width Narrow,
  Wide, Max; compact density): https://community.atlassian.com/forums/Confluence-articles/New-feature-Compact-Mode-and-Max-Width-to-support-information/ba-p/3190468
- Atlassian Community, "Five native ways to make a Confluence page look modern" (layout columns,
  table of contents macro, marketplace hero and reading layouts): https://community.atlassian.com/forums/discussion/3283354/five-native-ways-to-make-a-confluence-page-look-modern-and-where-macros-fit
- Atlassian Community, "Confluence page full width global setting, pros and cons?" (waiting for a
  floating table of contents): https://community.atlassian.com/t5/Confluence-questions/Confluence-page-full-width-global-setting-pros-and-cons/qaq-p/2922746
- Microsoft Support, "Add sections and columns on a SharePoint modern page" (up to three columns,
  full-width sections on communication sites only, collapsible sections): https://support.microsoft.com/en-us/topic/fc491eb4-f733-4825-8fe2-e1ed80bd0899
- Microsoft SharePoint Blog, "Introducing flexible sections in SharePoint Pages and News", February
  2025: https://techcommunity.microsoft.com/blog/spblog/introducing-flexible-sections-in-sharepoint-pages-and-news/4170031
- Microsoft Support, "Create a table of contents on a modern page in SharePoint": https://support.microsoft.com/en-gb/office/create-a-table-of-contents-on-a-modern-page-in-sharepoint-6513cb9e-565c-4ea8-bd4b-6349e246ea81
  A third-party post of July 2026 still describes SharePoint as having no built-in table of contents,
  so availability may differ by tenant: https://www.wikitransformationproject.com/blog/2026/07/09/wikipakk-table-of-contents-web-part/
- Notion Help, "Format your page" (table of contents on the right by default from two headings):
  https://www.notion.com/help/columns-headings-and-dividers
- Sparxno, "Notion Full Width Layout" (default centred narrow column, Full width per page):
  https://sparxno.com/blog/notion-full-width-layout
