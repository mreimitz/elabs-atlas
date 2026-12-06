---
type: "Roadmap Item"
title: "Chart checks"
description: "The workbench checks a chart as it is made and says in plain words what to fix: unreadable on a phone, colours that cannot be told apart, no description for screen readers, no source, a truncated axis that exaggerates, too many series, and a form that does not fit the data."
tags: ["roadmap", "DG-561"]
timestamp: "2026-12-06T20:00:00Z"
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
- [ ] Checks run live in the workbench and are listed in one panel with a count
- [ ] A folder can require that blocking checks pass before a chart is published; MCP returns the same check results

## Dependencies

- [DG-555](/Roadmap/DG-555-chart-workbench-core/item.md)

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
