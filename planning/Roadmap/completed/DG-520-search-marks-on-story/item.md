---
type: "Roadmap Item"
title: "Search marks on a story, and one Escape closes the board's hover tip and clears them"
description: "Opening a search result that lands on a story marks the found words on the shown scene, as it does for documents and diagrams, and on the story board one Escape closes the hover tip and clears those marks (owner pass-through ruling 2026-10-25)."
tags: ["roadmap", "DG-520"]
timestamp: "2026-12-02T13:02:11Z"
status: "done"
depends_on: ["DG-484"]
mcp: "n/a: browser marks and keyboard order on a story; the hit's story link already reaches agents through find"
---

# Search marks on a story, and one Escape closes the board's hover tip and clears them

## Goal

Opening a search result that lands on a story marks the found words on the shown scene, as it does for documents and diagrams, and on the story board one Escape closes the hover tip and clears those marks (owner pass-through ruling 2026-10-25).

## Why it matters

DG-484 delivered Open, Open tab and find links for documents and diagrams, but its review found two story gaps: no marks ever appear on a story (the scene's text sits in a shadow root the marks cannot reach, and the story player rewrites the address without the find words), and the story board's hover tooltip closes on the same Escape that clears the marks, against the owner's 2026-10-25 pass-through ruling for hover cards. DG-484 can retire only with these recorded in their own item.

## Milestones

- [x] Search marks reach the scene text of a shown story (shadow root included), with a unit test that fails without the fix
- [x] The story player keeps the find words in the address when it rewrites it, with a unit test that fails without the fix
- [x] One Escape closes the board's hover tip and clears the marks (owner pass-through ruling 2026-10-25), with a unit test that fails without the fix
- [x] A walk step opens a story hit, sees the first finding marked, and finds that one Escape closes the board's hover tip and clears the marks (owner pass-through ruling 2026-10-25), light and dark

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)
