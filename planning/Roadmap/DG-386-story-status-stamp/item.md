---
type: "Roadmap Item"
title: "Story status stamp: Draft on exports of an unpublished version"
description: "A story exported before it is published carries a Draft stamp on every page without the author adding anything, a published one carries none, and an author can set another word such as Confidential."
tags: ["roadmap", "DG-386"]
timestamp: "2026-11-21T12:22:04Z"
status: "planned"
depends_on: ["DG-382"]
mcp: "in-item"
---

# Story status stamp: Draft on exports of an unpublished version

## Goal

A story exported before it is published carries a Draft stamp on every page without the author adding anything, a published one carries none, and an author can set another word such as Confidential.

## Why it matters

Review of 2026-11-20: share a story as PDF to show progress, marked as not final. Atlas already knows whether a version is the publication or an unpublished head, so the stamp follows state instead of being a text box that is forgotten on one slide and left in on the final. RS-34 item 8.

## Milestones

- [ ] The story design declares the stamp (its look and its place in the fixed chrome); the default design ships one; a design without one draws none
- [ ] The PDF of an unpublished head draws the stamp on every page by default and the PDF of the publication draws none, from the same source (decision D5 of RS-34, awaiting the owner); the export dialog has a switch; the export record names whether the stamp was drawn
- [ ] A front matter key sets another word; it is drawn when presenting only if the key is set; a value too long for the stamp is a compiler diagnostic
- [ ] A measured rule proves the stamp lies outside every content region of every layout of the default design
- [ ] The story guide documents the key; story_validate accepts it; fixtures for both exports

## Linked research

- [RS-34](/Research/RS-34-user-feedback-solutions/topic.md)

## Scope and references

- Solution: [RS-34 solutions paper](../../Research/RS-34-user-feedback-solutions/outputs/2026-11-21-feedback-solutions.md), section 3.8, option C.
- Files: `schema/story-template.v1.json`, `server/managed/story-compile.mjs` (front matter), `server/managed/routes/story-exports.mjs`, `server/managed/export-records.mjs`, the story player's print page, `server/managed/mcp/story-guide.mjs`.
- Depends on [DG-382](../DG-382-render-service-in-deployment/item.md): the PDF needs the render service. The design and compiler milestones can be built before it.
- Open decision: D5 (the stamp on by default for exports of an unpublished version).
- Not in this item: PPTX export ([DG-40](../DG-40-pptx-export/item.md)); a stamp on documents or diagrams.
