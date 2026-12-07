---
type: "Roadmap Item"
title: "Chart checks"
description: "The workbench checks a chart as it is made and says in plain words what to fix: unreadable on a phone, colours that cannot be told apart, no description for screen readers, no source, a truncated axis that exaggerates, too many series, and a form that does not fit the data."
tags: ["roadmap", "DG-561"]
timestamp: "2026-12-07T10:37:17Z"
status: "active"
depends_on: ["DG-555"]
mcp: "in-item"
---

# Chart checks

## Goal

The workbench checks a chart as it is made and says in plain words what to fix: unreadable on a phone, colours that cannot be told apart, no description for screen readers, no source, a truncated axis that exaggerates, too many series, and a form that does not fit the data.

## Why it matters

Enterprise charts must be trustworthy and accessible without a specialist reviewing each one. No competitor checks more than colour.

## Milestones

- [x] Check set defined with severity and a one-click route to the fix for each
- [x] Checks run live in the workbench and are listed in one panel with a count
- [ ] A folder can require that blocking checks pass before a chart is published; MCP returns the same check results

## Dependencies

- [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)

## Log

- 2026-12-06: Milestone 1 built: the check set, each check with a severity and a route to its fix. Started stacked: owner 2026-12-06, base 72780c7d2 (the unlanded DG-559 chart data upload).
  - What it does: `checkChart(chart, { palette })` in `src/chart/chart-checks.mjs` reads a normalized chart and returns what to fix, the most severe first. Each result has a stable id, a severity (`blocking`, `warning`, `hint`), one plain sentence saying what is wrong for the reader and what to do, a route to the fix as data (`{ view: "chart", select }`, `{ view: "chart", section }`, `{ view: "chart", setting }` or `{ view: "data", column }`) and the numbers behind it. Eleven checks: `bars-from-zero` and `pie-negative` (blocking); `source-missing`, `screen-reader-description`, `colours-distinct`, `colours-colour-blind`, `too-many-series`, `pie-too-many-slices`, `line-unordered-categories`, `phone-categories` (warning); `phone-long-labels` (hint). Pure and React free, so the editor, the server and MCP can share it. Nothing calls it yet; milestones 2 and 3 wire it in. Contract: `docs/chart-checks.md`, linked from `docs/chart-format.md`.
  - Code: `src/chart/chart-checks.mjs` and `.d.mts`; `src/chart/chart-colour-vision.mjs` and `.d.mts` (colour-blindness simulation and Oklab distance, pure); `src/chart/chart-vision.ts` now takes its matrices from that module, so the preview and the checks cannot drift. No format change, no server change.
  - Proof: `scripts/tests/chart-checks.test.mjs` (21 tests: one case where each check fires and one where it stays quiet, the catalogue and its severities, the shape of every result and route, the starters passing clean, `notRun` without a palette, the colour maths, and a guard that no bar drawing option can move the value axis off zero). Each of the eleven checks was switched off in turn; its tests failed, and passed again when restored.
  - Product call (chart track): blocking is kept for a chart that says something untrue about its numbers: bars that do not start at zero, a pie with a negative value. A missing source, a missing headline for screen readers and the readability checks are warnings: the chart is true but likely misread, unheard or unverifiable. Long labels are a hint: the author may have a reason.
  - Product call (chart track): bars start at zero is blocking. The chart library always draws a bar axis from zero, so today the only way off zero is a waterfall with Zoom to the changes on; the check reads that, and a test fails if a bar option that sets the value-axis range is ever added. Area and line axes may start above zero; that is normal practice and not a check.
  - Product call (chart track): phone limits are 12 categories on a category axis and 20 characters per label. A phone sheet draws in about 360 pixels; twelve categories leave about 30 pixels each and cover a year of months. Twenty characters is about what a phone shows before it cuts a label. Twelve categories is a warning; long labels a hint, routed to the data view at the column that holds the label.
  - Product call (chart track): colours are told apart at an Oklab distance of 5 (times 100), for normal vision and for simulated deuteranopia, protanopia and tritanopia (the same Machado 2009 matrices as the colour-vision preview). Five is one step above a key swatch's just-noticeable difference; 6 would flag the neutral pack palette at four series (its first and fourth colours are 5.9 apart), which reads well. The colour-blind check only reports pairs that normal vision tells apart, so one pair is never reported twice. Without the theme palette the colour checks are listed as not run, never guessed.
  - Product call (chart track): too many series is more than 6, or more than 12 for a line that emphasises one series (the rest are grey context, read as a mass). Charts split into panels pass: small multiples are the fix the route opens.
  - Product call (chart track): a pie or donut takes at most 6 slices, counting Other once when Slices before Other is set; the route is that setting for a pie and the form picker for a donut, which has no such setting. A negative value in a pie is blocking.
  - Product call (chart track): a line, area or stream over a text column is flagged when its three or more categories do not read as a sequence: every one carries a digit (years, quarters, weeks), or all are month names, or all weekday names. Bars over names are not flagged.
  - Product call (chart track): key-figure card forms get only the source check. They draw numbers, not colours, axes or categories, and their text alternative is generated from their figures. A chart with figures above or a note beside is checked once as a whole; its key-figure parts are not checked one by one.
  - Product call (chart track): the format has no field for a written screen-reader description. The sheet names a chart by its headline and adds a generated text alternative per panel, so `screen-reader-description` asks for a headline and routes to it. It keeps its name for the description field the format should gain; adding that field belongs to the chart format, not to this item.
  - Product call (chart track): the line form drawn by the sheet (one ink, or accent against grey, names at line ends) is not read by the colour checks; nor are treemap, heat grid, calendar, filled map and unit charts, which colour by scale rather than one colour per series. The accent-against-grey pair is a later check.
  - Not done here: the RS-42 check that a headline's typed numbers still match the data. Milestone 3 must resolve the organization's theme palette on the server so MCP returns the colour checks too.
- 2026-12-07: Milestone 2 built: the checks run in the chart editor and are listed in one place with a count; the chart format gained a description for screen readers. The milestone stays unticked: the hosted browser walk has not run (its new section `runChecks` in `scripts/tests/helpers/chart-edit-walk.mjs` is written and never executed). Started stacked: owner 2026-12-06, base 76a17b7d0 (the unlanded DG-562 combined charts).
  - What it does: the bar of the chart editor has one entry with the number of things to fix. It opens a list in the inspector's place, the most severe first, in the sentences the checks return. Choosing a result opens the right view and puts the focus on the control that fixes it: a frame text, a series, a chart part, a settings section, a drawing option (under More too) or a data column. With nothing to fix the list says so. The checks run when the editor opens and 200 ms after each change, with the theme's chart colours in the scheme being previewed. A reader's page has neither the entry nor the list.
  - What it does, format: `text.description: { text }`, at most 600 characters, with the value placeholders of a headline. A chart without one is written back unchanged.
  - What it does, combined charts: each chart part is checked as it is drawn, in its own form, with its one series and without panels when it is small. Before, the checks read the chart's own form even when no part drew it, missed a part's own form, counted every series for a part that draws one, and accepted panels on forms that draw none. A finding that belongs to a part leads to that part.
  - Code: `src/chart/chart-editor-checks.tsx` (live run, list, following a route) and `src/chart/chart-checks-button.tsx` (the entry), both new; wiring in `chart-editor.tsx`, `chart-editor-bar.ts`, `chart-bar-controls.tsx` and `src/shell/top-bar.tsx`; `chart-checks.mjs`; the field in `src/spec/chart-schema.mjs`, `chart-source.mjs`, `chart-card-source.mjs`, `chart-json-schema.mjs` and `schema/chart.v1.json`; the Screen readers section in `chart-editor-inspector.tsx`. No server route, no migration, no new MCP tool; the field reaches MCP through the chart schema and the skill reference `charts.md`. The MCP contract version is assigned at landing.
  - Proof: `scripts/tests/chart-editor-checks.test.mjs` (20 tests on the mounted editor), `scripts/tests/chart-description.test.mjs` (6), `scripts/tests/chart-checks.test.mjs` (26). Eighteen product changes were taken back one at a time; the tests failed each time and passed again when restored. All 29 starters are written back the same by the base code and by this code. The stand-alone editor was also looked at in a browser on a throwaway page: light, dark and 390 pixels wide. Not seen in a browser: the hosted page's bar, its narrow options menu and the reader's page.
  - Product call (chart track): the entry is one bare icon with a count between Redo and Done, where the RS-42 concept puts the checks, and an item of the options menu in a narrow bar. It replaces no control, because nothing showed the checks before. Done stays the one accent control.
  - Product call (chart track): the list takes the inspector's place instead of a new panel or a dialog, so the chart stays in view and the fix appears where the list was. Opening it clears the selection, so only one thing is ever shown there. It closes on following a result, selecting something, choosing a step, changing the view or Escape, which is a layer of its own (`useLayer`) and gives the focus back to the entry. The list shows a count per severity and does not repeat the total.
  - Product call (chart track): the headings are "Fix before sharing", "Worth fixing" and "Small improvements". They say what to do, not the severity names.
  - Product call (chart track): the description has no switch. It is never drawn, so an empty one is simply left out.
  - Product call (chart track): the description is read once, in reading order: after the headline and the subheader, before the parts. It adds to the generated texts, which give the numbers, and the headline or title stays the chart's name. It is not also attached to the figure as `aria-describedby`, which would read it twice.
  - Product call (chart track): `screen-reader-description` passes with a shown headline or a description, and leads to the description's field. Asking every chart for both would put a warning on every new chart.
  - Product call (chart track): key-figure card charts have the field and its setting, but the check does not ask them for it: each card reads out its own sentence and values.
  - Product call (chart track): too many series leads a line to Panels and any other form to the form picker, because only a line chart draws panels. Colours too close for series named by a column lead to that column in the Data view, because such a series leaves the chart only with its rows.
  - Not covered by the checks, recorded in `docs/chart-checks.md`: one series drawn in different colours in different parts (DG-562 milestone 4, linked parts); key-figure parts one by one; Colour by with more than six values, where the chart library draws a grey ramp; and the colour-scale forms and the accent-against-grey pair listed under milestone 1.
  - Not done here: milestone 3 (the folder rule, the results over MCP), and the check that typed numbers in a headline still match the data.
- 2026-12-07: Milestone 2 ticked. `chartEditWalk` passed on 01292e472 (72 of 72 checks) with the section `runChecks`: the count in the bar, the list, Escape, both fixes followed, one saved revision, and a reader's page that has the description for a screen reader and no checks. It passed again on ad6f57428. Not seen in a browser: the entry in the narrow options menu of the hosted page.
- 2026-12-07: Known fault, from reading the code: for a pie that groups its small slices as Other, the colour check names the wrong slices. `drawnSlices` (`src/chart/chart-checks.mjs`) keeps the first categories in data order, while the charts package keeps the largest values (`groupSmallSlices`). The number of slices is right, so `pie-too-many-slices` is not affected. To fix with milestone 3.
