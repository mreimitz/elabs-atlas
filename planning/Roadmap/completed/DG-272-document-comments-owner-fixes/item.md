---
type: "Roadmap Item"
title: "Document comments: right-click on a word, one panel, button by Edit"
description: "A right-click on a document's text, in View and Edit mode, offers Add comment on the word under the pointer (or on the selection the click is inside); Contents and Comments share one right-hand panel with tabs; the document's Comments button sits next to Edit, as on diagrams."
tags: ["roadmap", "DG-272"]
timestamp: "2026-10-27T16:08:14Z"
status: "done"
---

# Document comments: right-click on a word, one panel, button by Edit

## Goal

A right-click on a document's text, in View and Edit mode, offers Add comment on the word under the pointer (or on the selection the click is inside); Contents and Comments share one right-hand panel with tabs; the document's Comments button sits next to Edit, as on diagrams.

## Why it matters

The owner found on 2026-10-27, after document comments shipped, that a right-click on a document's text opened no menu at all, that Contents and Comments opened as two panels side by side, and that the Comments button sat among the view choices instead of next to Edit as on diagrams.

## Owner decisions

Owner, 2026-10-27, on the preview of main after DG-208:

1. Right-click on text, in View and in Edit mode ("Yes, in both"): "when nothing is selected the word, when a user selected a textblock its the textblock". The menu's Add comment goes on the word under the pointer, or on the selection the click is inside. The word is selected as the menu opens, as macOS selects the word under a right press, so the reader sees what the comment will hold and Edit mode's Cut and Copy act on it.
2. "it doesnt make sense to have 2 panels, Contents and Comments, this should be a tab option to switch between both lists": one right-hand panel, a tab for each list.
   Owner decision 2026-10-27 (through the batch supervisor, option A, "like the diagram panels"): the panel has the diagram panels' chrome (the published Inspector panel), 18rem wide; its title is the active tab; X closes it; the tabs are Contents | Comments. The Comments button and Add comment open it on Comments; the corner button (shown while it is closed) opens it on Contents. Whether it is open is remembered per account. A document without headings shows no tab list (Comments alone); Edit mode, which has no Contents, shows Comments alone. On a phone it lies over the page, full width.
3. "in diagrams its right of the edit button, in documents you placed it to the view menu": the document's Comments button sits right of Edit, as on diagrams.

## Milestones

- [x] Owner decisions recorded (2026-10-27).
- [x] A right-click on a word in View mode and in Edit mode opens the menu with Add comment on that word; inside a selection, on the selection; proof fails without the fix.
- [x] Contents and Comments are one right-hand panel with a tab for each; the Comments button and the contents button open it on their tab.
- [x] The document's Comments button sits right of Edit, as on diagrams, and no longer among the view choices.
- [x] Hosted walk steps cover the three, light and dark.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md)
