---
type: "Roadmap Item"
title: "Story status stamp: Draft on exports of an unpublished version"
description: "A story exported before it is published carries a Draft stamp on every page without the author adding anything, a published one carries none, and an author can set another word such as Confidential."
tags: ["roadmap", "DG-386"]
timestamp: "2026-11-23T17:03:12Z"
status: "done"
depends_on: ["DG-382"]
mcp: "in-item"
---

# Story status stamp: Draft on exports of an unpublished version

## Goal

A story exported before it is published carries a Draft stamp on every page without the author adding anything, a published one carries none, and an author can set another word such as Confidential.

## Why it matters

Review of 2026-11-20: share a story as PDF to show progress, marked as not final. Atlas already knows whether a version is the publication or an unpublished head, so the stamp follows state instead of being a text box that is forgotten on one slide and left in on the final. RS-34 item 8.

## Milestones

Rescoped by the owner's answers of 2026-11-23 (log): no automatic stamp and no switch in the export dialog. The stamp is the story's own `stamp` word, drawn wherever the story is drawn.

- [x] The story design declares the stamp's place: its fixed zone of text `confidentiality` (look: the fixed text type); the default design ships one; a design without one draws none
- [x] A front matter key `stamp` sets the word; every page of the PDF and every slide when presenting draws it in that zone, from the same source for a head and a publication; without the key nothing is drawn; the export record names the stamp drawn
- [x] A value that is not one line of text is a compiler error, one longer than the stamp's budget an `L-004` error
- [x] A measured rule proves the stamp lies outside every content region of every layout of the default design
- [x] The story guide documents the key; story_validate accepts it; story_write's `setFrontmatter` sets and unsets it (contract bump, `docs/managed-mcp.md` row, skill reference); fixtures for a story with and without the key

## Linked research

- [RS-34](/Research/RS-34-user-feedback-solutions/topic.md)

## Scope and references

- Solution: [RS-34 solutions paper](../../../Research/RS-34-user-feedback-solutions/outputs/2026-11-21-feedback-solutions.md), section 3.8, option C.
- Files: `schema/story-template.v1.json`, `server/managed/story-compile.mjs` (front matter), `server/managed/routes/story-exports.mjs`, `server/managed/export-records.mjs`, the story player's print page, `server/managed/mcp/story-guide.mjs`.
- Depends on [DG-382](../../DG-382-render-service-in-deployment/item.md): the PDF needs the render service. The design and compiler milestones can be built before it.
- Decision D5 (owner 2026-11-23): no stamp by default; no new switch in the export dialog.
- Not in this item: PPTX export ([DG-40](../../DG-40-pptx-export/item.md)); a stamp on documents or diagrams.
