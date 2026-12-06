---
type: "Roadmap Item"
title: "Chart asset kind"
description: "A chart is one asset kind with one stored format: it lives in a folder as a shared asset or under a parent document, story or whiteboard, with its own reader, permissions, history, comments, used-in list and pinned placements, and it can be moved to the library or copied locally."
tags: ["roadmap", "DG-554"]
timestamp: "2026-12-05T15:39:45Z"
status: "active"
mcp: "in-item"
---

# Chart asset kind

## Goal

A chart is one asset kind with one stored format: it lives in a folder as a shared asset or under a parent document, story or whiteboard, with its own reader, permissions, history, comments, used-in list and pinned placements, and it can be moved to the library or copied locally.

## Why it matters

Charts exist today only inside one document in two stored forms, so they cannot be reused, reviewed or found. Every other Chart Studio item builds on this kind.

## Milestones

- [ ] Chart format defined and documented: type, data, design, text, notes, walkthrough steps; validation with field-level errors; size limits
- [ ] Kind registered on the server and in the browser; create, read, save, history, restore, search, used-in and permissions work for a chart in a folder
- [ ] A chart can live under a parent document, story or whiteboard; Move to library and Make a local copy change its home without changing its content
- [ ] Placements in documents, stories and whiteboards pin a revision and show when a newer one exists; the chart reader shows the chart with table view
- [ ] MCP: create, read, write and list charts, documented and in the skill reference, with the contract version bumped

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)

## Log

- 2026-12-06: A saved chart can now be placed in a document (Markdown documents only; stories and whiteboards are still open under the placements milestone). These were builder product calls, each the smallest sound choice:
  - Directive name: `::chart-asset{ref=ws/<id> caption title description width align}`. It is a leaf directive only. `:::chart{type=…}` (DG-162, CSV in the block) keeps its name and behaviour, so existing documents do not change.
  - Pins: a save checks the reference and pins the chart's revision as dependency kind `chart` (migration 134, add-only; it also widens the export-part names and the search-closure function). The check refuses a missing or unreadable chart (`ref-missing`) and any other kind (`ref-invalid`). The pin is the chart's publication when it has one, otherwise its head, the same rule as other embeds. The chart's used-in list shows the document.
  - Newer revision: there is no chart-specific notice. The document bar's stale-pin notice and Update pins (DG-469) cover placed charts. As for every embed, the live view (the default when authoring) follows the chart's head, while the pinned view keeps the pinned revision until the document is saved again. MCP moves the pin with `document_write` and `repin: true`.
  - No access: a reader who cannot read the chart sees the neutral restricted placeholder, which shows no title or data.
  - Drawing: the reading view, the editor preview and the print view draw the revision their view resolves with the chart view's own sheet (`src/chart/`), inside a simple figure frame (title, caption, width, align). Placed charts get no Web figure numbers yet. The Markdown export and the MCP flattened text write the chart as a heading, its form, a table of at most 50 rows by 12 columns, and its source and notes.
  - Insert: the reference picker has a Charts view, and its pick writes `::chart-asset`. Charts are not offered in All, the tree or the `@` menu, and a slide's picker leaves the Charts view out.
  - Code shape: `chart-figure.tsx` takes its loaded state from wrappers in `document-embed.tsx` and `pick-preview.tsx`. Reading it directly would push the core UI import cycle over its DG-219 bound (`core-ui-imports.test.mjs`).
