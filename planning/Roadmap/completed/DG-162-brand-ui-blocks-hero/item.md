---
type: "Roadmap Item"
title: "brand-ui blocks: hero, charts, data table"
description: "Documents can hold brand-ui blocks as directives (:::hero, :::chart with a CSV body, :::datatable with a CSV body) inserted from the toolbar's Insert menu, edited in an in-place form, and drawn in the editor, the preview, the published viewer and the PDF."
tags: ["roadmap", "DG-162", "v2", "V2", "documents", "editor"]
timestamp: "2026-10-18T15:08:20Z"
status: "done"
depends_on: ["DG-158", "DG-165"]
milestone: "V2"
release: "v2"
---

# brand-ui blocks: hero, charts, data table

## Goal

Documents can hold brand-ui blocks as directives (:::hero, :::chart with a CSV body, :::datatable with a CSV body) inserted from the toolbar's Insert menu, edited in an in-place form, and drawn in the editor, the preview, the published viewer and the PDF.

## Why it matters

The owner wants a couple of charts, a grid or table, a hero section and other brand-ui components available as document blocks (RS-12).

## Order and dependencies

Delivery order 6 of 8 in the visual editor track (RS-12 concept §5). Depends on DG-158, DG-165.

## Milestones

- [x] Grammar and packages: hero, chart and datatable known to the grammar; @elabs-ai/components-charts and -data adopted at the pinned brand-ui version through the /update-brand-ui rules
- [x] Blocks: hero (title, subtitle, picture, lead, links), chart (bar, line, area, pie, donut, scatter, kpi over the CSV body), datatable (sortable, paged over the CSV body), each with a form and a live drawing in the editor
- [x] Parity in preview, viewer and PDF (charts drawn to SVG for print); more blocks may be added in a follow-up once the owner names them
- [x] Gates: pnpm check, round-trip fixtures, hosted browser walk steps inserting and editing each block in both themes

## Linked research

- [RS-12](/Research/RS-12-visual-document-editor/topic.md)
