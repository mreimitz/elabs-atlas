---
type: "Research Note"
title: "Presentation asset — owner interview of 2026-10-24"
description: "The owner's answers, in the order asked, that define the Presentation asset: consumption, source, authors, lock level, enforcement, curation, template evolution, editor, positions, diagram embeds, kinds, presenting, template anatomy, brand source, renderer, Claude loop, customers, delivery, document links, charts, PDF, .potx import, parts, naming, collaboration, offline and the pilot."
tags: ["research", "RS-18", "decisions"]
timestamp: "2026-10-24T15:30:00Z"
status: "final"
---

# Presentation asset — owner interview (2026-10-24)

The owner asked to be questioned until the end product was fully understood, and for the best
open-source web presentation library to be researched. Recommended options were offered where
Atlas's existing model (RS-10 documents) suggested one; the answer column is what the owner chose.
Numbers P1–P46 are cited by the concept output and the later DG items. Document decisions are
cited as D-numbers from [the RS-10 interview](../../RS-10-document-asset/notes/2026-10-14-owner-interview.md).

## Purpose and consumption

| ID | Question | Owner's answer |
| --- | --- | --- |
| P1 | Where decks are consumed | Presented live from Atlas in the browser, and exported as a PDF handout. |
| P2 | PPTX export and external sharing | Later, and then as a feature for all assets, not for presentations alone. |
| P3 | Authoring source | Markdown with slide separators and directives (same editor stack and embed directives as documents). |
| P4 | Who authors | All three: Claude via MCP drafting from diagrams and documents; humans in the source editor with live preview; humans in a visual slide editor. |
| P5 | Lock level | Curated layouts, headers, front pages and the existing primitives are fixed; inside content areas "the design power of Claude" is wanted, including custom HTML; icons, colours, shapes and the other design guidelines must be enforced even on custom HTML. |

## Governance of the template

| ID | Question | Owner's answer |
| --- | --- | --- |
| P6 | How brand rules are enforced on custom content | Not decided; research how other projects do it. Result accepted as P25. |
| P7 | Where the template lives | A governed Atlas asset in Public under folder-owner governance with proposals and approval, owned by the brand team (like document templates, D29). |
| P8 | Existing decks when the template changes | Decks follow the latest published template (same freshness rule as referenced diagrams, D7). Refined in P26. |
| P9 | Template parts | All of: master with fixed zones (header, footer, logo, page number, confidentiality mark); named layouts with slots; the primitive vocabulary with tokens from `@elabs-ai/components-tokens`; curated artwork, transitions and animations. |
| P10 | Variants and template authoring | Several templates (the organization corporate, customer co-branded, dark keynote …) with one default; a template is authored as source (YAML plus HTML/CSS layouts) in Atlas by the brand team through the normal proposal flow; a visual template designer later; import of the official the organization `.potx` slide master as a starting point. |
| P11 | Brand source of the first template | Replicate the official the organization PowerPoint template (familiar to sellers; later PPTX export can round-trip). |
| P12 | `.potx` import fidelity | A starting point: layouts, zones, colours and fonts extracted; the brand team finishes by hand. Not pixel-faithful automatic conversion. |
| P25 | Enforcement model | The whole eight-layer stack from [the enforcement note](2026-10-24-brand-enforcement-patterns.md): vocabulary, schema validation, sanitizer allowlist with diagnostics, token-only classes, `@layer` isolation, visual gate, versioned template. |
| P26 | Template versions | Always the latest published template by default, but a user can pin a template version manually, overriding the default, and can compare a presentation under two template versions. |
| P31 | Template, kinds, starters | Three things: the brand template (governed asset, brand team) + presentation kinds (shipped with Atlas) + starter presentations with `{{placeholders}}` in Public/Templates (D29); a starter references a brand template and a kind. |

## Editing

| ID | Question | Owner's answer |
| --- | --- | --- |
| P13 | Visual editor scope | Slide sorter (reorder, duplicate, delete, pick layout); in-place text editing in slots; pickers for embeds; free positioning and resizing of elements — except footer, header and the other fixed elements. |
| P14 | Where positions live | Attributes on the block directive (`:::box{x=12 y=40 w=30 h=20}`); a drag rewrites the attribute; the source stays the single truth; Claude can write them too. |
| P15 | Renderer | "Decide on evidence"; after the research: own primitives on a fixed 16:9 canvas with reveal.js 6 (`@revealjs/react`) as the engine for navigation, fragments, auto-animate, presenter view, overview, deep links and print; authors never touch reveal HTML or themes. |
| P30 | Name and canvas | "Presentation"; 16:9 only. |

## Content and references

| ID | Question | Owner's answer |
| --- | --- | --- |
| P16 | Diagrams on slides | All four, offered in the reference wizard: static figure with lens per embed (D16/D17); story stepping on one slide (fragment = story step); a story expanded to one slide per step; live interactive canvas. |
| P17 | Kinds | Customer pitch / solution proposal; solution / architecture walkthrough; internal update / enablement; document-derived presentation. |
| P18 | Live presenting features (v1) | All four: speaker notes and presenter view (next slide, timer); fragments / build steps; transitions and element animations from a curated set; overview mode and deep links to a slide. |
| P19 | Documents and presentations | A presentation can reference a document section live; "draft presentation from document" is a one-off generation (afterwards independent text, embeds live); a document can embed a presentation; parts in both directions — a document's table, diagram or section in a presentation, a presentation's section in another presentation, one slide in a document. |
| P20 | Charts and data | Reuse the document chart and data-table blocks as they are. |
| P29 | Unit of cross-referencing | Every asset kind exposes addressable parts through the asset-kind registry's `fragments()`: document section, table, chart, figure; presentation slide and section; diagram element and story step — all pickable in one reference wizard. |
| P21 | Adapting a pitch for customer X | Copy the presentation; the text is the copier's, embeds stay live to their sources (D12); customer name and logo in front matter. |

## Claude and MCP

| ID | Question | Owner's answer |
| --- | --- | --- |
| P22 | Visual feedback for Claude | All four: an MCP tool renders a slide to PNG for inspection (like `diagram_render`); MCP exposes the template contract (layouts, slots, primitives, tokens, icons); validation returns brand-rule diagnostics; a presentation-authoring skill (like `atlas-illustration`) teaches the design standard. |

## Export, collaboration, delivery

| ID | Question | Owner's answer |
| --- | --- | --- |
| P23 | PDF export | One slide per page, 16:9, fragments collapsed. (Notes pages, the internal-only/export-record rule and the browser-only constraint were offered and not selected; the concept keeps D22/D31 as the default unless the owner says otherwise.) |
| P24 | Offline presenting | PDF is enough; no self-contained HTML export. |
| P27 | Comments and history | In scope of the collaboration feature (RS-17) from day one: comments per slide and on marked areas of a slide through the same context menu; history and compare show slide thumbnails side by side. |
| P28 | Delivery | RS topic only now; DG items are cut after the UI/UX review (RS-16) and the comments/history work (RS-17). |
| P32 | Pilot | An existing the organization customer pitch deck recreated in Atlas; the owner hands over the `.pptx`; fidelity against it is the acceptance test. |

## Decisions of the second round (2026-10-24, after the spike and the UI concept)

| ID | Question | Owner's answer |
| --- | --- | --- |
| P35 | Embed controls in bubble toolbar and panel | Both: bubble for speed (the 3–4 most used), panel for completeness. |
| P36 | Thumbnail state for slides with build steps | Last build state, everything revealed (as in the PDF). |
| P37 | Who may present | Everyone who can read the presentation, presenter window included; readers present publications, editors may present drafts. |
| P38 | Template proposal review | Yes: the reviewer gets N chosen presentations rendered under old and new version as the acceptance step; migration diagnostics for major versions. |
| P39 | Token names | **Generic.** Atlas is built for the organization today but may be rolled out for a completely different company tomorrow: token names are semantic roles, values live in the template. |
| P40 | Key-phrase colour default | Green (the accent). |
| P41 | `title-3-content` | Dropped; three columns are the `card-row` / `columns` primitives inside `title-content`; eleven layouts remain. |
| P42 | Icon recolouring per surface | Dark surface: base stroke white, accent stroke green; light surface: base stroke grey, accent stroke green. |
| P43 | Tenancy | A separate Atlas deployment per company with its own Public/Brand templates, catalog and starters. |
| P44 | Where "the organization" may appear | Only in the template asset, the catalog and starter content; layouts, primitives, tokens, kinds, the authoring skill and the MCP contract stay generic. |
| P45 | PDF and thumbnails | Server-side Playwright/Chromium for PDF and thumbnails (also for MCP renders); browser print as fallback. Relaxes the document rule of RS-10 for presentations. |
| P46 | MCP writes | Both: whole-source write (like `document_write`) for creating and drafting, and small edit operations (set slide header, replace slot, set box geometry, insert/move/delete slide) for iterating. |

# Citations

- Owner answers given in the Atlas planning session of 2026-10-24 (this note is the record).
- [RS-10 owner interview](../../RS-10-document-asset/notes/2026-10-14-owner-interview.md) for the document decisions D7, D12, D16, D17, D22, D29 and D31 referenced above.
- [Library landscape note](2026-10-24-library-landscape.md) and [enforcement note](2026-10-24-brand-enforcement-patterns.md) for the evidence behind P15 and P25.
