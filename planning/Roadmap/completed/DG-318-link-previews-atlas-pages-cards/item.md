---
type: "Roadmap Item"
title: "Link previews for Atlas pages and a card for sites that refuse framing"
description: "Every link's Preview shows something useful: Atlas product pages, the projects board, folders and links to Atlas's earlier address preview inside Atlas, and an outside site that refuses framing shows a card with its title, summary and picture plus Open in new browser tab."
tags: ["roadmap", "DG-318"]
timestamp: "2026-11-07T13:32:48Z"
status: "done"
---

# Link previews for Atlas pages and a card for sites that refuse framing

## Goal

Every link's Preview shows something useful: Atlas product pages, the projects board, folders and links to Atlas's earlier address preview inside Atlas, and an outside site that refuses framing shows a card with its title, summary and picture plus Open in new browser tab.

## Why it matters

Owner feedback (GitHub issue 27, 2026-11-06): previews refuse even Atlas's own pages. Outside sites forbid framing themselves, so the fix is to stop framing Atlas, recognise Atlas links, and replace the empty refusal with the page facts Atlas already reads (owner chose the rich card, 2026-11-07).

## Milestones

- [x] Product pages, the projects board and folders get an in-page read-only preview instead of 'no preview'
- [x] Links to known earlier Atlas addresses are classified as Atlas links and open and preview inside Atlas
- [x] A refused or timed-out outside frame shows a card with title, summary, site name and picture from link info, plus Open in new browser tab; unit tests and walk checks cover each case

## Linked research

No linked research yet.
