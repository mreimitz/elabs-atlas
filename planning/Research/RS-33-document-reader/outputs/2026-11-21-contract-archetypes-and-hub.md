---
type: "Research Output"
title: "Contract 4: archetypes, hub blocks, bands and the end of the document"
description: "The binding rules for choosing a document's archetype, detecting and drawing directory and routes blocks, sharing a table template, merging include headings, capping bands, and ordering the end of the document, with the measured numbers behind each threshold."
tags: ["research", "output", "RS-33"]
timestamp: "2026-11-21T12:10:00Z"
status: "review"
---

# Contract 4: archetypes, hub blocks, bands and the end of the document

Binding for the blocks item, the hub item and the end-of-document item. Decisions D7 and D8.
Fixtures: `tests/fixtures/document-reader/archetypes/` and `bands/`. Reference rules:
`scripts/spikes/rs33/fixtures/gen.mjs` (`archetypeOf`, `bandForm`).

## 1. Archetype

`archetypeOf`; cases in `archetype.cases.json`, three of them with the numbers measured on hosted
documents.

1. The front matter's `reader` key, when it is `article`, `reference` or `hub`. Any other value is
   ignored with a diagnostic.
2. Otherwise `hub` when the document holds at least 3 directory blocks (section 2), its includes
   counted. Measured: whitepaper 0, knowledge base 6, project page 13.
3. Otherwise by kind: `product-description` and `customer-story` are articles; `solution-design`,
   `reference-architecture`, `release-notes` and `research` are references.
4. Otherwise `article`.

The archetype is a `data-archetype` attribute on the Web container. It changes presentation only.

| | Article | Reference | Hub |
| --- | --- | --- | --- |
| Body | 19/31 | 17/27 | 19/31 |
| Lead paragraph | yes | no | yes |
| Heading numbers | chapters | chapters and sections (`2.1`) | chapters |
| Directory and routes | drawn when present | drawn when present | drawn; include headings merged (section 4) |

`reader` is the only new authored key. It is documented in `docs/authoring-capabilities.md`, the
document guide the MCP serves, and the kind templates leave it out.

## 2. Directory and routes

Detection reads the parsed block, in every archetype. Fixture: `directory.md` and
`directory.expected.json`.

| Form | A block is one when | Drawn as |
| --- | --- | --- |
| Directory | a list of at least 2 items in which every item starts with one asset link (`ws/` reference), or a two-column table in which every body row's first cell is exactly one asset link | rows on the wide track: title (the link), purpose (the rest of the item or the second cell), meta (the asset's state and the date of its latest revision) |
| Routes | a list in which every item is a bold label, a colon, and at least two asset links joined by arrows | cards on the wide track: label, "N documents", the first link as the card's target, the chain inside |
| Neither | anything else, including a list with one plain item or a table with three columns | as today |

Every directory block of a document uses one column template (`minmax(0, 5fr) minmax(0, 7fr)
132px`), so titles and purposes line up down the page (measured today: first columns from 104 to
516 px across 13 tables). The heading above a directory block shows the row count. Heading text is
never rewritten. A link the reader may not open keeps its text and is not a link.

Other tables: tables in one document whose header cells are equal share one column template
computed from the widest content of each column across them. A table wider than its track scrolls
in its own region.

In running text a link is colour and underline. The asset icon is drawn in directory rows and
reference chips only.

## 3. Bands

`bandForm`; cases in `band-form.cases.json`. A band with more than 120 words is drawn as a tinted
section on the wide track: a light tint of the band's tone, body-colour text at 16/26, 12 px
radius, its children on the text and wide tracks inside it. The opening band and a band that opens
with a heading keep the band form. The author's `band` is unchanged and prints as today. The
reviewed 1368 px band (a figure, a paragraph and ten steps, well over 120 words) becomes a tinted
section.

Dense blocks never go below 16/26 (contract 1). A stat callout is a number at 56 px with one
sentence at 20/28 between two hairlines. A pull quote is 26/36 with its attribution at 14/20.

## 4. Include headings

Fixture: `include-headings.md` and `include-headings.expected.json`.

- **M1, every archetype.** An include that stands directly under a heading (no block between)
  does not draw the included document's title: the host heading names it. This is `heading=false`
  applied automatically. An author's explicit `heading=true` wins.
- **M2, hub only.** A heading whose text is one of the design's directory labels (default `Files`,
  `Documents`, `Contents`, `Index`) and whose section is exactly one directory block is not drawn.
- A dropped heading keeps its id as an anchor on the block that follows it. It leaves the outline.

Measured on the knowledge base: 12 headings stand directly under another heading today.

## 5. The end of the document

In this order, on the text track with the lane beside it:

1. Notes: the footnotes. On a container with a lane each footnote is also drawn in the lane beside
   the paragraph that refers to it (a margin block, contract 2 section 4).
2. Built from live assets: one row per resolved embed with its title, kind and state, in the lane
   beside the notes.
3. Previous and next: the neighbouring documents in the same folder, by the folder's order.
4. Colophon: the publication record.

A closing band (legal text) is drawn after the notes, not before them. Heading anchors: a link
mark appears beside a heading on hover and focus and copies the section's link.

## 6. Acceptance

The fixtures of this contract; on the reviewed project page 13 directory blocks on one template
and 3 ordinary tables untouched; on the reviewed knowledge base no heading directly under a
heading; on the reviewed whitepaper no band taller than 480 px except the opening; footnotes before
the closing band.

# Citations

- [Concept paper](./2026-11-21-document-reader-concept.md), sections 5.6 to 5.9.
- [Live frame spike](./2026-11-21-live-frame-spike.md), section 3 (the measured counts) and F3.
- Code: `server/managed/document-kinds.mjs` (kind ids), `src/managed/document-front-matter.ts`,
  `src/managed/document-web/web-blocks.ts`, `role-tracks.ts`.
- [Contract 1](./2026-11-21-contract-frame-and-type.md) for the role-table delta.
