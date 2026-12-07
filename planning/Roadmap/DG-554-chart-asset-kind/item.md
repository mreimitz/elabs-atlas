---
type: "Roadmap Item"
title: "Chart asset kind"
description: "A chart is one asset kind with one stored format: it lives in a folder as a shared asset or under a parent document, story or whiteboard, with its own reader, permissions, history, comments, used-in list and pinned placements, and it can be moved to the library or copied locally."
tags: ["roadmap", "DG-554"]
timestamp: "2026-12-07T11:55:00Z"
status: "active"
mcp: "in-item"
---

# Chart asset kind

## Goal

A chart is one asset kind with one stored format: it lives in a folder as a shared asset or under a parent document, story or whiteboard, with its own reader, permissions, history, comments, used-in list and pinned placements, and it can be moved to the library or copied locally.

## Why it matters

Charts exist today only inside one document in two stored forms, so they cannot be reused, reviewed or found. Every other Chart Studio item builds on this kind.

## Milestones

- [x] Chart format defined and documented: type, data, design, text, notes, walkthrough steps; validation with field-level errors; size limits
- [x] Kind registered on the server and in the browser; create, read, save, history, restore, search, used-in and permissions work for a chart in a folder
- [x] A chart's home beyond a folder (under a parent document, story or whiteboard; Move to library; Make a local copy) is planned as its own item, DG-574 (product call 2026-12-06)
- [x] Placements in documents and stories pin a revision and show when a newer one exists (placement on a whiteboard is built by DG-537)
- [x] The chart reader shows the chart's numbers as a table too
- [x] MCP: create, read, write and list charts, documented and in the skill reference, with the contract version bumped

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
- 2026-12-06: A saved chart can now be placed on a story's slide too (whiteboards are still open under the placements milestone). Builder product calls, each the smallest sound choice:
  - Directive: the same `::chart-asset{ref=ws/<id>}` goes on a slide. It takes title, description and caption. Width and align are accepted so a line copied from a document still saves, but on a slide the region sizes the chart.
  - Pins: a story save pins the chart's revision as dependency kind `chart` (its publication when it has one, otherwise its head) and refuses a missing, unreadable or wrong-kind reference with the same messages documents use. A chart that only has a draft gives the usual warning at save and is refused at approval (L-301). The chart's used-in list shows the story: used-in now lists stories as a source kind for every document a story's slides pin (before, a story never appeared there), and Home's "used in" count follows. No migration was needed.
  - Newer revision: the story's bar shows the same stale-pin notice with Update pins as a document's; any later story save, including an MCP `story` write, moves the pin.
  - No access: a reader who cannot read the chart sees the neutral restricted placeholder on the slide, with no title or data.
  - Drawing: the player, the reader and the editor preview draw the chart static with the chart view's own sheet, filling its region. Walkthrough steps on a slide stay with DG-558. The story's PDF (the hosted print page) draws no slide embed at all yet, diagrams included, so a placed chart prints as its caption only; drawing embeds there needs the PDF render service to be allowed to read them, a separate change. A story has no self-contained HTML export, so there is no table fallback to keep.
  - Insert: the reference picker's Charts view is now offered on a slide as well, and its pick writes `::chart-asset`.
  - Contracts: MCP 4.39.0 (the story tools' write and validate accept the placement; the stories skill and the charts reference say so) and API 1.71.0.
- 2026-12-06: Scope calls (charts track product owner).
  - A chart owned by a document, story or whiteboard moves to its own item, DG-574. A builder's investigation showed it reaches the parents' move, trash, copy, publication, backup and reading rules, which is too much to finish soundly inside this item. The milestone is reworded and ticked.
  - A chart on a whiteboard is the board's generic placement item with a chart target. The whiteboard track's DG-537 (governed asset placement) pins it as kind `chart` and draws it with the chart sheet (`chart-figure-sheet.tsx`). The whiteboard session agreed this through the supervisor. The placements milestone now covers documents and stories.
- 2026-12-07: A story's PDF prints only the caption of a chart placed on a slide, as it does for diagrams. Drawing placed assets there is its own item, DG-575.
- 2026-12-07: The table view in the chart reader is not built: a reader sees the drawing, and only the editor's Data view has a table. It was part of the placements milestone and is now a milestone of its own, so this item stays active.
- 2026-12-07: Fixed: the MCP `chart` tool answered "not found" to a person who may read only a chart's approved version, although the tool's text promises that version and Atlas itself shows it. The refusal of `getDocument` carries the read services' own error name, which the tool did not recognise, so it never looked for the publication. It now returns the approved revision with `source: "publication"` and no etag. No tool text or schema changed. Proof: the unit test and the database suite's MCP part fail without the fix. The whiteboard session found the same fault in its own tool and reported this one.
- 2026-12-07: The chart reader shows the chart's numbers as a table. Product calls:
  - While a chart is read, the page's bar has a Chart and Data switch, with the names and the place it has in Edit; on a phone the options menu holds the same two choices. Rejected: a table always shown under the chart, because it adds length and clutter to every chart for something a reader looks up now and then. The switch replaces no control: reading a chart had none in that place.
  - The table has every column and row of the download, with the unit in the column's heading and the chart's own footer. A number keeps every digit it has, because the table is where a rounded figure is looked up; zeros fill a column so the decimals line up. A gap stays empty. There is no thousands grouping until a column has its own format (DG-559).
  - The choice is not stored: a chart always opens as its drawing.
  - MCP needs no change: the `chart` tool already returns the chart's source with all its data.
  - Proof: `scripts/tests/chart-data-table.test.mjs` and `chartEditWalk` (104 of 104 checks), which chooses Data from the keyboard and repeats it on a phone's width. The dark theme was looked at by hand.
