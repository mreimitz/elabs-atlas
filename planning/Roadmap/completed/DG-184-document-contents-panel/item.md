---
type: "Roadmap Item"
title: "Document contents panel for reading and pages view"
description: "A reader moves through a long document from a contents panel right of the page: it lists the chapters and sections, jumps to one on a click and marks the one being read, in the reading view, the pages view and a published copy."
tags: ["roadmap", "DG-184"]
timestamp: "2026-10-27T00:34:21Z"
status: "done"
---

# Document contents panel for reading and pages view

## Goal

A reader moves through a long document from a contents panel right of the page: it lists the chapters and sections, jumps to one on a click and marks the one being read, in the reading view, the pages view and a published copy.

## Why it matters

Long documents such as the whitepaper have no way to move between chapters except scrolling; the owner asked for a side menu to navigate a document (owner decisions 2026-10-20: chapters and sections only, in reading, pages view and published copies, not while editing). The owner first chose a panel left of the page; after trying it the same day they moved it to the right, asked for an animated, faint collapse button, a fixed panel header, bolder chapters, no second rule beside the list, a list that keeps the marked entry in sight, the button on narrow screens too, and a pages-view click that fits the chapter's page to the screen, and reported that a click first landed on the entry above (owner feedback 2026-10-20).

## Milestones

- [x] Panel: a collapsible contents panel right of the page in view mode, continuous and pages view alike, a published copy included; it lists the top two heading levels the document uses (card, figure, cover and contents-page titles left out) and is absent when the document has no heading, while editing, in presentation, for an image asset and for a research bundle, which keeps its own parts list; chapters read a little bolder than sections; its title and hide button stay put while the list scrolls, and the list keeps the marked entry in sight; it slides open and shut, and while hidden a faint button in the page's top right corner (as faint as the pages view's zoom buttons until hovered) shows it again
- [x] Navigation: a click brings the heading to the top of the page and holds it there while pictures and figures above it finish drawing, and moves focus to it; in the pages view it fits the heading's page to the screen instead; the clicked entry stays marked until the reader scrolls; the entry of the section being read is marked as the reader scrolls; hiding and showing the panel is remembered per account; on a phone the corner button opens the panel over the page, and picking an entry or Escape shuts it
- [x] Gates: pnpm check with unit tests for the heading choice, the click hold, the marked entry and the phone panel, fail-without-fix proof, and a hosted browser walk step for the reading view, the pages view (fit to page, the collapsed button), a narrow screen and Edit

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. Still missing:

- No test shows the contents panel is left out in presentation, for an Image asset and for a research bundle (the code does it, `markdown-document-workspace.tsx`).
- Walk step 21o (`documentExportWalk`) holds the browser proof but has not run since DG-247 made the Web view the default and changed the document workspace.

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
