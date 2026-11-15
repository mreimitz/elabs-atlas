---
type: "Roadmap Item"
title: "One settings window for every document reference"
description: "Every reference in a document (diagram, picture, catalog entry, story, element) opens one settings window from its Edit button, a double-click or Insert, with a live preview. Each kind shows only its own settings: TEXT (title, description, footer, each switched on with a field; title and description filled from the referenced item and editable, the footer always the author's own text), LOOK (background coloured or none, decorative dots, title card, legend, frame none or card), SIZE (width, align, crop), a Shows row naming the referenced item with Change, and for a story its step. Defaults are clean, just the drawing: every look option off and no text, and this applies to references already written. A catalog entry is drawn like a picture (its icon), with an optional title and caption off by default and its details on hover, and shows no catalog path, no description and no View in catalog link."
tags: ["roadmap", "DG-177", "v2", "V2", "documents", "editor"]
timestamp: "2026-10-18T21:17:02Z"
status: "done"
depends_on: ["DG-161"]
milestone: "V2"
release: "v2"
---

# One settings window for every document reference

## Goal

Every reference in a document (diagram, picture, catalog entry, story, element) opens one settings window from its Edit button, a double-click or Insert, with a live preview. Each kind shows only its own settings: TEXT (title, description, footer, each switched on with a field; title and description filled from the referenced item and editable, the footer always the author's own text), LOOK (background coloured or none, decorative dots, title card, legend, frame none or card), SIZE (width, align, crop), a Shows row naming the referenced item with Change, and for a story its step. Defaults are clean, just the drawing: every look option off and no text, and this applies to references already written. A catalog entry is drawn like a picture (its icon), with an optional title and caption off by default and its details on hover, and shows no catalog path, no description and no View in catalog link.

## Why it matters

Owner report 2026-10-18: a reference showed a dark border, did not draw in the editor, could not be reopened, and a catalog entry showed its path, description and a dead link. The owner wants references to behave like pictures and be customised in one window for every kind (owner decisions 2026-10-18).

## Milestones

- [x] Grammar: the new appearance and text attributes on each reference directive, validated by the server, documented in the platform contract; unknown values reported
- [x] Drawing: figures honour background, dots, title card and legend with clean defaults in the editor, the reading page, the paged view, the PDF and the Markdown export; the figure cache distinguishes every look
- [x] Catalog entry drawn as an icon picture with optional title and caption and a details card on hover; no path, description or app link
- [x] Window: one settings window for all reference kinds with TEXT, LOOK, SIZE and Shows sections, only the kind's own settings, a live preview, opened from Edit, double-click and Insert
- [x] Gates: pnpm check, format check, unit tests with fail-without-fix proof, hosted browser walk checks for the window, the look options and the catalog picture

## Linked research

- [RS-12](/Research/RS-12-visual-document-editor/topic.md)
