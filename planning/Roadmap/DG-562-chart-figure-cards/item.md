---
type: "Roadmap Item"
title: "Combined charts: key figures and charts in one frame"
description: "The workbench makes combined charts: one frame (headline, subheader, footer) holding key figures and charts as parts in rows, arranged by dragging with snapping, with linked parts, text switches and an automatic narrow arrangement the author can adjust per size."
tags: ["roadmap", "DG-562"]
timestamp: "2026-12-07T10:37:17Z"
status: "active"
depends_on: ["DG-555"]
mcp: "in-item"
---

# Combined charts: key figures and charts in one frame

## Goal

The workbench makes combined charts: one frame (headline, subheader, footer) holding key figures and charts as parts in rows, arranged by dragging with snapping, with linked parts, text switches and an automatic narrow arrangement the author can adjust per size.

## Why it matters

Owner decision 2026-12-05: a card with key figures and a chart below belongs in the chart editor; a whole page or article is a document with charts embedded. On the same day the owner chose rows with snapping and automatic narrow arrangement with overrides, and delegated the remaining details (RS-42 output, "Combined charts" and "Product calls").

## Milestones

- [x] A chart can hold up to six parts in up to three rows (key figure, line, bar, small chart, short text); the story-first start offers illustrated combined arrangements and single figure cards
- [x] Frame texts (headline, subheader, note, source, byline, data download, logo) switch on and off in one settings list; selecting a text on the chart, or its name in the edit-only "Hidden:" line, opens that entry; a placement can hide headline and subheader for that place only
- [x] Arranging on the chart: add a part by plus, drag a part with a drop line, dividers snap to quarters, thirds and halves, row height short, medium or tall; every action is also reachable by keyboard
- [x] Linked parts: one colour per series and one colour key across parts, shared hover and highlight, key figures computed from the data (latest, change, peak, total)
- [ ] Narrow places: arrangement follows the container width (wide, medium, narrow) by fixed readable-width rules; per-size overrides for row order, hidden parts and side by side or stacked, marked and reversible with one action
- [ ] A walkthrough step can focus one part; MCP can create and change parts, rows, text switches and per-size overrides

## Dependencies

- [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)

## Log

- 2026-12-06: Milestones 1 and 2 built. Started stacked: owner 2026-12-06, base 90e32d2b2.
  - Audit. Already there before this work: parts (key figure, chart, text) with widths, the key-figure card forms and their starters in Create (the single figure cards), the headline, subheader and source texts, and the `::chart-asset` placement in documents and on slides. Built here: rows and the part limits, chart parts with their own form and series (bar, line, small chart), two combined starters with pictures, the note and byline texts, the data download and logo switches, switching every frame text on and off on the chart and in the editor's Texts list, and `heading=false` on a placement.
  - What a chart can now hold: up to six parts in up to three rows. Rows follow from the part widths (a row is full at four quarter parts), and a chart needs at least one chart part. A chart part can draw its own form (`line` or `columns`) and one series of the chart's data; at a quarter or third width it is a small chart, drawn low and without panels. Create offers five arrangements with pictures (chart only, key figures above, key figures and a note, two charts side by side, chart and small charts) next to the key-figure card forms.
  - Frame texts: headline, subheader, note, source and byline are written texts with a `show` switch; data download and logo are switches only (off by default). The editor's Texts section lists all seven switches. While editing, selecting a text on the chart (the download and logo included) opens its settings entry with its switch, and a "Hidden:" line names the texts that are off; selecting a name there opens that entry. The download is a CSV file made in the browser from the chart's data; the logo is the organization's logo. A chart without these settings is written back unchanged.
  - Placement: `::chart-asset{ref=… heading=false}` leaves out the headline and subheader in that document or on that slide only; the chart keeps them everywhere else (docs/chart-format.md, "Placing a chart").
  - Proof: `scripts/tests/chart-combined.test.mjs` (18 tests), plus new tests in `story-chart-embed`, `hosted-slide-embeds` and `managed-document-references`. Every new rule failed with its change reverted and passed restored (18 mutations: row limit, its message, four per row, at least one chart part, switches refusing text, old charts unchanged, placement hiding in the model, slide markup, slide element, story compiler, document directive, CSV formula guard, dangling series, last chart part width, clearing a part's form and series, partChart, frame texts in the format, switches in the sheet model). Walk steps `chartCreateWalk` (two-charts starter) and `chartEditWalk` (source off, download on, kept after reload) were extended.
  - Contracts: no MCP contract version change and no migration. The `chart` tool's input schema hash and the document guide's hash changed (the chart JSON Schema gained parts, rows and frame texts; the guide mentions `heading=false`); the tools reference lists the two new starters, and the chart contract's starter guide describes them. The format is tighter: a stored chart with more than three rows or with no chart part no longer validates.
  - Product call (chart track): rows are computed from part widths, not written; the limit is three rows, and the message past six parts or three rows says to place the charts in a document instead.
  - Product call (chart track): four parts per row follows from the quarter width, so it is a rule of the format, not a separate limit.
  - Product call (chart track): a chart needs at least one chart part (`bad-parts`); the last chart part cannot be removed in the editor.
  - Product call (chart track): a chart part's form and series are optional; without them it draws the chart's own form and all series. A part with its own form leaves out the chart's design options; a part series that no longer exists in the data is dropped on repair.
  - Product call (chart track): a small chart is a chart part at quarter or third width, drawn low and without panels; the Add menu offers "Second chart" (half width) and "Small chart" (third width, next series).
  - Product call (chart track): the note takes the text placeholders; the byline is literal text.
  - Product call (chart track): data download and logo are switches, off by default. The download is a CSV data link made in the browser with a guard against spreadsheet formulas, and it is not printed; the logo is the organization's logo.
  - Product call (chart track): the "Hidden:" line appears only while editing and also names the switches that are off (data download, logo). A first build also had an eye button on each shown text; the lead review below replaced it.
  - Product call (chart track): a placement hides headline and subheader with `heading=false`, the same attribute name documents use for other embeds, in documents and on slides.
  - Product call (chart track): the single figure cards in the story-first start are the existing key-figure card forms; two combined starters were added rather than more.
  - Product call (chart track): MCP covers the new format through the chart tool's text and the new starter IDs; the document guide names `heading=false`. Creating and changing parts by dedicated MCP operations stays with the last milestone.
  - Product call (chart track), lead review: one entry per action (the UI controls rule wins). The on-chart eye buttons are gone; a frame text switches only in its settings entry. Selecting a text on the chart opens that entry, and each name in the edit-only "Hidden:" line selects its text, opening the entry with its switch rather than switching it on. The entry of a selected text now holds its "Show the …" switch, and a hidden text stays selected, so it can be switched back on there. Milestone 2 is reworded to say so. Walk `chartEditWalk` selects the source on the chart, switches it off in its entry, opens it again from "Hidden: Source line" and switches it on.
  - Product call (chart track), lead review: the rows limit stays a save rule. Before this change a stored chart past three rows was not drawn at all (the chart page showed "invalid" and a placement its invalid placeholder); now the chart page and every placement draw it (`readChart`), while the editor shows the limit message and a save refuses it until it is fixed. Proof: new tests in `chart-combined` and `hosted-slide-embeds`, each failing with the change reverted.
  - Lead review, placement proof: walk `chartPlaceWalk` places the chart in a second document with `heading=false` and sees no headline or subheader there, while the chart's own page still draws both.
  - Found by that walk and fixed: with a thing selected on the chart, Escape ended editing, because the shell hears the key before the chart editor. The selection is now a layer of the shell (`useLayer`), so the first Escape only clears the selection. New test `chart-editor-selection` mounts the editor and covers the entry, the "Hidden:" line and Escape; it fails with the Escape change reverted.
  - Walk state of the lead review: `chartCreateWalk` and `chartPlaceWalk` (with the `heading=false` placement) passed, and `chartEditWalk` passed afterwards with the new frame-text path, all before the Escape change. Still owed: `chartEditWalk` on the final tree, which now also presses Escape in the editor; the test queue was reserved for the release. Milestone 2 is ticked on the earlier walk and the mounted test; its browser proof on the final tree is pending until that step has run.
- 2026-12-07: Milestone 3 built, stacked on 76a17b7d0 (owner 2026-12-06). It stays unticked: the hosted walk `chartEditWalk`, with its new arranging section, has not run because the test queue was reserved for the release.
  - While a chart is edited at its full width, its parts are arranged on the chart: a plus adds a part where it stands, a handle above each part drags it with a line where it will land, a divider between two parts snaps to the widths of the format, and the lower edge of a row makes it short, medium or tall. Each has a spoken name and keys (docs/chart-format.md, "Arranging"). A drag is one undo step; Escape ends it without a change, before it clears the selection or leaves the editor.
  - Built as a pure module (`src/chart/chart-arrange.mjs`: places, landing, snapping) and a component that draws its answers (`src/chart/chart-editor-arrange.tsx`). The format gains `height` and the width `three-quarters`, both on chart parts only; `schema/chart.v1.json` and the charts reference of the MCP skill follow. No MCP contract version change and no migration.
  - Product call (chart track), row height: compared an optional `height` on the chart part with a list of row heights by position. Rows are derived from the widths, so a list by position would hand a height to other parts whenever a part moves, and would need its own repair. Chosen: `height` on the chart part. It moves with its chart, a row is as tall as its tallest chart, setting a row writes all its chart parts, and medium removes the field. A chart without it is written back byte for byte. A row of only figures and texts has no height to set.
  - Product call (chart track), width: `three-quarters` is new, for chart parts only. Without it a key figure a quarter wide beside a chart left a gap in the row, and the divider had no step there.
  - Product call (chart track), landing: a part keeps its width where it fits, else it takes the nearest that does; a part alone in its row makes room; a large chart left alone in its row, or dropped in one of its own, becomes full; a small chart stays small. A part of the row above is widened only when nothing else keeps two rows apart.
  - Product call (chart track), places: a place is offered only when the part really lands there and every other part stays in its row. Some rows therefore cannot be had: two neighbouring key figures are at most half wide each and always share a row.
  - Product call (chart track), one entry per action: where the controls are on the chart, the inspector's Add menu and Move earlier and later are gone. A narrow preview, a window too small for the full width and card charts have no controls on the chart and keep the inspector's entries, with Row height added there for a chart part. The width field stays everywhere: it sets the exact width of one part, also of a part alone in its row, which has no divider.
  - Product call (chart track), limits: there is no plus where nothing fits; the inspector's Parts section says why in plain words (six parts, or three full rows).
  - Product call (chart track), comments: a comment above a part in the source moves with the part. Lists whose items have IDs are now matched by ID when an edit is written (parts, marks and steps alike).
  - Proof: `scripts/tests/chart-arrange.test.mjs` (21 tests) and `scripts/tests/chart-editor-arrange.test.mjs` (7 tests, the mounted editor). 30 single changes to the product code each made a test fail, and the code was restored after each. The steps of the new walk section also passed in Chromium against the editor component alone, with stand-ins for the document API and the page's bar; that is not the hosted proof.
  - Known limit: the page does not scroll by itself while a part is dragged.
- 2026-12-07: Milestone 3 ticked after the lead review and the hosted proof. `chartEditWalk`, `chartCreateWalk` and `chartPlaceWalk` passed together (115 of 115 checks) on the hosted server at ad6f57428, with the arranging section run with a real pointer and the keyboard. The database suite `managed-chart` passed on the same head. This also settles the walk milestone 2 still owed: Escape clears the selection and stays in the editor.
  - Not verified: dragging by touch, a real screen reader and printing from the editor.
- 2026-12-07: Milestone 4 built, stacked on 7aa8a33bd (owner 2026-12-06).
  - The parts of a combined chart read together. Each series has one colour in every part, one colour key stands over the parts, and a key figure carries the colour of its series. Pointing at a month in one chart part marks it in the others and shows each figure as it stood there. A press on a key entry or a figure draws that series in its colour and the others in grey, in every part; a second press ends it.
  - Key figures gain `latest`, `change`, `peak` and `total`, each of one series (`series`, else the first). Contracts: `docs/chart-format.md` ("Linked parts"), `docs/chart-checks.md`, `schema/chart.v1.json` and the charts reference of the MCP skill. No migration; the MCP version is assigned at landing.
  - Product call (chart track), when colours are shared: the chart has two to twelve series, and either two chart parts are coloured by series, or one is and a figure is about one series. Every other chart keeps its look. Twelve is the number of chart colours a theme has.
  - Product call (chart track), colour: compared a colour per part with a colour by the series' position in the whole chart. Chosen: the position in the whole chart, so a part that draws one series keeps its colour. An emphasis or a highlight keeps that colour and greys the others.
  - Product call (chart track), colour key: one line under the subheader, left out when the figures already name every series. It replaces the keys the parts would each draw, so the sheet has no second one.
  - Product call (chart track), highlight: for readers only. It changes no text and no figure, is not saved, and ends with a new step. In the editor the same press selects the series or the part.
  - Product call (chart track), new figures: a new key figure shows the latest value of the first series that has none yet.
  - Product call (chart track), checks: with shared colours the two colour checks run once for the whole chart, not once per part.
  - Known limits: bars follow the pointer but not the keyboard; sorted bars follow but do not lead; bars grouped by a column and drawings other than line, area, stream and bars take no part in the shared pointing. The third colour of the neutral theme is a grey, close to the grey of a highlight.
  - Proof: `scripts/tests/chart-linked.test.mjs` (12 tests) plus new tests in `chart-edit` and `chart-checks`. Eight single changes to the new rules in `chart-linked.mjs` and `chart-sheet-model.mjs` each made a test fail, and the code was restored after each; two of them were caught only after a test was added. The other changed files had no such trial. `chartCreateWalk` and `chartPlaceWalk` passed on the hosted server; `chartEditWalk`, with the new linked-parts section, failed once and passed on a rerun by itself. Between the two runs only the walk changed: it now keeps moving the pointer, because a pointer that moves in right after loading and then lies still is missed until its next movement. The database suite `managed-chart` passed (11 tests).
  - Not checked: touch, a real screen reader, the highlight in the dark theme, and anything on top of the current main.
- 2026-12-07: Three faults in bar charts fixed, each in its own commit on 390c18b4a. The drawing of all three came with 2c33aed22 (DG-555), which is in main.
  - On a narrow place the value axis of bar and area charts had no numbers (ceff18545).
  - A chart of the form `bars` was drawn standing, although docs/chart-format.md says its bars lie. They now lie, with the value axis under them and reference lines upright (5ca4b8133).
  - With many x values and several series, unstacked bars vanished: the chart library keeps 4 px between the bars of one x value however little room there is. The gap now follows the width or height the chart really has (b54c221e5).
  - Product call (chart track): only `bars` lies, also as the form of a part. `ranked-bars`, `grouped-bars` and `bars-against-reference` stay standing, because the format promises nothing else and stored charts keep their look.
  - Product call (chart track): compared patching the library's general drawing with putting unstacked bars together from its exported parts. Chosen: the parts, one drawing for both directions. Stacked bars have no gap between series and stay with the general drawing.
  - Known limit, for milestone 5: 30 rows of three series draw lying bars about 1 px thick and write only every third name. The chart does not grow with its rows.
  - Known limit of milestone 4, for readers as well as in the walk: a pointer that moves into a chart right after it has loaded and then lies still is missed until its next movement.
  - Proof: `chart-narrow-axis` and `chart-lying-bars` (9 tests together) mount the sheet and read what the library drew; each fix's test failed with that fix reverted. The chart unit tests (496) and `chartEditWalk`, `chartCreateWalk` and `chartPlaceWalk` passed on b54c221e5. Not checked: touch, a real screen reader, and anything on top of the current main.
- 2026-12-07: Two drawing options did nothing on bar charts (found by the supervisor while reading the options list, which is not in main).
  - "Values on the chart" now writes the first, the last, the highest or every value on bars side by side, in the chart's number format. First and last follow the data, not the bar order. A bar thinner than 20 px gets no value (the chart library's rule).
  - Product call (chart track): stacked bars are no longer offered that option, and no bars are offered "Date labels", because their drawing reads neither. A stored value stays in the file and is left out of the drawing.
  - Proof: `chart-bar-values` (5 tests) failed with the change reverted; the chart unit tests (501) pass. Looked at in Chrome as columns, grouped bars and lying bars on a phone width.
- 2026-12-07: Known limit: on a threshold card the marker touches the value above it. It is a matter of spacing; the marker's position and the value are right. To fix with milestone 5.
