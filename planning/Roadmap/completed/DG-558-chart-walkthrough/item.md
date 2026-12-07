---
type: "Roadmap Item"
title: "Chart walkthrough and Story scene"
description: "A chart carries one ordered walkthrough: each step saves which series are visible or in focus, the period shown, which notes, ranges and analytics appear, plus a title and narration. Steps animate from one to the next and play in the chart reader, as a scene in a Story, and as click-through in a document."
tags: ["roadmap", "DG-558"]
timestamp: "2026-12-07T21:14:35Z"
status: "done"
depends_on: ["DG-554", "DG-555"]
mcp: "in-item"
---

# Chart walkthrough and Story scene

## Goal

A chart carries one ordered walkthrough: each step saves which series are visible or in focus, the period shown, which notes, ranges and analytics appear, plus a title and narration. Steps animate from one to the next and play in the chart reader, as a scene in a Story, and as click-through in a document.

## Why it matters

Diagrams and illustrations have walkthroughs and charts do not. A chart that is revealed step by step explains complex data far better than a static one, and only one competitor offers anything similar.

## Milestones

- [x] Step authoring in the workbench: save the current view as a step, title, narrate, reorder, preview, play
- [x] Chart reader plays the steps with forward, back, jump and a return to free exploring; transitions animate
- [x] Chart as a Story scene type through the scene adapter contract, with one beat per step, static fallback and accessible description; thumbnails and Story PDF show each step
- [x] A chart placed in a document offers click-through of its steps
- [x] MCP: read and write steps

## Dependencies

- [DG-554](/Roadmap/completed/DG-554-chart-asset-kind/item.md)
- [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)

## Log

- 2026-12-07: Milestones 2 and 4 built and ticked, stacked on 4cd1a3935. Started while main was frozen for the release (owner decision 2026-12-06: dependent items may be built stacked; they land in order).
  - A chart with steps has "Walk through" under it, on its own page and where it is placed in a document. It shows the step's title and narration, Back, the step numbers, Next and an end button. The arrow keys, Home, End and Escape work while the focus is in that bar. Ending it gives the whole chart back.
  - Play in the editor shows the same, from the chosen step.
  - Product call (chart track), one player: compared a player per place with one shared by the chart page, the document and the editor. Chosen: one, so a step never looks different from what its author played.
  - Product call (chart track), no timed play: the reader sets the pace. Stories already have autoplay.
  - Product call (chart track), Next is a gray plate, not the accent: a document can hold several charts, and a screen has one accent control.
  - Product call (chart track), place: the bar stays at the bottom of the window on the chart's page and stands under the chart in a document, where the figure keeps its height from step to step.
  - Product call (chart track), motion: marks a step brings in fade in, marks that leave go at once, and a line changes its colour and width softly. Nothing moves for a reader who asked for less motion.
  - Product call (chart track), print and slides show the whole chart and no steps.
  - Found on the way, its own commit: dates ran into each other on narrow line charts, and the label of a target on the edge of the drawing stood on the dates. Both were there before this item. Measured in Chrome on three starters at 390, 700 and 1100 px: 25 pairs of labels met before, none after.
  - Open for milestone 1: a step cannot yet choose the series it shows or the period. The rest of that milestone (save the view, title, narrate, reorder, preview, play) works.
  - Known limit: a step that splits the chart into panels, or joins them, draws a new chart without a transition.
  - Proof: `chart-walkthrough` (new, 5 tests) and two new tests in `chart-sheet-model`; the chart unit tests pass (585). `chartEditWalk`, `chartCreateWalk` and `chartPlaceWalk` passed together on the hosted server (144 checks), with the steps clicked through in a document and on the chart's page.
  - Not checked: touch, a real screen reader, print, and anything on top of the current main.
- 2026-12-07: Milestones 1 and 5 built and ticked, stacked on the entry above. A step now also chooses the series it shows (`state.series`) and the period (`state.period`, `from` and `to`, either end may stay open).
  - The inspector has one switch per series and two selects for the period, in the settings of a step. They replace no control: a step could not do this before.
  - Product call (chart track), which forms: line, area, bar and scatter drawings. The other forms ignore the two fields and the inspector does not offer them there; card charts have neither.
  - Product call (chart track), steady picture: scale and colours come from the whole data, and the value range stays the same for the whole chart and every step as soon as one step uses either field. Compared with a range fitted to each step: that makes a small series look large, and a reader cannot compare two steps. Not kept on a logarithmic or square root scale.
  - Product call (chart track), texts: headline and key figures keep the values of the whole chart. A note on a hidden series or outside the period is not drawn, and a shaded range is cut to the period.
  - Product call (chart track), several drawings: a part that draws one series alone ignores the choice of series and follows the period. When no part draws the emphasised series, nothing is emphasised.
  - An emphasis now greys the other series in area, bar and scatter drawings too, and their read-outs and screen reader texts name the series instead of a field.
  - A stacked area keeps its axis with the patch for the charts package that landed with DG-555; the held range uses the same `stackDomain`.
  - MCP: `addStep` and `setStep` take `series` and `period`, and `null` gives all of the data back. The contract entry and the version number come when the stack is rebased onto main.
  - Known limit: a step that changes the series or the period plays the drawing's entrance again instead of moving from one state to the next. A period of two months labels some time axes with days.
  - Proof: `chart-step-data` and `chart-step-drawing` (both new) and new or changed tests in five chart suites; the chart unit tests pass (605). Without the patch, the series names, the emphasis colours or the rule for a series drawn alone, the matching tests fail. On the hosted server `chartCreateWalk` and `chartPlaceWalk` passed in one run and `chartEditWalk` (108 checks) in the next; in between only the check itself changed, because it compared with the axis from before the step was narrowed.
  - Not checked: touch, a real screen reader, print, and anything on top of the current main.
- 2026-12-07: Milestone 3 built and ticked, stacked on the entry above. A saved chart is a scene of its own in a story (type `chart`, `ref: ws/<chart id>`), added from the story map's dialog or with the MCP operation `insertScene`.
  - Presented, each step of the chart is one press, forward and back, with the step's title and narration under the chart. A chart without steps stands there whole.
  - Product call (chart track), where the steps live: compared a list of beats in the story file with the chart's own steps. Chosen: the chart's own, so a step edited in the chart cannot differ from what the story plays. The server reads them at the revision the story pins and puts their number into the manifest, so the player, the PDF and the thumbnails count the same.
  - Product call (chart track), PDF: compared one sheet per step with one sheet per scene. Chosen: one sheet with every step side by side, as every scene has one page and the export refuses a PDF with another number of pages. The scene's thumbnail draws the same page.
  - Product call (chart track), size: the chart is drawn in the one of its three page layouts that covers the most of the stage, and keeps it from step to step. Compared with a layout chosen from the stage's width alone: that drew a chart with six panels 317 px wide on a stage where it is now 737 px.
  - Product call (chart track), cards: the story map, the presenter's map and the opening show the whole chart; Next press shows the step that comes next.
  - Product call (chart track), still on the stage: a scene does not animate between steps and does not follow the pointer, because a scaled drawing would misplace its read-outs.
  - The dialog offers a chart only as a scene. A chart inside a slide is placed in the slide editor, and shows no steps there.
  - MCP: the story guide, both skills, the schema and the platform contract name the new type. The version number comes when the stack is rebased onto main.
  - Known limit: with many steps the drawings on the one PDF sheet get small.
  - Proof: `story-chart-adapter` (new, 8 tests) and new tests in the story envelope, resolution, references, parts, operations, map and dialog suites; the story, chart, document and MCP unit tests pass (4442). The print page passed in Chromium with every step drawn. On the hosted server ten steps passed together (326 checks): `chartStoryWalk`, which adds a chart scene, presents its steps and reads its print sheet, the three other chart steps and six story steps. The database suites `managed-story-references`, `managed-story-manifest` and `managed-chart` passed.
  - Not checked: touch, a real screen reader, a PDF made by the export service, and anything on top of the current main.
- 2026-12-07: Found in the supervisor's review: every read of a story parsed each of its charts again, and the server answers nothing else meanwhile. The server now remembers the step ids of up to 2048 chart revisions; a stored revision never changes, and access is checked before they are asked for. The limit on source bytes per story counts as before.
  - Measured with the resolver alone, four charts of 946 KB each: about 2.1 s for the first read, 2 ms for each later one. Four charts of 5 KB: 18 ms, then 2 ms. The first read after a server start, or of a new revision, still takes the full time.
  - Proof: two new tests in `story-resolution`, which fail without the change.
  - Before this item is retired: one PDF with a chart scene made by the export service.
- 2026-12-07: The PDF made by the export service was checked for the first time and showed a fault: the chart's page ended halfway down each drawing, without the lower panels, the source line and the step's text. The print page on the screen was complete, so the earlier checks had passed.
  - Cause: Chromium breaks a drawing at the page's end before it scales it, and a chart is laid out higher than the page. The frame around it now has `contain: size`, as the slides' stage has. Code: `FitWhole` in `src/managed/figures/chart-step-figure.tsx`.
  - Proof: `chartStoryWalk` now downloads the draft as a PDF and counts the lines drawn on the chart's page. Without the fix it found 6 of 18 and failed; with it the step passed, 33 of 33 checks, and the page was looked at. On a server without the export service the step expects the documented 503 and reports the skip.
- 2026-12-07: Moved onto main after the whiteboard work, as tool contract 4.49.0 and API contract 1.76.0. On this base the 95 chosen unit test files passed (1568 tests), and so did `managed-mcp` (114), the database suites `managed-chart`, `managed-story-references` and `managed-story-manifest` (20), and the four chart steps of the hosted walk together (187 checks), the last one with a PDF made by the export service.
  - After that main gained the page for reviews and trash. It merged without a conflict; the typecheck and the 730 unit tests that reach the merged files passed, and the walk was not repeated.
  - Not checked: touch and a real screen reader.
