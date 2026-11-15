---
type: "Research Note"
title: "RS-27 owner decisions 2026-11-07: one design home"
description: "The owner's request and five decisions that set the design home's shape: a visual design editor now, one Design area, review-and-publish versions for every design change, shared brand basics under many designs, and an editor that edits and adds layouts."
tags: ["research", "RS-27", "decision"]
timestamp: "2026-11-07T21:52:18Z"
status: "final"
---

# RS-27 owner decisions 2026-11-07: one design home

## Request (verbatim)

Asked whether to build a visual template editor for stories (P10 had deferred the "visual template
designer" to a later phase), the owner answered:

> we need that visual editor, just make sure it fits into the overall concept of Atlas. we already
> have document artwork as a catalog section. i think we should merge the concept of templates,
> docuent artworks and the design temapltes for documents and stories so we have one place to
> currate and maintain the baseline for corporate design languge. also forsee that we might want to
> have multiple story designs users can select.

## Decisions (AskUserQuestion, 2026-11-07)

| # | Question | Answer |
| --- | --- | --- |
| H1 | Where the one place for the company look lives | A new **Design** area in the main navigation, beside Explorer and Reviews, with Brand basics, Artwork, Story designs and Document designs. Everyone signed in can look; only design owners and admins can change things. |
| H2 | How a change reaches existing stories and documents | **Review, then publish a version.** Every change (colours, artwork, a layout) is a draft until a reviewer approves it, then a new version; stories and documents follow the latest by default or stay on an older one, with "what changed" shown before switching. Artwork stops changing instantly. |
| H3 | How several designs relate | **Shared basics, many designs.** One set of brand basics (colours, fonts, logos, artwork); each story design and document design builds on it and changes only what it needs. Admins mark one design as the default; authors pick a design when creating and can switch later. |
| H4 | First visual editor scope | **Edit and add layouts.** Colour and font pickers; drag the master's fixed parts (logo, footer, page number, artwork); move and resize text areas on each layout; add a layout by copying one; live preview with sample content; the text source stays available for experts. |
| H5 | When | Now, as part of the story track; overrides P10's "later". |

## Decisions on the concept's open questions (AskUserQuestion, 2026-11-07)

| # | Question | Answer |
| --- | --- | --- |
| H6 | May a design owner approve their own change after the impact report? | **Yes**, as in every other Atlas review. |
| H7 | Who may change things in the Design area | **Named design owners**: an administrator names them for the whole area, optionally per section; everyone else can look and propose. |
| H8 | How far document designs move into the Design area now | **Settings now, layouts later**: colours, fonts, logos, artwork and their positions become editable; the page layout stays a fixed family the design chooses (for example "Whitepaper · Event"). |
| H9 | Do diagram styles and illustrations read the shared basics now? | Owner (verbatim): "all should be by default derrived from the application theme. if the application theme doesnt contain all the properties we need to have an extension there. theme defaults need to be able to be overwritten in a new theme". |
| H10 | Confirmation of H9 | **Themes are the brand basics.** The application theme plus an extension for the missing brand properties (logos, artwork, slide roles) is the shared basics. The Design area edits themes with review and versions. A new theme (for example "Event") starts from the default theme and overrides only what differs. Every story design, document design, diagram and illustration reads its theme. |
| H11 | Does the app shell follow the default theme? (concept Q1) | **Content only.** Stories, documents, diagrams and illustrations follow their theme; Atlas's own navigation, toolbars and dialogs stay on the shipped base so their tested contrast never breaks. |
| H12 | Does an embedded diagram keep its own theme inside a story or document? (concept Q2) | **Take the story's look.** A diagram placed in a story or document re-colours to that story's or document's theme; its own theme applies only when it is shown on its own. |

H9 and H10 replace the concept draft's separate "brand basics" asset and its recommendation to move diagrams and illustrations later.

# Citations

- Owner answers in the story track session, 2026-11-07 (AskUserQuestion).
- [RS-18 presentation concept §3](../../RS-18-presentation-asset-governed-slide/outputs/2026-10-24-presentation-concept.md) for P10 ("A visual template designer is a later phase").
