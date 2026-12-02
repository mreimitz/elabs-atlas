---
type: "Roadmap Item"
title: "Search marks on a story, and the hover tooltip outlives the marks' Escape"
description: "Opening a search result that lands on a story marks the found words on the shown scene, as it does for documents and diagrams, and the Escape that clears those marks leaves the story board's hover tooltip alone."
tags: ["roadmap", "DG-520"]
timestamp: "2026-12-02T07:50:32Z"
status: "planned"
depends_on: ["DG-484"]
mcp: "n/a: browser marks and keyboard order on a story; the hit's story link already reaches agents through find"
---

# Search marks on a story, and the hover tooltip outlives the marks' Escape

## Goal

Opening a search result that lands on a story marks the found words on the shown scene, as it does for documents and diagrams, and the Escape that clears those marks leaves the story board's hover tooltip alone.

## Why it matters

DG-484 delivered Open, Open tab and find links for documents and diagrams, but its review found two story gaps: no marks ever appear on a story (the scene's text sits in a shadow root the marks cannot reach, and the story player rewrites the address without the find words), and the story board's hover tooltip closes on the same Escape that clears the marks, against the owner's 2026-10-25 pass-through ruling for hover cards. DG-484 can retire only with these recorded in their own item.

## Milestones

- [ ] Search marks reach the scene text of a shown story (shadow root included), with a unit test that fails without the fix
- [ ] The story player keeps the find words in the address when it rewrites it, with a unit test that fails without the fix
- [ ] The Escape that clears the marks on a story leaves the story board's hover tooltip open, with a unit test that fails without the fix
- [ ] A walk step opens a story hit, sees the first finding marked, presses Escape and finds the tooltip still open, light and dark

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)
