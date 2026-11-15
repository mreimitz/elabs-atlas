---
type: "Research Topic"
title: "Visual document editor: toolbar, structure blocks, reference picker and media editing"
description: "Define how Atlas documents get a visual (WYSIWYG) editing surface with a toolbar that is shared by documents and diagrams: a fixed toolbar and a floating selection toolbar, text formatting, block structure (paragraph drag and move, page breaks, column grids), a reference picker dialog with hierarchy, search and preview, a media editor that crops, resizes and aligns pictures and embedded diagrams without touching the originals, and brand-ui blocks (hero, charts, data table) as directives, all while Markdown stays the source of truth and round-trips byte for byte."
tags: ["research", "RS-12"]
timestamp: "2026-10-17T12:42:11Z"
status: "done"
---

# Visual document editor: toolbar, structure blocks, reference picker and media editing

## Objective

Define how Atlas documents get a visual (WYSIWYG) editing surface with a toolbar that is shared by documents and diagrams: a fixed toolbar and a floating selection toolbar, text formatting, block structure (paragraph drag and move, page breaks, column grids), a reference picker dialog with hierarchy, search and preview, a media editor that crops, resizes and aligns pictures and embedded diagrams without touching the originals, and brand-ui blocks (hero, charts, data table) as directives, all while Markdown stays the source of truth and round-trips byte for byte.

## Why now / what it feeds

The owner wants document authoring in Atlas to match a modern web rich-text editor instead of a Markdown source pane beside a preview (owner decision 2026-10-17). DG-148 parked WYSIWYG on upstream changes in @elabs-ai/components-editor; the owner decided on 2026-10-17 to build the editor in Atlas now and lift the generic parts into brand-ui later.

## Scope

**In:** Editor engine on Milkdown/ProseMirror inside Atlas; exact round-trip of the Atlas directive grammar and heading ids; mode switch Source, Visual, Split; a toolbar shell with a tool registry used by the document page and the diagram page; fixed and floating toolbar presets; formatting, lists, links, tables, code; block drag handle and move; page break, column grid, image and diagram figure attributes (crop, width, alignment, caption); reference picker dialog; brand-ui blocks; rendering parity in preview, published viewer and PDF export; delivery as DG items.

**Out:** Lifting the generic editor into @elabs-ai/components-editor (a later follow-up in that repository); the full diagram tool set (shell and a minimal set only, owner decision 2026-10-17); real-time collaboration and comments; raw HTML in documents; destructive image editing (the stored bytes never change); video.

## Deliverable

The concept output with compared design options and acceptance criteria, the owner decision record of 2026-10-17, and DG items allocated in delivery order with the first slice (engine and toolbar shell) built and browser-verified.

## Success criteria

Every owner decision of 2026-10-17 is recorded; each claim about current code cites a repository file; the directive and attribute grammar additions are specified so the server and browser parse them the same way; DG items are allocated with dependencies; pnpm planning:check passes.
