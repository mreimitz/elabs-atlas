---
type: "Roadmap Item"
title: "Referenced documents read as part of the host"
description: "A document referenced inside another reads as part of it: its title becomes a heading at the right level (renamable or hidden, also from the reference's settings), its chapters shift under it, it starts on a new page in the pages view and the PDF, its own page breaks still break, and what belongs only to the stand-alone document (its cover and a full-page closing band) is left out."
tags: ["roadmap", "DG-185"]
timestamp: "2026-10-20T19:53:37Z"
status: "done"
---

# Referenced documents read as part of the host

## Goal

A document referenced inside another reads as part of it: its title becomes a heading at the right level (renamable or hidden, also from the reference's settings), its chapters shift under it, it starts on a new page in the pages view and the PDF, its own page breaks still break, and what belongs only to the stand-alone document (its cover and a full-page closing band) is left out.

## Why it matters

The owner wants a whitepaper referenced inside a larger document to read as normal pages of it, without its stand-alone cover or closing page (owner decisions 2026-10-20: title shown by default and overridable or hideable, also in the reference settings window; only the cover and a full-page band that ends the document are dropped automatically, never page breaks or other blocks; every referenced whole document starts on a new page). DG-142 had decided the opposite for the title; this item reverses that.

## Milestones

- [x] Title: a whole-document include draws the target's title as a heading one level below where it sits and shifts the target's headings one further; a title attribute renames it and a hidden setting leaves it out; the reference settings window edits both; the contents panel lists it
- [x] Stand-alone parts: an included whole document leaves out a full-page band that is its last block (its cover and contents page never come along: only the host's design draws those, owner request 2026-10-20); nothing else is dropped
- [x] Pages: every included whole document starts on a new page in the pages view and the PDF, and a page break inside an included document breaks the page
- [x] Everywhere the same: the preview, published copy, pages view, PDF, Markdown export and the MCP flattened read agree; the contract and guides describe it
- [x] Gates: pnpm check with unit tests and fail-without-fix proof, and a hosted browser walk step

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
